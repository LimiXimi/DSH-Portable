#!/usr/bin/env node
/**
 * DSH 通用浏览器启动器（所有入口共用）。
 *
 * 设计目标：
 *  1. 不硬编码任何机器特定路径。浏览器按如下顺序探测，逐层回退：
 *       DSH_BROWSER 环境变量 → Windows 注册表 App Paths → 常见安装位置
 *       → PATH → 系统默认浏览器（cmd start）。
 *  2. 每个窗口都使用隔离的 --user-data-dir（默认包内 dsh-home/.browser-profile），
 *     不读写用户日常浏览器的配置 / 历史 / Cookie，不改系统默认浏览器，
 *     不装任何插件、不弹“设为默认”提示。
 *  3. 以 --app 模式打开无地址栏独立窗口，作为控制台 / 主界面窗口。
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SYS = process.env.SystemRoot || 'C:\\Windows'
const REG = path.join(SYS, 'System32', 'reg.exe')
const COMSPEC = process.env.ComSpec || path.join(SYS, 'System32', 'cmd.exe')
const PROFILE_DIR = process.env.DSH_BROWSER_PROFILE
  ? path.resolve(process.env.DSH_BROWSER_PROFILE)
  : path.join(ROOT, 'dsh-home', '.browser-profile')

/** 查注册表里的浏览器 App Paths（Chrome / Edge 安装器都会注册）。 */
function registryBrowser(exe) {
  if (process.platform !== 'win32') return null
  const keys = [
    `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
    `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
    `HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
  ]
  for (const key of keys) {
    try {
      const out = execFileSync(REG, ['query', key, '/ve'], {
        encoding: 'utf8', windowsHide: true, timeout: 4000,
      })
      const m = out.match(/REG_SZ\s+(.+?)\s*$/m)
      if (m && m[1]) {
        const p = m[1].trim().replace(/^"|"$/g, '')
        if (path.isAbsolute(p) && fs.existsSync(p)) return p
      }
    } catch { /* 键不存在，试下一个 */ }
  }
  return null
}

function commonPaths() {
  const bases = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA,
  ].filter(Boolean)
  const list = []
  for (const base of bases) {
    list.push(
      path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    )
  }
  return list
}

function fromPath(exe) {
  try {
    const out = execFileSync(COMSPEC, ['/c', `for %I in (${exe}) do @echo %~$PATH:I`], {
      encoding: 'utf8', windowsHide: true, timeout: 4000,
    })
    const p = out.trim().split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s))
    return p || null
  } catch { return null }
}

/** 探测一个可用的浏览器可执行文件；找不到返回 null（回退系统默认）。 */
export function findBrowser() {
  const candidates = []
  if (process.env.DSH_BROWSER) candidates.push(process.env.DSH_BROWSER)
  for (const exe of ['chrome.exe', 'msedge.exe']) {
    const r = registryBrowser(exe)
    if (r) candidates.push(r)
  }
  candidates.push(...commonPaths())
  for (const exe of ['chrome.exe', 'msedge.exe']) {
    const p = fromPath(exe)
    if (p) candidates.push(p)
  }
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c } catch { /* 试下一个 */ }
  }
  return null
}

function isolationArgs() {
  try { fs.mkdirSync(PROFILE_DIR, { recursive: true }) } catch { /* ignore */ }
  return [
    `--user-data-dir=${PROFILE_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,TranslateUI',
  ]
}

/** 用系统默认浏览器兜底（无法控制 profile，仅当找不到任何 Chrome/Edge 时使用）。 */
export function fallbackOpen(url) {
  try {
    spawn(COMSPEC, ['/c', 'start', '', url], { windowsHide: true, stdio: 'ignore' })
  } catch { /* ignore */ }
}

/**
 * 用隔离配置打开无地址栏 app 窗口。
 * @returns {string|null} 使用的浏览器路径；null 表示回退到系统默认。
 */
export function openApp(url, { width = 960, height = 800 } = {}) {
  const browser = findBrowser()
  const args = [
    ...isolationArgs(),
    `--app=${url}`,
    `--window-size=${width},${height}`,
  ]
  if (browser) {
    try {
      const child = spawn(browser, args, { detached: true, windowsHide: true, stdio: 'ignore' })
      child.on('error', () => fallbackOpen(url))
      child.unref()
      return browser
    } catch {
      fallbackOpen(url)
      return null
    }
  }
  fallbackOpen(url)
  return null
}
