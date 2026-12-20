#!/usr/bin/env node
/**
 * dsh-prune-core: physically remove one Q&A turn from a DSH session log.
 *
 * Manual recovery / advanced CLI. The actual rewrite lives in the shared,
 * validated module used by the in-host route and the 3081 service:
 *   deepseek-harness/packages/api/session-controller/src/session-rewrite.ts
 * so turn renumbering, seq-reference remapping, inbox splice rewriting and
 * DSH's own validator are applied identically everywhere.
 *
 * USAGE:
 *   node --import tsx/esm dsh-prune-core.mjs <sessionId> <messageId|seq> [--apply] [--i-know-the-agent-is-stopped]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HARNESS = path.join(HERE, 'deepseek-harness')
const rewrite = await import(pathToFileURL(path.join(HARNESS, 'packages/api/session-controller/src/session-rewrite.ts')).href)

const [, , sessionId, targetArg, ...rest] = process.argv
const FORCE = rest.includes('--i-know-the-agent-is-stopped')
const APPLY = rest.includes('--apply')

function fail(msg) { console.error('ERROR:', msg); process.exit(2) }
if (!sessionId || !targetArg) fail('usage: dsh-prune-core.mjs <sessionId> <messageId|seq> [--apply] [--i-know-the-agent-is-stopped]')

const SESS_ROOT = path.join(HERE, 'dsh-home/sessions')
function findSessionDir(id) {
  for (const p of fs.readdirSync(SESS_ROOT)) {
    const candidate = path.join(SESS_ROOT, p, id)
    if (fs.existsSync(candidate)) return candidate
  }
  return undefined
}
const dir = findSessionDir(sessionId)
if (!dir) fail(`session ${sessionId} not found`)
const logPath = path.join(dir, 'session.v4.jsonl.zstd')
if (!fs.existsSync(logPath)) fail(`no log at ${logPath}`)

const { header, events } = rewrite.decodeLog(fs.readFileSync(logPath))

let messageId = targetArg
if (!events.some(e => e.type === 'user/message' && e.data?.source?.kind === 'user' && e.data?.id === targetArg)
  && /^\d+$/.test(targetArg)) {
  const hit = events.find(e => e.seq === Number(targetArg))
  if (hit?.type === 'user/message' && hit.data?.source?.kind === 'user') messageId = String(hit.data.id)
}

let result
try {
  const kind = rewrite.locateTarget(events, messageId)
  if (kind === 'none') fail('target user message not found (must be a human user/message)')
  result = kind === 'inbox'
    ? rewrite.computeInboxPrune(events, messageId)
    : rewrite.computeDurablePrune(events, messageId, 'turn')
} catch (e) {
  fail(String(e?.message || e))
}

const encoded = await rewrite.encodeLog(header, result.events)
rewrite.assertRoundTrip(encoded, header, result.events.length)

const tmp = logPath + '.prune-tmp'
fs.writeFileSync(tmp, encoded)
try {
  await rewrite.validateLogFile(tmp, sessionId, result.events.length)
} catch (e) {
  fs.unlinkSync(tmp)
  fail('candidate failed DSH validation: ' + String(e?.message || e))
}

const summary = {
  sessionId,
  targetMessageId: messageId,
  meta: result.meta,
  bytesBefore: fs.statSync(logPath).size,
  bytesAfter: encoded.length,
  applied: false,
}
console.log(JSON.stringify(summary, null, 2))

if (APPLY) {
  if (!FORCE) { fs.unlinkSync(tmp); fail('refusing to apply without --i-know-the-agent-is-stopped (the session agent must be stopped/offline)') }
  const bak = logPath + '.prune-bak'
  fs.renameSync(logPath, bak)
  try {
    fs.renameSync(tmp, logPath)
  } catch (e) {
    fs.renameSync(bak, logPath)
    throw e
  }
  fs.unlinkSync(bak)
  console.log('APPLIED: log rewritten in place')
} else {
  fs.unlinkSync(tmp)
}
