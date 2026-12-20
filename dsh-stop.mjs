#!/usr/bin/env node
/**
 * DSH 一键关闭器（与 dsh-launcher.mjs 配套，供桌面「关闭DSH」双击调用）。
 *
 * 关闭顺序：
 *   1. 清理可能触发自动重启的请求文件（dsh-restart.request / dsh-kill.request / dsh-pruning.flag）
 *   2. 停掉重启 watcher（先校验命令行，避免误杀其它进程）
 *   3. 停掉 3080 宿主与 3081 兜底服务（按端口找 PID，杀整棵进程树）
 *   4. 等待端口释放并输出结果
 *
 * 纯 Node 实现，不依赖 Git Bash。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const HOST_PORT = 3080
const PRUNE_PORT = 3081
const WATCHER_WINPID = path.join(ROOT, 'dsh-watcher.winpid')
const SYS = process.env.SystemRoot || 'C:\\Windows'
const NETSTAT = path.join(SYS, 'System32', 'netstat.exe')
const TASKKILL = path.join(SYS, 'System32', 'taskkill.exe')
const POWERSHELL = path.join(SYS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { windowsHide: true, timeout: 10000, ...opts })
}

/** 返回监听指定端口的所有 PID（netstat 的 IPv4/IPv6 两行会去重）。 */
function listenerPids(port) {
  let out = ''
  try {
    out = run(NETSTAT, ['-ano'], { encoding: 'utf8' })
  } catch {
    return []
  }
  const ids = new Set()
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+\S+:(\d+)\b[^\n]*?\bLISTENING\s+(\d+)\b/i)
    if (m && Number(m[1]) === port) ids.add(m[2])
  }
  return [...ids]
}

function commandLine(pid) {
  try {
    const out = run(POWERSHELL, [
      '-NoProfile', '-NonInteractive', '-Command',
      `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if($p){$p.CommandLine}`,
    ], { encoding: 'utf8', timeout: 8000 })
    return out.trim()
  } catch {
    return ''
  }
}

function killTree(pid) {
  try {
    run(TASKKILL, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function removeRequestFiles() {
  const removed = []
  for (const name of ['dsh-restart.request', 'dsh-kill.request', 'dsh-pruning.flag']) {
    try {
      fs.unlinkSync(path.join(ROOT, name))
      removed.push(name)
    } catch {
      /* 不存在即忽略 */
    }
  }
  return removed
}

function stopWatcher() {
  let pid = NaN
  try {
    pid = Number.parseInt(fs.readFileSync(WATCHER_WINPID, 'utf8').trim(), 10)
  } catch {
    return '未运行过'
  }
  let result
  if (!processAlive(pid)) {
    result = '未运行'
  } else {
    const cmd = commandLine(pid)
    if (cmd && !cmd.includes('dsh-restart-watcher')) {
      result = `跳过（PID ${pid} 不是 watcher，可能已被系统复用）`
    } else {
      result = killTree(pid) ? `已停止（PID ${pid}）` : `停止失败（PID ${pid}）`
    }
  }
  // 无论 watcher 是否存活，都清掉它留下的 pid 文件（强制 kill 不会触发它的清理 trap）。
  for (const name of ['dsh-watcher.pid', 'dsh-watcher.winpid']) {
    try {
      fs.unlinkSync(path.join(ROOT, name))
    } catch {
      /* 不存在即忽略 */
    }
  }
  return result
}

function stopPort(port) {
  const pids = listenerPids(port)
  if (pids.length === 0) return '未运行'
  const killed = pids.filter((pid) => killTree(pid))
  if (killed.length === pids.length) return `已停止（PID ${pids.join(', ')}）`
  return `部分停止（目标 ${pids.join(', ')}，成功 ${killed.join(', ') || '无'}）`
}

function portOpen(port, timeoutMs = 600) {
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

async function main() {
  console.log('=== DSH 一键关闭 ===')

  const cleaned = removeRequestFiles()
  if (cleaned.length) console.log(`  已清理请求文件：${cleaned.join(', ')}`)

  console.log(`  重启 watcher：${stopWatcher()}`)
  await sleep(600) // 防止 watcher 在死亡前的最后一轮循环里又重启宿主

  console.log(`  DSH 宿主 (${HOST_PORT})：${stopPort(HOST_PORT)}`)
  console.log(`  兜底服务 (${PRUNE_PORT})：${stopPort(PRUNE_PORT)}`)

  let hostUp = true
  let pruneUp = true
  for (let i = 0; i < 20; i++) {
    hostUp = await portOpen(HOST_PORT)
    pruneUp = await portOpen(PRUNE_PORT)
    if (!hostUp && !pruneUp) break
    await sleep(400)
  }

  if (hostUp || pruneUp) {
    const busy = [hostUp ? HOST_PORT : null, pruneUp ? PRUNE_PORT : null].filter(Boolean)
    console.error(`\n部分端口仍被占用：${busy.join(', ')}`)
    console.error('可再运行一次本脚本，或在任务管理器中手动检查。')
    return 1
  }

  console.log('\nDSH 已全部关闭（3080 / 3081 / watcher 均已停止）。')
  console.log('需要再次使用时，双击桌面「启动DSH.cmd」。')
  return 0
}

main().then((code) => {
  process.exitCode = code
}).catch((error) => {
  console.error('关闭器异常：', error)
  process.exitCode = 1
})
