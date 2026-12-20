#!/usr/bin/env node
/**
 * DSH 控制台 —— 把启动/关闭/重启/状态/日志整合到一个窗口里。
 *
 * 用 Chrome 的 --app 模式打开本服务的首页，得到一个无地址栏的独立窗口；
 * 页面按钮通过同源 API 调用这里的实现，逻辑与 dsh-launcher / dsh-stop 一致。
 */
import http from 'node:http'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openApp } from './dsh-browser.mjs'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const ASSETS = path.join(ROOT, 'assets')
const HARNESS = path.join(ROOT, 'deepseek-harness')
const NODE = process.execPath
const NODE_BIN_DIR = path.join(ROOT, 'tools', 'node_modules', 'node', 'bin')
const OVERLAY = path.join(ROOT, 'dsh-privacy-overlay.yml')
const TOKEN = 'dOIynGA8LhCjBlagDCtc_-LGRouYB0R-MDV2XP1oY9Y'
const DSH_URL = `http://127.0.0.1:3080/?token=${TOKEN}`
const HOST_PORT = 3080
const PRUNE_PORT = 3081
const PANEL_PORT = 3082
const SYS = process.env.SystemRoot || 'C:\\Windows'
const NETSTAT = path.join(SYS, 'System32', 'netstat.exe')
const TASKKILL = path.join(SYS, 'System32', 'taskkill.exe')
const POWERSHELL = path.join(SYS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SANDBOX_ENV_PATTERNS = [
  /^NODE_OPTIONS$/i, /^BASH_ENV$/i, /^PYTHONPATH$/i,
  /^WORKBUDDY_/i, /^CODEBUDDY_/i, /^LSBOX_/i, /^SANDBOX_/i, /^BASH_FUNC_/i,
]
const WINDOWS_ENV_DEFAULTS = {
  SYSTEMROOT: 'C:\\Windows',
  WINDIR: 'C:\\Windows',
  COMSPEC: 'C:\\Windows\\system32\\cmd.exe',
  SYSTEMDRIVE: 'C:',
  PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC',
}

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  for (const key of Object.keys(env)) {
    if (SANDBOX_ENV_PATTERNS.some((re) => re.test(key))) delete env[key]
  }
  // PATH 里剔除沙箱的 safe-bin 垫片目录（Windows 分号分隔）；空则给默认值。
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  const rawPath = pathKey ? String(env[pathKey] ?? '') : ''
  for (const k of Object.keys(env)) { if (k.toUpperCase() === 'PATH') delete env[k] }
  const cleanedPath = rawPath.split(';').filter((seg) => seg && !/safe-bin/i.test(seg)).join(';')
  env.PATH = cleanedPath || `${NODE_BIN_DIR};${path.join(ROOT, 'tools', 'node_modules', '.bin')};C:\\Windows\\system32;C:\\Windows;C:\\Windows\\System32\\Wbem`
  // 补齐可能被外层环境裁剪掉的 Windows 系统变量。
  for (const [name, fallback] of Object.entries(WINDOWS_ENV_DEFAULTS)) {
    if (!Object.keys(env).some((k) => k.toUpperCase() === name)) env[name] = fallback
  }
  return env
}

function portOpen(port, timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    let done = false
    const finish = (v) => { if (!done) { done = true; socket.destroy(); resolve(v) } }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

function httpStatus(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => { res.resume(); resolve(res.statusCode ?? 0) })
    req.on('timeout', () => { req.destroy(); resolve(0) })
    req.on('error', () => resolve(0))
  })
}

function listenerPids(port) {
  let out = ''
  try { out = execFileSync(NETSTAT, ['-ano'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }) } catch { return [] }
  const ids = new Set()
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+\S+:(\d+)\b[^\n]*?\bLISTENING\s+(\d+)\b/i)
    if (m && Number(m[1]) === port) ids.add(m[2])
  }
  return [...ids]
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

