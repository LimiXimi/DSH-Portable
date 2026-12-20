#!/usr/bin/env node
/**
 * DSH question/answer deletion microservice.
 *
 * The DSH session log is append-only with no delete API, and live sessions are
 * cached in memory. To physically remove one Q&A turn we must stop the service
 * (releasing all file handles), rewrite the session's zstd log, clear its
 * projection cache, then restart. Fixed web token keeps the URL unchanged.
 *
 * Endpoints (all on 127.0.0.1:3081, CORS enabled for the 3080 page):
 *   POST /prune   body { sessionId, messageId, mode? } -> performs the deletion
 *                 mode 'turn' (default): remove only the enclosing Q&A turn, keep later turns
 *                 mode 'tail': remove this user message and EVERY event after it (rewind here)
 *   GET  /health  -> { ok: true }
 *
 * Started by start-dsh-private.sh so it is always available.
 */
import http from 'node:http'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PORT = 3081
const HERE = path.dirname(fileURLToPath(import.meta.url))
const HARNESS = path.join(HERE, 'deepseek-harness')
const SESS_ROOT = path.join(HERE, 'dsh-home/sessions')
const PCACHE_ROOT = path.join(HERE, 'dsh-home/storages/session_projcache/sessions')
// PID of the 3080 Host written by the bash watcher. Advisory only: the port
// probe in stopService() decides whether the Host is really down.
const PID_FILE = path.join(HERE, 'dsh-3080.pid')
// Coordination flag with the watcher: created before stopping the Host,
// removed after rewrite. Watcher restarts the Host once the flag is gone.
const PRUNE_FLAG = path.join(HERE, 'dsh-pruning.flag')
// Ask the bash watcher to force-kill any 3080 listener this daemon cannot see.
const KILL_REQUEST = path.join(HERE, 'dsh-kill.request')
// Pre-rewrite snapshots so a bad prune can always be rolled back by hand.
// Kept local (never uploaded); newest BACKUP_KEEP per session are retained.
const BACKUP_ROOT = path.join(HERE, 'dsh-home', 'prune-backups')
const BACKUP_KEEP = 20

const zmod = path.join(HARNESS, 'packages/session/session-persistence-jsonl/src/zstd.ts')
const z = await import(pathToFileURL(zmod).href)
// Shared, fully validated rewrite engine — the same module the in-host route
// uses, so both paths renumber turns, remap seq references and validate with
// DSH's own reader before anything touches disk.
const rewrite = await import(pathToFileURL(path.join(HARNESS, 'packages/api/session-controller/src/session-rewrite.ts')).href)

// Same-origin guard. /prune is reachable from any web page through the
// browser's loopback, so a plain CORS wildcard would let a random site delete
// messages. Require our own header (a cross-site form cannot set it without
// triggering a preflight we do not approve) and reject foreign Origins.
const ALLOWED_ORIGINS = new Set(['http://127.0.0.1:3080', 'http://localhost:3080'])
function cors(res, req) {
  const origin = req?.headers?.origin
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-dsh-prune')
}
function json(res, code, obj, req) {
  cors(res, req)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(obj))
}
function guardRequest(req, res) {
  const origin = req.headers.origin
  if (typeof origin === 'string' && !ALLOWED_ORIGINS.has(origin)) {
    json(res, 403, { ok: false, error: 'forbidden origin' }, req)
    return false
  }
  if (req.headers['x-dsh-prune'] !== '1') {
    json(res, 403, { ok: false, error: 'missing x-dsh-prune header' }, req)
    return false
  }
  return true
}

function findSessionDir(id) {
  for (const p of fs.readdirSync(SESS_ROOT)) {
    const c = path.join(SESS_ROOT, p, id)
    if (fs.existsSync(c)) return c
  }
  return undefined
}

// --- whole-session deletion -------------------------------------------------
// DSH only offers archive, and the persistence seam has no delete API. A whole
// session is: its directory under sessions/<project>/<sessionId>/, its slot in
// storages/workspace.json (plus archive/pin sets), and its projection-cache
// record. We stop the Host first (it owns all three), move the directory into
// a local recycle bin with a manifest (recoverable), detach the records, drop
// the cache, then restart.
const WORKSPACE_JSON = path.join(HERE, 'dsh-home/storages/workspace.json')
const TRASH_ROOT = path.join(HERE, 'dsh-home/session-trash')

