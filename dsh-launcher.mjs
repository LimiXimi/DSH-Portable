#!/usr/bin/env node
/**
 * DSH 一键启动器（供桌面快捷方式调用）。
 *
 * 做的事情：
 *   1. 3080 已在监听 → 直接打开浏览器；
 *   2. 否则依次拉起 3081 兜底服务、重启 watcher、DSH 宿主（全部后台常驻、日志追加）；
 *   3. 等待 3080 就绪后用默认浏览器打开固定 token 链接。
 *
 * 不依赖 Git Bash：宿主与 3081 都直接用内置 Node 启动；watcher 需要 bash，
 * 找不到时跳过（热删除不依赖 watcher，只影响 3081 兜底路径的重启）。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openApp } from './dsh-browser.mjs'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const HARNESS = path.join(ROOT, 'deepseek-harness')
const NODE = process.execPath
const NODE_BIN_DIR = path.join(ROOT, 'tools', 'node_modules', 'node', 'bin')
const OVERLAY = path.join(ROOT, 'dsh-privacy-overlay.yml')
const TOKEN = 'dOIynGA8LhCjBlagDCtc_-LGRouYB0R-MDV2XP1oY9Y'
const URL = `http://127.0.0.1:3080/?token=${TOKEN}`
const NO_OPEN = process.argv.includes('--no-open')
const HOST_PORT = 3080
const PRUNE_PORT = 3081
const WAIT_MS = 60_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

/** 清理外层沙箱可能注入的 Node/Bash 垫片变量，保证后台进程行为正常。 */
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  for (const key of Object.keys(env)) {
    if (SANDBOX_ENV_PATTERNS.some((re) => re.test(key))) delete env[key]
  }
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  const rawPath = pathKey ? String(env[pathKey] ?? '') : ''
  for (const k of Object.keys(env)) { if (k.toUpperCase() === 'PATH') delete env[k] }
  const cleanedPath = rawPath.split(';').filter((seg) => seg && !/safe-bin/i.test(seg)).join(';')
  env.PATH = cleanedPath || `${NODE_BIN_DIR};${path.join(ROOT, 'tools', 'node_modules', '.bin')};C:\\Windows\\system32;C:\\Windows;C:\\Windows\\System32\\Wbem`
  for (const [name, fallback] of Object.entries(WINDOWS_ENV_DEFAULTS)) {
    if (!Object.keys(env).some((k) => k.toUpperCase() === name)) env[name] = fallback
  }
  return env
}

function portOpen(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

function httpStatus(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('timeout', () => { req.destroy(); resolve(0) })
    req.on('error', () => resolve(0))
  })
}

function httpOk(url, timeoutMs = 1500) {
  return httpStatus(url, timeoutMs).then((status) => status === 200)
}

