#!/usr/bin/env node
/** 桌面入口：确保控制台服务(3082)在运行并打开窗口。 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openApp } from './dsh-browser.mjs'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const NODE = process.execPath
const CONTROL = path.join(ROOT, 'dsh-control.mjs')
const PANEL_PORT = 3082
const PANEL_URL = `http://127.0.0.1:${PANEL_PORT}/`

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
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  const rawPath = pathKey ? String(env[pathKey] ?? '') : ''
  for (const k of Object.keys(env)) { if (k.toUpperCase() === 'PATH') delete env[k] }
  const cleanedPath = rawPath.split(';').filter((seg) => seg && !/safe-bin/i.test(seg)).join(';')
  env.PATH = cleanedPath || `${path.dirname(NODE)};${path.join(ROOT, 'tools', 'node_modules', '.bin')};C:\\Windows\\system32;C:\\Windows;C:\\Windows\\System32\\Wbem`
  for (const [name, fallback] of Object.entries(WINDOWS_ENV_DEFAULTS)) {
    if (!Object.keys(env).some((k) => k.toUpperCase() === name)) env[name] = fallback
  }
  return env
}

function openWindow(url) {
  // 隔离 profile 的 app 窗口：不碰用户日常浏览器的配置/历史/Cookie。
  openApp(url, { width: 900, height: 760 })
}

async function main() {
  if (await portOpen(PANEL_PORT)) {
    // 服务已在跑：它启动时会自己开一个窗口；这里再开一个也无妨，但避免重复，直接唤起即可。
    openWindow(PANEL_URL)
    return
  }
  const logFile = path.join(ROOT, 'dsh-console.log')
  const fd = fs.openSync(logFile, 'a')
  const child = spawn(NODE, [CONTROL], { cwd: ROOT, env: cleanEnv(), detached: true, windowsHide: true, stdio: ['ignore', fd, fd] })
  child.on('error', () => { /* 由端口探测体现 */ })
  child.unref()
  fs.closeSync(fd)

  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (await portOpen(PANEL_PORT)) break
    await new Promise((r) => setTimeout(r, 200))
  }
  // 服务自身启动时会 openPanel() 开一次窗口；这里只在超时(可能未开)时补开。
  if (!(await portOpen(PANEL_PORT))) {
    // 桌面入口是静默运行的（无控制台），失败原因写入日志方便排查。
    try { fs.appendFileSync(logFile, `[console-launcher] ${new Date().toISOString()} 控制台服务启动失败\n`) } catch { /* ignore */ }
    console.error('控制台服务启动失败，请查看 dsh-console.log')
    process.exitCode = 1
  }
}

main().catch((e) => { console.error(String(e?.message ?? e)); process.exitCode = 1 })