function watcherPid() {
  try {
    const pid = Number.parseInt(fs.readFileSync(path.join(ROOT, 'dsh-watcher.winpid'), 'utf8').trim(), 10)
    return processAlive(pid) ? pid : null
  } catch { return null }
}

function killTree(pid) {
  try { execFileSync(TASKKILL, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 }); return true }
  catch { return false }
}

function spawnDetached(command, args, { cwd, env, logFile }) {
  // 日志超过 1MB 时先轮转一次，避免长期运行后日志无限膨胀。
  try { if (fs.statSync(logFile).size > 1024 * 1024) fs.renameSync(logFile, `${logFile}.old`) } catch { /* 不存在或无法轮转都忽略 */ }
  const fd = fs.openSync(logFile, 'a')
  const stamp = new Date().toISOString()
  const note = (msg) => { try { fs.appendFileSync(logFile, `[control] ${stamp} ${msg}\n`) } catch { /* ignore */ } }
  try { fs.writeSync(fd, `\n[control] ${stamp} start ${path.basename(command)} ${args.map((a) => path.basename(a)).join(' ')}\n`) } catch { /* ignore */ }
  let child
  try {
    child = spawn(command, args, { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', fd, fd] })
  } catch (error) {
    note(`spawn threw: ${String(error?.message ?? error)}`)
    fs.closeSync(fd)
    return
  }
  note(`spawned pid=${child.pid}`)
  child.on('error', (error) => note(`spawn error: ${String(error?.message ?? error)}`))
  child.on('exit', (code, signal) => note(`child exit code=${code} signal=${signal}`))
  child.unref()
  fs.closeSync(fd)
}

function startHost() {
  const env = cleanEnv({
    DSH_HOME: path.join(ROOT, 'dsh-home'),
    DSH_TELEMETRY_DISABLED: '1',
    DSH_TELEMETRY_MODE: 'DISABLED',
    DSH_WEB_TOKEN: TOKEN,
    PATH: `${NODE_BIN_DIR};${path.join(ROOT, 'tools', 'node_modules', '.bin')};${process.env.PATH ?? ''}`,
  })
  // 直接运行 CLI（等价于 pnpm 的 dsh 脚本），不经过 pnpm：pnpm 在 Windows 上会再
  // 起一个 `cmd /d /s /c node ...` 子进程，而宿主进程是无控制台的（detached），
  // 这个 cmd 会向系统申请一个新的可见控制台窗口并一直驻留（桌面出现黑框）。
  spawnDetached(NODE, [
    '--heapsnapshot-near-heap-limit=1', '--report-on-fatalerror',
    '--import', 'tsx/esm', 'apps/cli/src/bin.ts',
    '--profile', 'web', '--patch', OVERLAY, '--no-open',
  ], {
    cwd: HARNESS, env, logFile: path.join(ROOT, 'dsh-server.log'),
  })
}

function ensurePrune() {
  spawnDetached(NODE, ['--import', 'tsx/esm', path.join(ROOT, 'dsh-prune-server.mjs')], {
    cwd: HARNESS, env: cleanEnv(), logFile: path.join(ROOT, 'dsh-prune-server.log'),
  })
}

function findBash() {
  const candidates = [path.join(ROOT, 'tools', 'git', 'usr', 'bin', 'bash.exe')]
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  candidates.push(
    path.join(pf, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(pf86, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(pf, 'Git', 'bin', 'bash.exe'),
  )
  for (const c of candidates) { try { if (fs.statSync(c).isFile()) return c } catch { /* ignore */ } }
  return null
}

function ensureWatcher() {
  if (watcherPid() !== null) return
  const bash = findBash()
  if (bash === null) return
  spawnDetached(bash, ['dsh-restart-watcher.sh'], {
    cwd: ROOT, env: cleanEnv(), logFile: path.join(ROOT, 'dsh-restart-watcher.log'),
  })
}

function removeRequestFiles() {
  for (const name of ['dsh-restart.request', 'dsh-kill.request', 'dsh-pruning.flag']) {
    try { fs.unlinkSync(path.join(ROOT, name)) } catch { /* ignore */ }
  }
}

function tailLog(file, lines = 20) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join('\n')
  } catch { return '(暂无日志)' }
}

async function status() {
  const [host, prune, watcher] = await Promise.all([
    portOpen(HOST_PORT), portOpen(PRUNE_PORT), Promise.resolve(watcherPid() !== null),
  ])
  const login = host ? await httpStatus(DSH_URL) : 0
  const health = prune ? await httpStatus(`http://127.0.0.1:${PRUNE_PORT}/health`) : 0
  return {
    host: { up: host, pids: listenerPids(HOST_PORT), login },
    prune: { up: prune, pids: listenerPids(PRUNE_PORT), health },
    watcher: { up: watcher, pid: watcherPid() },
  }
}

async function doStart() {
  if (await portOpen(HOST_PORT)) return { ok: true, message: 'DSH 已在运行，无需重复启动。' }
  ensurePrune()
  ensureWatcher()
  startHost()
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) { if (await portOpen(HOST_PORT)) break; await sleep(800) }
  if (!(await portOpen(HOST_PORT))) {
    const tail = tailLog(path.join(ROOT, 'dsh-server.log'), 5).replace(/\s+/g, ' ').trim().slice(-260)
    return { ok: false, message: `启动超时，请查看运行日志。最近日志：${tail || '(空)'}` }
  }
  // 等登录路由真正就绪（未就绪时会短暂返回 401），再回报“已就绪”。
  for (let i = 0; i < 20; i++) { const s = await httpStatus(DSH_URL); if (s === 303 || s === 200) break; await sleep(600) }
  return { ok: true, message: 'DSH 已就绪。' }
}

async function doStop() {
  const note = (m) => { try { fs.appendFileSync(path.join(ROOT, 'dsh-console.log'), `[stop] ${new Date().toISOString()} ${m}\n`) } catch { /* ignore */ } }
  note('begin')
  removeRequestFiles()
  // 结束 watcher：按命令行精确匹配（避免 pid 复用误杀），失败时退回 pid 文件。
  const wpid = watcherPid()
  let psOk = false
  try {
    const out = execFileSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='bash.exe'" | Where-Object { $_.CommandLine -match 'dsh-restart-watcher' } | ForEach-Object { $_.ProcessId }`],
      { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim()
    psOk = true
    for (const line of out.split(/\r?\n/)) {
      const p = Number.parseInt(line.trim(), 10)
      if (Number.isInteger(p) && p > 0) { killTree(p); note(`watcher killed pid=${p}`) }
    }
  } catch (e) { note(`ps watcher scan failed: ${String(e?.message ?? e).slice(0, 100)}`) }
  if (!psOk && wpid !== null) { killTree(wpid); note(`watcher killed by pidfile pid=${wpid}`) }
  for (const name of ['dsh-watcher.pid', 'dsh-watcher.winpid']) { try { fs.unlinkSync(path.join(ROOT, name)) } catch { /* ignore */ } }
  await sleep(500)
  const killed = []
  for (const port of [HOST_PORT, PRUNE_PORT]) {
    const pids = listenerPids(port)
    note(`port ${port} pids=${JSON.stringify(pids)}`)
    for (const pid of pids) { const ok = killTree(pid); note(`kill ${pid} -> ${ok}`); if (ok) killed.push(pid) }
  }
  for (let i = 0; i < 20; i++) {
    if (!(await portOpen(HOST_PORT)) && !(await portOpen(PRUNE_PORT))) break
    await sleep(400)
  }
  const busy = []
  if (await portOpen(HOST_PORT)) busy.push(HOST_PORT)
  if (await portOpen(PRUNE_PORT)) busy.push(PRUNE_PORT)
  if (busy.length) { note(`busy=${busy.join(',')}`); return { ok: false, message: `端口仍被占用：${busy.join(', ')}` } }
  note('done')
  return { ok: true, message: '已全部关闭（宿主、兜底服务、监视器）。' }
}

function openPage(url) {
  // 隔离 profile 的 app 窗口：不修改用户机器自带浏览器的任何设置。
  openApp(url)
}

const HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH 控制台 · LimiXimi</title>
<style>
:root{--bg:#0f1115;--panel:#181b22;--panel2:#20242e;--line:#2b3040;--text:#e8eaf0;--muted:#9aa3b8;--accent:#6c8cff;--ok:#3ecf8e;--warn:#f0a23c;--err:#f06a6a;}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:"Microsoft YaHei",system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px}
.wrap{max-width:820px;margin:0 auto;padding:24px 24px 48px}
header{display:flex;align-items:center;gap:12px;margin-bottom:6px}
.logo{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#6c8cff,#8a6cff);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:18px;color:#fff}
h1{font-size:20px;margin:0;font-weight:650} .sub{color:var(--muted);font-size:12px;margin:2px 0 0}
.author{flex:none;display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:6px 12px;min-height:32px;line-height:1.4;border:1px solid var(--line);border-radius:999px;background:var(--panel);white-space:nowrap;cursor:pointer;transition:.15s} .author:hover{border-color:var(--accent);background:var(--panel2)} .author b{color:var(--accent);font-weight:700}
.tip-btn{flex:none;display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:6px 12px;min-height:32px;line-height:1.4;border:1px solid #6b4b2a;border-radius:999px;background:linear-gradient(135deg,#3a2a18,#2a2016);color:#ffcf8a;cursor:pointer;font-family:inherit;transition:.15s;white-space:nowrap}
.tip-btn:hover{background:linear-gradient(135deg,#4a3520,#34281a);border-color:#a8763a;color:#ffe0a8}
.tip-btn .heart{color:#ff8a9a;font-size:14px}
.mask{position:fixed;inset:0;background:rgba(0,0,0,.72);display:none;align-items:center;justify-content:center;z-index:200;padding:20px}
.mask.show{display:flex}
.modal{position:relative;width:min(560px,100%);background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:26px 28px 22px;box-shadow:0 24px 70px rgba(0,0,0,.6);text-align:center}
.modal .x{position:absolute;top:10px;right:12px;width:30px;height:30px;border:none;background:transparent;color:var(--muted);font-size:22px;cursor:pointer;border-radius:8px;font-family:inherit;line-height:1}
.modal .x:hover{background:var(--panel2);color:var(--text)}
.modal h2{margin:0 0 6px;font-size:18px;font-weight:650;color:#ffcf8a}
.modal .lead{margin:0 0 18px;color:var(--muted);font-size:12px;line-height:1.8}
.qrs{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.qr{background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:14px 12px}
.qr img{display:block;width:100%;max-width:200px;height:auto;margin:0 auto 10px;border-radius:8px;background:#fff;padding:6px}
.qr .lbl{font-size:13px;font-weight:600;color:var(--text)}
.qr.w .lbl{color:#5fd0a0} .qr.a .lbl{color:#6aa8ff}
.modal .tail{margin:16px 0 0;color:#5d6577;font-size:11px}
.join{margin-top:18px;padding:16px 16px 14px;background:var(--panel2);border:1px solid var(--line);border-radius:12px;text-align:left}
.join-title{font-size:14px;font-weight:650;color:#8ad7ff;margin-bottom:8px}
.join-desc{font-size:12px;line-height:1.75;color:var(--muted);margin:0 0 12px}
.join-btn{width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border:1px dashed #3a6a8a;border-radius:10px;background:#16222c;color:#bfe3ff;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;transition:.15s}
.join-btn:hover{background:#1b2b38;border-color:#5aa0c8}
.join-btn span{font-size:11px;font-weight:400;color:#7fb0cc}
.section-title{font-size:12px;color:var(--muted);letter-spacing:.5px;margin:26px 0 10px;text-transform:uppercase}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
.card .name{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:7px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--line);flex:none}
.dot.on{background:var(--ok);box-shadow:0 0 0 4px rgba(62,207,142,.14)}
.dot.off{background:var(--err)}
.card .state{font-size:19px;font-weight:650;margin:10px 0 4px}
.card .meta{color:var(--muted);font-size:12px}
.s1 .state.on{color:var(--ok)} .s1 .state.off{color:var(--err)}
.actions{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;min-height:52px;padding:0 16px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--text);font-size:14px;font-weight:600;cursor:pointer;transition:.15s;font-family:inherit}
.btn:hover{border-color:#3a4152;background:var(--panel2)} .btn:active{transform:translateY(1px)}
.btn.primary{background:linear-gradient(135deg,#5b7cff,#7a5cff);border-color:transparent;color:#fff}
.btn.primary:hover{filter:brightness(1.08)} .btn.danger{color:#ff9b9b;border-color:#5a3038;background:#2a1b20}
.btn.danger:hover{background:#3a2028} .btn:disabled{opacity:.5;cursor:not-allowed}
.btn .ico{font-size:17px}
.hint{color:var(--muted);font-size:12px;line-height:1.7;margin-top:12px;padding:12px 14px;background:var(--panel);border:1px solid var(--line);border-radius:10px}
.logbox{background:#0b0d11;border:1px solid var(--line);border-radius:10px;padding:12px;height:190px;overflow:auto;font-family:Consolas,Monaco,monospace;font-size:11.5px;line-height:1.55;color:#c8d0e0;white-space:pre-wrap;word-break:break-all}
.tabs{display:flex;gap:6px;margin-bottom:8px}
.tab{padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--muted);cursor:pointer;font-size:12px;font-family:inherit}
.tab.active{color:var(--text);border-color:var(--accent);background:#20263a}
#toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(20px);background:var(--panel2);border:1px solid var(--line);padding:12px 20px;border-radius:10px;font-size:13px;opacity:0;transition:.25s;pointer-events:none;box-shadow:0 10px 30px rgba(0,0,0,.4);z-index:99}
#toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
#toast.ok{border-color:#2e7d5b}#toast.err{border-color:#8a3b3b}
.foot{text-align:center;color:#5d6577;font-size:11px;margin-top:26px}
</style></head><body>
<div class="wrap">
<header>
<div class="logo">D</div>
<div style="flex:1"><h1>DeepSeek Harness 控制台</h1><p class="sub">启动、关闭与状态监控，都在这里</p></div>
<div style="display:flex;align-items:center;gap:8px;flex:none">
<span class="author" id="author-tag" title="点击联系作者 · AI同合交流群：1138677085">作者：<b>LimiXimi</b></span>
<button class="tip-btn" id="tip-btn" title="支持作者"><span class="heart">♥</span>请作者喝咖啡</button>
</div>
</header>

<div class="section-title">运行状态</div>
<div class="cards s1">
<div class="card"><div class="name"><span class="dot" id="d-host"></span>DSH 宿主 · 3080</div><div class="state" id="s-host">检测中…</div><div class="meta" id="m-host">—</div></div>
<div class="card"><div class="name"><span class="dot" id="d-prune"></span>兜底服务 · 3081</div><div class="state" id="s-prune">检测中…</div><div class="meta" id="m-prune">—</div></div>
<div class="card"><div class="name"><span class="dot" id="d-watch"></span>重启监视器</div><div class="state" id="s-watch">检测中…</div><div class="meta" id="m-watch">—</div></div>
</div>

<div class="section-title">操作</div>
<div class="actions">
<button class="btn primary" id="b-start"><span class="ico">▶</span>一键启动 DSH</button>
<button class="btn" id="b-open"><span class="ico">↗</span>打开 DSH 窗口</button>
<button class="btn" id="b-restart"><span class="ico">⟳</span>重启服务</button>
<button class="btn danger" id="b-stop"><span class="ico">■</span>关闭全部服务</button>
</div>
<div class="hint">「一键启动」会自动拉起 3081 兜底服务和监视器并等待就绪；「关闭全部」会一并停掉宿主、兜底服务和监视器，不会自动重启。需要重新使用时再点启动即可。</div>

<div class="section-title">运行日志</div>
<div class="tabs">
<button class="tab active" data-log="server">宿主日志</button>
<button class="tab" data-log="prune">删除服务日志</button>
<button class="tab" data-log="watcher">监视器日志</button>
</div>
<div class="logbox" id="log">加载中…</div>

<div class="foot">DeepSeek Harness 本地控制台 · 由 LimiXimi 定制打包 · 固定地址 127.0.0.1:3080</div>
</div>

<div class="mask" id="tip-mask">
<div class="modal" role="dialog" aria-modal="true" aria-label="支持作者">
<button class="x" id="tip-close" title="关闭">×</button>
<h2>♥ 关于作者 · LimiXimi</h2>
<p class="lead">这个控制台完全免费、无广告、不联网、不收集你的任何数据。欢迎加入交流群一起探讨，也欢迎用一杯咖啡支持作者继续打磨。</p>
<div class="join-title" style="margin-top:4px">☕ 请作者喝杯咖啡</div>
<div class="qrs">
<div class="qr w"><img src="/qr/wechat" alt="微信打赏码"><div class="lbl">微信打赏</div></div>
<div class="qr a"><img src="/qr/alipay" alt="支付宝收款码"><div class="lbl">支付宝打赏</div></div>
</div>
<p class="tail">扫码金额随意 · 感谢每一份支持 ☕</p>
<div class="join">
<div class="join-title">♥ 欢迎加入 AI同合交流群</div>
<p class="join-desc">一个人摸索容易走弯路，一群人交流才能进步更快。欢迎加入交流群，一起分享经验、互通有无、互助答疑——你的每个问题或心得，都可能正好帮到另一个人。</p>
<button class="join-btn" id="join-btn" title="点击复制群号"><span>群号：1138677085</span><span id="join-copy">点击复制 ▢</span></button>
</div>
</div>
</div>

<div id="toast"></div>
<script>
const $=id=>document.getElementById(id);
let busy=false, curLog='server';
function toast(msg,ok=true){const t=$('toast');t.textContent=msg;t.className='show '+(ok?'ok':'err');clearTimeout(t._t);t._t=setTimeout(()=>t.className='',2600)}
function setLoading(on){busy=on;['b-start','b-open','b-restart','b-stop'].forEach(id=>$(id).disabled=on)}
function card(id,up,state,meta){$('d-'+id).className='dot '+(up?'on':'off');$('s-'+id).className='state '+(up?'on':'off');$('s-'+id).textContent=state;$('m-'+id).textContent=meta}
async function refresh(){
  try{const r=await fetch('/api/status');const s=await r.json();
    card('host',s.host.up,s.host.up?'运行中':'未运行',s.host.up?('PID '+(s.host.pids.join(',')||'?')+' · 登录 '+s.host.login):'端口未监听');
    card('prune',s.prune.up,s.prune.up?'运行中':'未运行',s.prune.up?('PID '+(s.prune.pids.join(',')||'?')+' · health '+s.prune.health):'端口未监听');
    card('watch',s.watcher.up,s.watcher.up?'运行中':'未运行',s.watcher.up?('PID '+s.watcher.pid):'未运行');
  }catch(e){toast('状态获取失败：'+e.message,false)}
}
async function loadLog(){try{const r=await fetch('/api/log?name='+curLog);$('log').textContent=await r.text()}catch(e){$('log').textContent='日志读取失败：'+e.message}}
async function action(url,label){if(busy)return;setLoading(true);toast(label+'…');try{const r=await fetch(url,{method:'POST'});const j=await r.json();toast(j.message,j.ok);if(url!=='/api/open')await refresh()}catch(e){toast('操作失败：'+e.message,false)}finally{setLoading(false)}}
$('b-start').onclick=()=>action('/api/start','正在启动');
$('b-stop').onclick=()=>action('/api/stop','正在关闭');
$('b-restart').onclick=()=>action('/api/restart','正在重启');
$('b-open').onclick=()=>action('/api/open','正在打开');
document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));t.classList.add('active');curLog=t.dataset.log;loadLog()});
const mask=$('tip-mask');
$('tip-btn').onclick=()=>mask.classList.add('show');
$('author-tag').onclick=()=>mask.classList.add('show');
$('tip-close').onclick=()=>mask.classList.remove('show');
mask.onclick=e=>{if(e.target===mask)mask.classList.remove('show')};
document.addEventListener('keydown',e=>{if(e.key==='Escape')mask.classList.remove('show')});
$('join-btn').onclick=async()=>{const n='1138677085';try{await navigator.clipboard.writeText(n)}catch(e){const t=document.createElement('textarea');t.value=n;document.body.appendChild(t);t.select();try{document.execCommand('copy')}catch(_){}t.remove()}$('join-copy').textContent='已复制 ✓';toast('群号已复制：'+n);setTimeout(()=>{const el=$('join-copy');if(el)el.textContent='点击复制 ▢'},2000)};
setInterval(refresh,5000);setInterval(loadLog,8000);refresh();loadLog();
</script></body></html>`

async function handle(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PANEL_PORT}`)
  const sendJson = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)) }
  const sendText = (text) => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text) }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(HTML); return
  }
  if (url.pathname === '/qr/wechat' || url.pathname === '/qr/alipay') {
    const file = path.join(ASSETS, url.pathname === '/qr/wechat' ? 'wechat-qr.jpg' : 'alipay-qr.jpg')
    try {
      const buf = fs.readFileSync(file)
      res.writeHead(200, { 'Content-Type': 'image/jpeg; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(buf)
    } catch {
      res.writeHead(404); res.end('not found')
    }
    return
  }
  if (url.pathname === '/api/status') { sendJson(await status()); return }
  if (url.pathname === '/api/diag') {
    // 轻量自检：确认控制台还能创建子进程（用于排查启动超时）。
    const r = spawnSync(NODE, ['-v'], { encoding: 'utf8', timeout: 8000, windowsHide: true })
    sendJson({ node: process.version, spawnStatus: r.status, pathHead: String(process.env.PATH ?? '').slice(0, 160), nodeOptions: process.env.NODE_OPTIONS ?? null })
    return
  }
  if (url.pathname === '/api/log') { sendText(tailLog(path.join(ROOT, `dsh-${url.searchParams.get('name') || 'server'}.log`), 60)); return }
  if (req.method === 'POST') {
    if (url.pathname === '/api/start') { sendJson(await doStart()); return }
    if (url.pathname === '/api/stop') { sendJson(await doStop()); return }
    if (url.pathname === '/api/restart') {
      const a = await doStop(); const b = a.ok ? await doStart() : { ok: false, message: '停止失败，已取消重启。' }
      sendJson({ ok: a.ok && b.ok, message: `停止：${a.message} 启动：${b.message}` }); return
    }
    if (url.pathname === '/api/open') { openPage(DSH_URL); sendJson({ ok: true, message: '已在浏览器中打开 DSH。' }); return }
    if (url.pathname === '/api/quit') { sendJson({ ok: true, message: '控制台正在退出。' }); setTimeout(() => process.exit(0), 200); return }
  }
  res.writeHead(404); res.end('not found')
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    try { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, message: String(e?.message ?? e) })) } catch { /* ignore */ }
  })
}).listen(PANEL_PORT, '127.0.0.1', () => {
  console.log(`DSH 控制台已启动：http://127.0.0.1:${PANEL_PORT}/`)
})

function openPanel() {
  const panelUrl = `http://127.0.0.1:${PANEL_PORT}/`
  // 隔离 profile 的 app 窗口，带作者标识标题。
  openApp(panelUrl, { width: 900, height: 760 })
}
openPanel()