function workspaceSnapshot(sessionId) {
  try {
    const ws = JSON.parse(fs.readFileSync(WORKSPACE_JSON, 'utf8'))
    const slots = []
    for (const [wid, w] of Object.entries(ws.tables?.workspaces ?? {})) {
      if (Array.isArray(w.sessionIds) && w.sessionIds.includes(sessionId)) slots.push(wid)
    }
    return {
      workspaceIds: slots,
      archived: Array.isArray(ws.global?.archivedSessionIds) && ws.global.archivedSessionIds.includes(sessionId),
      pinned: Array.isArray(ws.global?.pinnedSessionIds) && ws.global.pinnedSessionIds.includes(sessionId),
    }
  } catch { return null }
}

function detachFromWorkspace(sessionId) {
  const ws = JSON.parse(fs.readFileSync(WORKSPACE_JSON, 'utf8'))
  let changed = false
  for (const w of Object.values(ws.tables?.workspaces ?? {})) {
    if (Array.isArray(w.sessionIds) && w.sessionIds.includes(sessionId)) {
      w.sessionIds = w.sessionIds.filter(id => id !== sessionId)
      w.updatedAt = new Date().toISOString()
      changed = true
    }
  }
  for (const key of ['archivedSessionIds', 'pinnedSessionIds']) {
    const list = ws.global?.[key]
    if (Array.isArray(list) && list.includes(sessionId)) {
      ws.global[key] = list.filter(id => id !== sessionId)
      changed = true
    }
  }
  if (changed) {
    const tmp = WORKSPACE_JSON + '.delete-tmp'
    fs.writeFileSync(tmp, JSON.stringify(ws, null, 2))
    fs.renameSync(tmp, WORKSPACE_JSON)
  }
  return changed
}

// Children are recorded in each session's header (`parentSession`), the same
// relation forks and subagents use. Scan headers only, never the full logs.
function sessionHeaderOf(dir) {
  try {
    const log = path.join(dir, 'session.v4.jsonl.zstd')
    if (!fs.existsSync(log)) return null
    const parts = decodeAll(fs.readFileSync(log))
    const first = parts.map(p => p.toString()).join('').split('\n')[0]
    return JSON.parse(first)
  } catch { return null }
}
function collectDescendants(rootId) {
  const children = new Map()
  for (const proj of fs.readdirSync(SESS_ROOT)) {
    const pdir = path.join(SESS_ROOT, proj)
    if (!fs.statSync(pdir).isDirectory()) continue
    for (const sid of fs.readdirSync(pdir)) {
      const header = sessionHeaderOf(path.join(pdir, sid))
      const parent = header?.parentSession
      if (typeof parent !== 'string') continue
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(sid)
    }
  }
  const out = []
  const queue = [rootId]
  const seen = new Set([rootId])
  while (queue.length) {
    const cur = queue.shift()
    for (const child of children.get(cur) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      out.push(child)
      queue.push(child)
    }
  }
  return out
}

function moveDir(src, dest) {
  try { fs.renameSync(src, dest); return }
  catch (e) {
    if (e.code !== 'EXDEV') throw e
  }
  fs.cpSync(src, dest, { recursive: true })
  fs.rmSync(src, { recursive: true, force: true })
}

