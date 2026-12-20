#!/usr/bin/env node
/**
 * Host controller helper. Runs as a FRESH node process spawned by the prune
 * daemon, because the long-running daemon's inherited environment breaks
 * Windows system commands (netstat/taskkill/wmic all fail with status 5).
 * A fresh node process (this one) calls them reliably — verified.
 *
 * Usage: node dsh-hostctl.cjs stop   -> kill the DSH Host process tree, exit 0 only when port 3080 is free
 *        node dsh-hostctl.cjs hostpid -> print the real Host node PID(s)
 */
const { spawnSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const NS = 'C:\\Windows\\System32\\netstat.exe';
const TK = 'C:\\Windows\\System32\\taskkill.exe';
const WMIC = 'C:\\Windows\\System32\\wbem\\WMIC.exe';

function sleepSync(ms) { const e = Date.now() + ms; while (Date.now() < e) {} }

function hostPids() {
  const pids = new Set();
  // authoritative: real Host cmdline `apps/cli/src/bin.ts --profile web`
  const r = spawnSync(WMIC, ['process', 'where', "name='node.exe'", 'get', 'ProcessId,CommandLine'],
    { encoding: 'utf8', timeout: 25000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  for (const line of String(r.stdout || '').split('\n')) {
    if (/apps[\\/]cli[\\/]src[\\/]bin\.ts/.test(line) && /--profile\s+web/.test(line)) {
      const m = line.trim().match(/(\d+)\s*$/); if (m) pids.add(m[1]);
    }
  }
  // fallback: listener on 3080
  const n = spawnSync(NS, ['-ano'], { encoding: 'utf8', timeout: 20000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  for (const line of String(n.stdout || '').split('\n')) {
    if (/:3080\s/.test(line) && /LISTENING/i.test(line)) {
      const m = line.trim().split(/\s+/); const pid = m[m.length - 1];
      if (/^\d+$/.test(pid)) pids.add(pid);
    }
  }
  return [...pids];
}

function portFree() {
  const probe = "const n=require('net');const s=n.connect({host:'127.0.0.1',port:3080,timeout:1200});s.on('connect',()=>process.exit(1));s.on('error',()=>process.exit(0));s.on('timeout',()=>process.exit(0));";
  const r = spawnSync(process.execPath, ['-e', probe], { encoding: 'utf8', timeout: 3500, windowsHide: true });
  return r.status === 0; // exit 0 = ECONNREFUSED = free
}

const cmd = process.argv[2];
if (cmd === 'start') {
  // Spawn the Host in a fresh node process (this one) — reliable where the
  // long-running daemon's spawn is not. Detached so it survives our exit.
  const log = path.join(HERE, 'dsh-server.log');
  const out = fs.openSync(log, 'a');
  // 通用查找 Git Bash：优先包内自带的 PortableGit，其次常见系统安装位置。
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const bashCandidates = [
    path.join(HERE, 'tools', 'git', 'usr', 'bin', 'bash.exe'),
    path.join(pf, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(pf86, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(pf, 'Git', 'bin', 'bash.exe'),
  ];
  const bash = bashCandidates.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  if (!bash) { fs.appendFileSync(log, '[hostctl] 未找到 Git Bash，无法启动\n'); process.stderr.write('Git Bash not found\n'); process.exit(2); }
  // Force the same colon-style PATH the manual `bash start-dsh-private.sh`
  // uses; the daemon may hand us a polluted/semicolon PATH that breaks bash's
  // node/pnpm lookup (immediate exit 1).
  const nodeBin = path.join(HERE, 'tools/node_modules/node/bin').replace(/\\/g, '/');
  const binDir = path.join(HERE, 'tools/node_modules/.bin').replace(/\\/g, '/');
  const childEnv = { ...process.env, PATH: `${nodeBin}:${binDir}:${process.env.PATH || ''}` };
  fs.appendFileSync(path.join(HERE, 'dsh-hostctl-debug.log'), `[start] PATH=${childEnv.PATH.slice(0, 300)}\n`);
  const child = spawn(bash, [path.join(HERE, 'start-dsh-private.sh')], {
    cwd: HERE, detached: true, stdio: ['ignore', out, out], env: childEnv,
  });
  child.unref();
  process.stdout.write(String(child.pid));
  process.exit(0);
}
if (cmd === 'ready') {
  // exit 0 = port 3080 is listening (service up); 1 = down — matches daemon portReady()
  process.exit(portFree() ? 1 : 0);
}
if (cmd === 'hostpid') {
  process.stdout.write(hostPids().join('\n'));
  process.exit(0);
}
if (cmd === 'stop') {
  const pids = hostPids();
  console.error('[hostctl] host pids:', pids.join(',') || '(none)');
  for (const pid of pids) {
    // Prefer Node-native process.kill: no Windows command env issues. SIGTERM
    // terminates the Host; its child processes exit with the parent.
    try { process.kill(Number(pid), 'SIGTERM'); console.error('[hostctl] process.kill', pid, 'ok'); }
    catch (e) { console.error('[hostctl] process.kill', pid, 'warn', e.code || e.message); }
  }
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    if (portFree()) { console.error('[hostctl] port 3080 free'); process.exit(0); }
    sleepSync(250);
  }
  console.error('[hostctl] port 3080 STILL LISTENING');
  process.exit(2);
}
console.error('usage: dsh-hostctl.cjs stop|hostpid');
process.exit(1);