/** 后台启动一个常驻进程：独立进程组、无窗口、输出追加到日志文件。 */
function spawnDetached(command, args, { cwd, env, logFile }) {
  const fd = fs.openSync(logFile, 'a')
  try {
    fs.writeSync(fd, `\n[launcher] ${new Date().toISOString()} start ${command} ${args.join(' ')}\n`)
  } catch { /* 日志写失败不影响启动 */ }
  const child = spawn(command, args, {
    cwd,
    env,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
  })
  child.on('error', () => { /* 由后续端口探测体现失败 */ })
  child.unref()
  fs.closeSync(fd)
  return child
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** 找 Git Bash（只用于启动纯 bash 的 watcher）。优先用包内自带的 PortableGit。 */
function findBash() {
  const candidates = [path.join(ROOT, 'tools', 'git', 'usr', 'bin', 'bash.exe')]
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  candidates.push(
    path.join(pf, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(pf86, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(pf, 'Git', 'bin', 'bash.exe'),
  )
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch { /* 继续找 */ }
  }
  return null
}

function ensureWatcher(env) {
  const winpidFile = path.join(ROOT, 'dsh-watcher.winpid')
  let pid = NaN
  try { pid = Number.parseInt(fs.readFileSync(winpidFile, 'utf8').trim(), 10) } catch { /* 未运行过 */ }
  if (processAlive(pid)) return true
  const bash = findBash()
  if (bash === null) {
    console.log('  - 未找到 Git Bash，跳过 watcher（不影响正常使用）')
    return false
  }
  spawnDetached(bash, ['dsh-restart-watcher.sh'], {
    cwd: ROOT, env, logFile: path.join(ROOT, 'dsh-restart-watcher.log'),
  })
  return true
}

function ensurePruneServer(env) {
  const logFile = path.join(ROOT, 'dsh-prune-server.log')
  spawnDetached(NODE, ['--import', 'tsx/esm', path.join(ROOT, 'dsh-prune-server.mjs')], {
    cwd: HARNESS, env, logFile,
  })
}

function startHost(env) {
  const logFile = path.join(ROOT, 'dsh-server.log')
  const hostEnv = {
    ...env,
    DSH_HOME: path.join(ROOT, 'dsh-home'),
    DSH_TELEMETRY_DISABLED: '1',
    DSH_TELEMETRY_MODE: 'DISABLED',
    DSH_WEB_TOKEN: TOKEN,
    PATH: `${NODE_BIN_DIR};${path.join(ROOT, 'tools', 'node_modules', '.bin')};${env.PATH ?? ''}`,
  }
  // 直接运行 CLI（等价于 pnpm 的 dsh 脚本）而不是走 pnpm：pnpm 在 Windows 会再
  // spawn 一个 `cmd /d /s /c node ...`，它会给自己申请新的可见控制台窗口并驻留（黑框）。
  spawnDetached(NODE, [
    '--heapsnapshot-near-heap-limit=1', '--report-on-fatalerror',
    '--import', 'tsx/esm', 'apps/cli/src/bin.ts',
    '--profile', 'web', '--patch', OVERLAY, '--no-open',
  ], { cwd: HARNESS, env: hostEnv, logFile })
}

function openBrowser(url) {
  // 隔离 profile 的 app 窗口：不修改用户机器自带浏览器的任何设置。
  openApp(url)
}

function tailLog(file, lines = 12) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    return text.split(/\r?\n/).filter(Boolean).slice(-lines).join('\n')
  } catch {
    return '(无日志)'
  }
}

async function main() {
  console.log('=== DSH 一键启动器 ===')
  const env = cleanEnv()

  if (await portOpen(HOST_PORT)) {
    console.log('DSH 已在运行（3080）。')
    if (!NO_OPEN) openBrowser(URL)
    return 0
  }

  // 兜底服务与 watcher 都是尽力而为，失败不阻塞主流程。
  try {
    if (await httpOk(`http://127.0.0.1:${PRUNE_PORT}/health`)) {
      console.log('3081 兜底服务已在运行。')
    } else {
      console.log('启动 3081 兜底服务…')
      ensurePruneServer(env)
    }
    ensureWatcher(env)
  } catch (error) {
    console.log(`辅助服务启动跳过：${String(error?.message ?? error)}`)
  }

  console.log('启动 DSH 宿主（后台运行，日志写入 dsh-server.log）…')
  startHost(env)

  const deadline = Date.now() + WAIT_MS
  let ready = false
  while (Date.now() < deadline) {
    if (await portOpen(HOST_PORT)) { ready = true; break }
    await sleep(800)
  }

  if (!ready) {
    console.error(`\n启动超时（${WAIT_MS / 1000}s 内 3080 未监听）。最近日志：`)
    console.error(tailLog(path.join(ROOT, 'dsh-server.log')))
    return 1
  }

  // 端口刚监听时认证路由可能还在初始化，稍等并确认 HTTP 服务真正可响应（303/401 都算就绪）。
  for (let i = 0; i < 15; i++) {
    const status = await httpStatus(URL)
    if (status > 0 && status < 500) break
    await sleep(700)
  }

  if (NO_OPEN) {
    console.log('DSH 已就绪（按 --no-open 要求，未打开浏览器）。')
  } else {
    console.log('DSH 已就绪，正在打开浏览器…')
    openBrowser(URL)
  }
  return 0
}

main().then((code) => {
  process.exitCode = code
}).catch((error) => {
  console.error('启动器异常：', error)
  process.exitCode = 1
})