async function deleteSessionFlow(sessionId, includeDescendants) {
  const dir = findSessionDir(sessionId)
  const snap = workspaceSnapshot(sessionId)
  const known = Boolean(dir) || snap !== null
  if (!known) throw Object.assign(new Error('session not found: ' + sessionId), { status: 404 })

  const ids = [sessionId, ...(includeDescendants ? collectDescendants(sessionId) : [])]

  // Tell the watcher to stand down and stop the Host: it owns workspace.json,
  // the projection cache and the open log handles.
  try { fs.writeFileSync(PRUNE_FLAG, '1') } catch {}
  await stopService()

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const trashId = `${stamp}__${sessionId}`
  const trashDir = path.join(TRASH_ROOT, trashId)
  const payloadDir = path.join(trashDir, 'payload')
  const manifest = { version: 1, trashId, deletedAt: new Date().toISOString(), sessions: [] }
  let workspaceBackup = null
  let workspaceChanged = false
  try {
    fs.mkdirSync(payloadDir, { recursive: true })
    if (fs.existsSync(WORKSPACE_JSON)) {
      workspaceBackup = fs.readFileSync(WORKSPACE_JSON)
      fs.writeFileSync(path.join(trashDir, 'workspace.json'), workspaceBackup)
    }
    for (const sid of ids) {
      const sdir = findSessionDir(sid)
      const before = workspaceSnapshot(sid)
      let moved = false
      let bytes = 0
      if (sdir) {
        try { bytes = fs.statSync(path.join(sdir, 'session.v4.jsonl.zstd')).size } catch {}
        moveDir(sdir, path.join(payloadDir, sid))
        moved = true
      }
      if (detachFromWorkspace(sid)) workspaceChanged = true
      const pc = path.join(PCACHE_ROOT, sid + '.json')
      let cacheRemoved = false
      if (fs.existsSync(pc)) { try { fs.unlinkSync(pc); cacheRemoved = true } catch {} }
      manifest.sessions.push({ sessionId: sid, originalDir: sdir ?? null, bytes, moved, cacheRemoved, workspace: before })
    }
    fs.writeFileSync(path.join(trashDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  } catch (e) {
    // Roll back: put moved directories and workspace.json back, restart, fail.
    try {
      for (const rec of manifest.sessions) {
        if (!rec.moved || !rec.originalDir) continue
        const from = path.join(payloadDir, rec.sessionId)
        if (fs.existsSync(from)) moveDir(from, rec.originalDir)
      }
      if (workspaceBackup) {
        const tmp = WORKSPACE_JSON + '.restore-tmp'
        fs.writeFileSync(tmp, workspaceBackup)
        fs.renameSync(tmp, WORKSPACE_JSON)
      }
    } catch (re) { console.error('[delete-session] rollback warn:', String(re?.message || re)) }
    try { fs.rmSync(trashDir, { recursive: true, force: true }) } catch {}
    try { fs.unlinkSync(PRUNE_FLAG) } catch {}
    try { await startService() } catch (se) { console.error('[delete-session] restart-after-fail:', String(se?.message || se)) }
    throw e
  }

  try { fs.unlinkSync(PRUNE_FLAG) } catch {}
  const up = await startService().catch(() => false)
  return {
    ok: true,
    sessionId,
    trashId,
    trashDir,
    sessions: manifest.sessions.map(s => ({ sessionId: s.sessionId, moved: s.moved, bytes: s.bytes, cacheRemoved: s.cacheRemoved })),
    workspaceChanged,
    restarted: up,
    ...(up ? {} : { warning: '会话已删除，但服务未在预期时间内恢复，请稍后刷新页面' }),
  }
}

// --- core rewrite (delegates to the shared, validated session-rewrite module) ---
function readEvents(logPath) {
  return rewrite.readEvents(logPath)
}
function locateTarget(events, messageId) {
  return { kind: rewrite.locateTarget(events, messageId) }
}
/**
 * Compute and encode the pruned log. Throws a SessionRewriteError (with a
 * user-facing Chinese message and HTTP status) when the rewrite is unsafe.
 */
async function buildPrunedBuffer(logPath, messageId, mode = 'turn') {
  const { header, events } = readEvents(logPath)
  const kind = rewrite.locateTarget(events, messageId)
  const result = kind === 'inbox'
    ? rewrite.computeInboxPrune(events, messageId)
    : rewrite.computeDurablePrune(events, messageId, mode)
  const encoded = await rewrite.encodeLog(header, result.events)
  rewrite.assertRoundTrip(encoded, header, result.events.length)
  return { encoded, meta: result.meta }
}

function pidFilePids() {
  try {
    const s = fs.readFileSync(PID_FILE, 'utf8').trim()
    return /^\d+$/.test(s) ? [s] : []
  } catch { return [] }
}
function tcpListening(port, timeoutMs = 1200) {
  // Pure Node async TCP probe — no child process, no Windows commands.
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port, timeout: timeoutMs })
    let done = false
    const finish = (v) => { if (done) return; done = true; try { s.destroy() } catch {}; resolve(v) }
    s.once('connect', () => finish(true))
    s.once('error', () => finish(false))
    s.once('timeout', () => finish(false))
  })
}
const delay = (ms) => new Promise(r => setTimeout(r, ms))

