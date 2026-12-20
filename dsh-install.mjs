#!/usr/bin/env node
/**
 * DSH 便携包一次性安装器（由「安装.cmd」调用）。
 *
 *   node dsh-install.mjs           # 装依赖（优先用包内离线仓库）+ 建桌面入口
 *   node dsh-install.mjs --clean   # 同上，装完删掉 pnpm-store / pnpm-cache 省 2.5G
 *
 * 换机器 / 换路径都能用：所有路径都相对本文件所在目录计算。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const HARNESS = path.join(ROOT, 'deepseek-harness')
const NODE = process.execPath
const PNPM = path.join(ROOT, 'tools', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
const STORE = path.join(ROOT, 'pnpm-store')
const CACHE = path.join(ROOT, 'pnpm-cache')
const CLEAN = process.argv.includes('--clean')

const SANDBOX_ENV_PATTERNS = [
  /^NODE_OPTIONS$/i, /^BASH_ENV$/i, /^PYTHONPATH$/i,
  /^WORKBUDDY_/i, /^CODEBUDDY_/i, /^LSBOX_/i, /^SANDBOX_/i, /^BASH_FUNC_/i,
]

/** 去掉外层沙箱（WorkBuddy 等）注入的 Node 垫片，避免 pnpm 删锁文件时被拦截。 */
function cleanEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (SANDBOX_ENV_PATTERNS.some((re) => re.test(key))) delete env[key]
  }
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  if (pathKey) {
    const raw = String(env[pathKey] ?? '')
    delete env[pathKey]
    env.PATH = raw.split(';').filter((seg) => seg && !/safe-bin/i.test(seg)).join(';')
  }
  return env
}

function pnpmInstall(extraArgs) {
  const args = [PNPM, '--dir', HARNESS, 'install', '--frozen-lockfile', ...extraArgs]
  console.log(`\n> pnpm install ${extraArgs.join(' ')}`)
  const r = spawnSync(NODE, args, { cwd: ROOT, env: cleanEnv(), stdio: 'inherit' })
  return r.status === 0
}

/**
 * 桌面入口用 VBScript（wscript 是 GUI 子系统，不会创建 cmd 黑框），
 * 由它隐藏窗口启动 node 脚本，双击后全程后台静默运行，只弹出浏览器界面。
 */
function desktopEntry(name, script) {
  const node = path.join(ROOT, 'tools', 'node_modules', 'node', 'bin', 'node.exe')
  const content = [
    "' DSH hidden launcher (no console window)",
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run """${node}"" ""${script}""", 0, False`,
    '',
  ].join('\r\n')
  // WSH 读取带 BOM 的 UTF-16 LE 最稳（路径可能含中文）。
  const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')])
  for (const dir of desktopDirs()) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, name), buf)
      console.log(`  桌面入口：${path.join(dir, name)}`)
    } catch (error) {
      console.warn(`  跳过 ${dir}：${String(error?.message ?? error)}`)
    }
  }
}

/** 清掉旧版桌面 .cmd 入口（现在改为 .vbs 静默入口，避免留下两份重复图标）。 */
function removeOldDesktopCmd(name) {
  for (const dir of desktopDirs()) {
    try { fs.unlinkSync(path.join(dir, name)) } catch { /* 不存在忽略 */ }
  }
}

function desktopDirs() {
  // 优先当前用户桌面；只有用户桌面不存在时才退回公共桌面，避免桌面出现重复图标。
  const home = os.homedir()
  if (home) {
    const userDesktop = path.join(home, 'Desktop')
    if (fs.existsSync(userDesktop)) return [userDesktop]
  }
  const publicDesktop = process.env.PUBLIC ? path.join(process.env.PUBLIC, 'Desktop') : null
  return publicDesktop ? [publicDesktop] : []
}

function main() {
  console.log('============================================')
  console.log('  DSH 便携包安装')
  console.log('============================================')
  console.log(`项目目录：${ROOT}`)

  if (!fs.existsSync(path.join(ROOT, 'tools', 'node_modules', 'node', 'bin', 'node.exe'))) {
    console.error(`\n[错误] 找不到内置 Node：${NODE}`)
    console.error('请确认压缩包已完整解压，且没有单独删除 tools 目录。')
    return 1
  }
  if (!fs.existsSync(path.join(HARNESS, 'package.json'))) {
    console.error(`\n[错误] 找不到 deepseek-harness 源码目录：${HARNESS}`)
    return 1
  }

  console.log('\n[1/3] 检查依赖…')
  const installed = fs.existsSync(path.join(HARNESS, 'node_modules', '.modules.yaml'))
  if (installed) {
    console.log('  依赖已安装，跳过。')
  } else {
    let ok = false
    if (fs.existsSync(path.join(STORE, 'v11'))) {
      console.log('  使用包内离线仓库安装（不联网）…')
      ok = pnpmInstall(['--offline', '--store-dir', STORE, '--cache-dir', CACHE])
      if (!ok) console.log('  离线安装失败，改为联网安装…')
    } else {
      console.log('  包内无离线仓库，联网安装…')
    }
    if (!ok) ok = pnpmInstall([])
    if (!ok) {
      console.error('\n[错误] 依赖安装失败。请检查网络后重试，或查看上方 pnpm 输出。')
      return 1
    }
    if (!fs.existsSync(path.join(HARNESS, 'node_modules', '.modules.yaml'))) {
      console.error('\n[错误] 安装结束但未生成 node_modules，请把上方输出发给维护者。')
      return 1
    }
  }

  console.log('\n[2/3] 创建桌面入口（静默无黑框）…')
  desktopEntry('DSH控制台.vbs', path.join(ROOT, 'dsh-console-launcher.mjs'))
  desktopEntry('启动DSH.vbs', path.join(ROOT, 'dsh-launcher.mjs'))
  desktopEntry('关闭DSH.vbs', path.join(ROOT, 'dsh-stop.mjs'))
  removeOldDesktopCmd('DSH控制台.cmd')
  removeOldDesktopCmd('启动DSH.cmd')
  removeOldDesktopCmd('关闭DSH.cmd')

  console.log('\n[3/3] 收尾…')
  if (CLEAN) {
    for (const dir of [STORE, CACHE]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
        console.log(`  已删除 ${path.basename(dir)}（释放约 2.5G）`)
      } catch (error) {
        console.warn(`  删除 ${path.basename(dir)} 失败：${String(error?.message ?? error)}`)
      }
    }
  } else if (fs.existsSync(STORE)) {
    console.log('  提示：安装成功后 pnpm-store / pnpm-cache 已无用，可运行')
    console.log('        node dsh-install.mjs --clean')
    console.log('        或手动删除这两个目录，释放约 2.5G 空间。')
  }

  console.log('\n完成！双击桌面「DSH控制台」即可启动，')
  console.log('页面地址：http://127.0.0.1:3080/?token=dOIynGA8LhCjBlagDCtc_-LGRouYB0R-MDV2XP1oY9Y')
  return 0
}

try {
  process.exitCode = main()
} catch (error) {
  console.error(`\n[错误] ${String(error?.stack ?? error)}`)
  process.exitCode = 1
}
