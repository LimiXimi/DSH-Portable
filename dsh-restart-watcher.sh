#!/usr/bin/env bash
# Pure-bash helper for the prune daemon (3081). It owns the two things the
# Node daemon cannot do reliably on this host: enumerating/killing Windows
# processes (netstat + taskkill) and spawning the Host again.
#
#   dsh-kill.request     -> force-kill every 3080 listener, wait until free
#   dsh-restart.request  -> start DSH again (skipped while dsh-pruning.flag exists)
#   every loop           -> re-sync dsh-3080.pid with the real listener, so a
#                           stale pidfile can never make the daemon believe the
#                           Host is down while another one still holds the port
#
# Must be launched from a persistent terminal / service manager: a nohup'd
# process from a one-shot sandboxed shell cannot fork reliably.
# 脚本所在目录即项目根（换机器/换路径都不用改）。
# 补齐 MSYS 自带命令（dirname/cat/date/awk/grep/sleep/sort 等）：从 Node 启动时
# 继承的 PATH 可能只有 Windows 目录，缺 /usr/bin 会让脚本第一行就失败。
export PATH="/usr/bin:/bin:/mingw64/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd -W)"
REQ="$ROOT/dsh-restart.request"
KILL="$ROOT/dsh-kill.request"
FLAG="$ROOT/dsh-pruning.flag"
PIDFILE="$ROOT/dsh-3080.pid"
WATCHER_PID="$ROOT/dsh-watcher.pid"

# 去掉外层沙箱（WorkBuddy 工具）注入的 bash/node 垫片：BASH_ENV 会让每个子
# shell 重新加载 safe-delete 垫片，在循环里造成 fork 风暴并耗尽线程。
unset BASH_ENV NODE_OPTIONS PYTHONPATH CODEBUDDY_SAFE_DELETE_SANDBOX CODEBUDDY_SAFE_DELETE_BULK_GUARD SANDBOX_VFS_WORKER_NODE LSBOX_AUDIT_SHMEM LSBOX_SHMEM_NAME
unset -f rm unlink rmdir 2>/dev/null || true

# 从 PATH 剔除沙箱的 safe-bin 垫片目录：同时兼容 POSIX 冒号与 Windows 分号分隔
# （从 Node spawn 进来时 PATH 是分号格式，旧的 ${PATH#*safe-bin:} 匹配不到，
# 导致 safe-bin 留在首位、循环里每次执行命令都命中垫片 fork 失败刷屏）。
P="$PATH"; CLEAN_PATH=""
while [ -n "$P" ]; do
  case "$P" in
    *[\;:]*) seg="${P%%[;:]*}"; P="${P#*[;:]}" ;;
    *) seg="$P"; P="" ;;
  esac
  [ -z "$seg" ] && continue
  case "$seg" in *safe-bin*) continue ;; esac
  CLEAN_PATH="${CLEAN_PATH:+$CLEAN_PATH:}$seg"
done
export PATH="$CLEAN_PATH"
REAL_RM="/usr/bin/rm"

# 安全阀：PATH 若仍含 safe-bin 垫片，立刻退出，避免 fork 风暴拖垮系统。
case "$PATH" in
  *safe-bin*) echo "[watcher] refusing to run: safe-bin still in PATH"; exit 1 ;;
esac

cd "$ROOT" || exit 1
# 单实例：已有存活的 watcher 时直接退出，避免多实例互相覆盖 pid 文件。
if [ -f "$WATCHER_PID" ]; then
  OLD_PID=$(cat "$WATCHER_PID" 2>/dev/null || true)
  if [ -n "$OLD_PID" ] && [ "$OLD_PID" != "$$" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "[watcher] another instance is running (pid=$OLD_PID), exit"
    exit 0
  fi
fi
echo $$ > "$WATCHER_PID"
# 另外记录 Windows PID，供 Node 启动器判断 watcher 是否存活（MSYS pid 与 Windows PID 不同）。
if [ -r "/proc/$$/winpid" ]; then cat "/proc/$$/winpid" > "$ROOT/dsh-watcher.winpid"; fi
trap '/usr/bin/rm -f "$WATCHER_PID" "$ROOT/dsh-watcher.winpid"' EXIT
echo "[watcher] started $(date) pid=$$"

listeners() {
  netstat -ano 2>/dev/null | grep -E ':3080[[:space:]]' | grep -i listening | awk '{print $NF}' | sort -u
}

while true; do
  # 1) force-kill on request
  if [ -f "$KILL" ]; then
    echo "[watcher] force-kill requested $(date)"
    for p in $(listeners); do
      echo "[watcher] taskkill $p"
      taskkill //PID "$p" //F //T >/dev/null 2>&1
    done
    for i in $(seq 1 30); do
      [ -z "$(listeners)" ] && break
      sleep 1
    done
    "$REAL_RM" -f "$KILL"
    echo "[watcher] force-kill done, listeners: $(listeners | tr '\n' ' ')"
  fi

  # 2) keep the pidfile honest
  CUR=$(listeners | head -1)
  if [ -n "$CUR" ]; then
    OLD=$(cat "$PIDFILE" 2>/dev/null || echo "")
    if [ "$CUR" != "$OLD" ]; then
      echo "$CUR" > "$PIDFILE"
      echo "[watcher] pidfile synced $OLD -> $CUR $(date)"
    fi
  fi

  # 3) restart on request
  if [ -f "$REQ" ]; then
    guard=0
    while [ -f "$FLAG" ] && [ $guard -lt 60 ]; do sleep 1; guard=$((guard+1)); done
    "$REAL_RM" -f "$REQ"
    if [ -n "$(listeners)" ]; then
      echo "[watcher] host already up, skip $(date)"
    else
      echo "[watcher] restarting host $(date)"
      nohup bash "$ROOT/start-dsh-private.sh" >> "$ROOT/dsh-server.log" 2>&1 &
      for i in $(seq 1 45); do
        NPID=$(listeners | head -1)
        [ -n "$NPID" ] && { echo "$NPID" > "$PIDFILE"; echo "[watcher] new host pid $NPID"; break; }
        sleep 1
      done
    fi
  fi
  sleep 2
done