async function stopService() {
  // The pidfile can be stale (a leftover start script may have brought another
  // Host up), so "the recorded pid is gone" is NOT proof that the port is free.
  // Rewriting a log while a Host still holds it would let the Host flush over
  // the rewrite, so the port itself is the authority: kill what we know, then
  // verify 3080 is closed, and ask the bash watcher to force-kill any listener
  // we cannot see from inside this daemon.
  const pids = pidFilePids()
  console.error('[stop] killing host pids:', pids.join(',') || '(none)')
  for (const pid of pids) {
    try { process.kill(Number(pid), 'SIGTERM'); console.error('[stop] process.kill', pid, 'sent') }
    catch (e) { if (e.code !== 'ESRCH') console.error('[stop] process.kill', pid, 'warn:', e.code || e.message) }
  }
  for (let i = 0; i < 40; i++) {
    if (!(await tcpListening(3080))) { console.error('[stop] port 3080 is free'); return }
    await delay(300)
  }
  console.error('[stop] 3080 still listening after process.kill; delegating force-kill to the watcher')
  try { fs.writeFileSync(KILL_REQUEST, String(Date.now())) } catch {}
  for (let i = 0; i < 60; i++) {
    if (!(await tcpListening(3080))) {
      try { fs.unlinkSync(KILL_REQUEST) } catch {}
      console.error('[stop] port 3080 is free after watcher force-kill')
      return
    }
    await delay(500)
  }
  throw new Error('stop service failed: 3080 still listening; refusing to rewrite the log')
}
async function startService() {
  // This daemon cannot spawn child processes reliably on this host (all
  // child_process calls return status 5). Instead, a pure-bash watcher running
  // as a foreground tool task restarts the Host. We just drop a request file
  // and wait for the port to come back using a pure-Node TCP probe.
  try { fs.writeFileSync(path.join(HERE, 'dsh-restart.request'), String(Date.now())) } catch {}
  console.error('[start] restart requested')
  for (let i = 0; i < 90; i++) {
    if (await tcpListening(3080)) {
      console.error('[start] host is back')
      return true
    }
    await delay(1000)
  }
  throw new Error('DSH service did not become ready after restart')
}

// Snapshot the log that is about to be rewritten. Best-effort: a backup
// failure must not silently block the user's delete, but it is reported.
function backupLog(logPath, sessionId, mode) {
  try {
    fs.mkdirSync(BACKUP_ROOT, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const dest = path.join(BACKUP_ROOT, `${sessionId}__${stamp}__${mode}.zstd`)
    fs.copyFileSync(logPath, dest)
    const mine = fs.readdirSync(BACKUP_ROOT).filter(f => f.startsWith(sessionId + '__')).sort()
    for (const f of mine.slice(0, Math.max(0, mine.length - BACKUP_KEEP))) {
      try { fs.unlinkSync(path.join(BACKUP_ROOT, f)) } catch {}
    }
    console.error('[backup] saved', path.basename(dest))
    return path.basename(dest)
  } catch (e) {
    console.error('[backup] warn:', String(e?.message || e))
    return null
  }
}

let busy = false
const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { cors(res, req); res.writeHead(204); return res.end() }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)

  if (url.pathname === '/health' && req.method === 'GET') {
    return json(res, 200, { ok: true, busy }, req)
  }

  if (url.pathname === '/delete-session' && req.method === 'POST') {
    if (!guardRequest(req, res)) return
    if (busy) return json(res, 409, { ok: false, error: 'another operation is in progress' }, req)
    let body = ''
    for await (const chunk of req) body += chunk
    let parsed
    try { parsed = JSON.parse(body || '{}') } catch { return json(res, 400, { ok: false, error: 'invalid JSON' }, req) }
    const { sessionId, includeDescendants } = parsed
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sessionId)) {
      return json(res, 400, { ok: false, error: 'invalid sessionId' }, req)
    }
    busy = true
    try {
      const result = await deleteSessionFlow(sessionId, includeDescendants === true)
      console.error(`[delete-session] ${sessionId} -> ${result.trashId} (${result.sessions.length} session(s))`)
      return json(res, 200, result, req)
    } catch (e) {
      try { fs.unlinkSync(PRUNE_FLAG) } catch {}
      return json(res, e?.status || 500, { ok: false, error: String(e?.message || e) }, req)
    } finally {
      busy = false
    }
  }

  if (url.pathname === '/prune' && req.method === 'POST') {
    if (!guardRequest(req, res)) return
    if (busy) return json(res, 409, { ok: false, error: 'another prune is in progress' }, req)
    let body = ''
    for await (const chunk of req) body += chunk
    let parsed
    try { parsed = JSON.parse(body || '{}') } catch { return json(res, 400, { ok: false, error: 'invalid JSON' }, req) }
    const { sessionId, messageId, mode } = parsed
    // The session id is only ever used as a single path segment under the
    // sessions root; reject anything that could escape it.
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sessionId)) {
      return json(res, 400, { ok: false, error: 'invalid sessionId' }, req)
    }
    if (typeof messageId !== 'string' || messageId.length === 0) {
      return json(res, 400, { ok: false, error: 'invalid messageId' }, req)
    }
    const pruneMode = mode === 'tail' ? 'tail' : 'turn'

    busy = true
    try {
      const dir = findSessionDir(sessionId)
      if (!dir) throw new Error('session not found: ' + sessionId)
      const logPath = path.join(dir, 'session.v4.jsonl.zstd')
      if (!fs.existsSync(logPath)) throw new Error('log not found')

      // 0) Preflight while the Host is still running. Never stop the service for
      // a target we cannot find: a hard stop would drop unflushed live events
      // for nothing. Live events drain to disk within ~200ms, so one short
      // retry covers a click that raced the write.
      let located = locateTarget(readEvents(logPath).events, messageId)
      for (let i = 0; i < 10 && located.kind === 'none'; i++) {
        await delay(300)
        located = locateTarget(readEvents(logPath).events, messageId)
      }
      console.error(`[prune] session=${sessionId} message=${messageId} mode=${pruneMode} located=${located.kind}`)
      if (located.kind === 'none') {
        return json(res, 404, {
          ok: false,
          error: '这条消息在会话日志里找不到（既不是已发送的消息，也不是队列中的待发消息）。请刷新页面后重试。',
        }, req)
      }
      // Dry-run the rewrite before stopping anything: unsupported rewrites
      // (first-turn delete, compaction refs) are refused without an outage.
      try {
        await buildPrunedBuffer(logPath, messageId, pruneMode)
      } catch (e) {
        return json(res, e?.status ?? 409, { ok: false, error: String(e?.message || e) }, req)
      }

      // 1) tell the watcher to stand down, then stop the Host to release handles
      try { fs.writeFileSync(PRUNE_FLAG, '1') } catch {}
      await stopService()

      let meta
      try {
        // 2) rewrite the log file (re-read after the stop: the Host may have
        // flushed more events, and the target may have changed kind)
        const after = locateTarget(readEvents(logPath).events, messageId)
        if (after.kind === 'none') throw new Error('target message vanished from the log after stop')
        const backup = backupLog(logPath, sessionId, after.kind)
        const built = await buildPrunedBuffer(logPath, messageId, pruneMode)
        const encoded = built.encoded
        meta = { ...built.meta, backup }
        const tmp = logPath + '.prune-tmp'
        const bak = logPath + '.prune-bak'
        fs.writeFileSync(tmp, encoded)
        fs.chmodSync(tmp, fs.statSync(logPath).mode)
        try {
          await rewrite.validateLogFile(tmp, sessionId, built.meta.keptEvents)
        } catch (ve) {
          try { fs.unlinkSync(tmp) } catch {}
          throw new Error('删除后校验未通过，已取消并保留原会话：' + String(ve?.message || ve))
        }
        fs.renameSync(logPath, bak)
        try { fs.renameSync(tmp, logPath) }
        catch (e) { fs.renameSync(bak, logPath); throw e }
        fs.unlinkSync(bak)

        // 3) clear this session's projection cache so stale view is not reused
        const pc = path.join(PCACHE_ROOT, sessionId + '.json')
        if (fs.existsSync(pc)) { try { fs.unlinkSync(pc) } catch {} }
      } catch (e) {
        // rewrite failed: restore the Host before reporting
        try { fs.unlinkSync(PRUNE_FLAG) } catch {}
        try { await startService() } catch (se) { console.error('[prune] restart-after-fail:', String(se?.message || se)) }
        throw e
      }

      // 4) ask the bash watcher to restart the Host with the fixed token
      try { fs.unlinkSync(PRUNE_FLAG) } catch {}
      const up = await startService()
      if (!up) throw new Error('Host did not restart after prune')

      return json(res, 200, { ok: true, sessionId, messageId, ...meta, restarted: true }, req)
    } catch (e) {
      // Always clear the flag so the watcher can restore service.
      try { fs.unlinkSync(PRUNE_FLAG) } catch {}
      return json(res, e?.status ?? 500, { ok: false, error: String(e?.message || e) }, req)
    } finally {
      busy = false
    }
  }

  json(res, 404, { ok: false, error: 'not found' }, req)
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`DSH prune service listening on http://127.0.0.1:${PORT}`)
})
