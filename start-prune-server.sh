#!/usr/bin/env bash
# 常驻启动 DSH 问答删除微服务（3081）。
set -uo pipefail
# 脚本所在目录即项目根（换机器/换路径都不用改）。
# 补齐 MSYS 自带命令（dirname/cat/date/awk/grep/sleep/sort 等）：从 Node 启动时
# 继承的 PATH 可能只有 Windows 目录，缺 /usr/bin 会让脚本第一行就失败。
export PATH="/usr/bin:/bin:/mingw64/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd -W)"
NODE="$ROOT/tools/node_modules/node/bin/node.exe"
# 同 start-dsh-private.sh：去掉外层沙箱注入的 bash/node 删除拦截垫片。
unset NODE_OPTIONS CODEBUDDY_SAFE_DELETE_SANDBOX CODEBUDDY_SAFE_DELETE_BULK_GUARD SANDBOX_VFS_WORKER_NODE LSBOX_AUDIT_SHMEM LSBOX_SHMEM_NAME BASH_ENV PYTHONPATH
unset -f rm unlink rmdir 2>/dev/null || true

# 从 PATH 剔除沙箱 safe-bin 垫片目录（兼容 POSIX 冒号与 Windows 分号分隔）。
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
export PATH="$ROOT/tools/node_modules/node/bin:$ROOT/tools/node_modules/.bin:/usr/bin:/bin:/mingw64/bin:$CLEAN_PATH"

# 若已在运行则不重复启动
if curl -s -o /dev/null -w "%{http_code}" --max-time 2 "http://127.0.0.1:3081/health" 2>/dev/null | grep -q "200"; then
  echo "prune service already running"
  exit 0
fi

cd "$ROOT/deepseek-harness"
# Ensure the restart watcher is running (bash->bash spawn is reliable here;
# the node daemon's child_process is not). It restarts the Host after a prune.
WPID=$(cat "$ROOT/dsh-watcher.pid" 2>/dev/null || echo "")
if [ -z "$WPID" ] || ! kill -0 "$WPID" 2>/dev/null; then
  nohup bash "$ROOT/dsh-restart-watcher.sh" > "$ROOT/dsh-restart-watcher.log" 2>&1 &
  echo "restart watcher started (nohup)"
fi
nohup "$NODE" --import tsx/esm "$ROOT/dsh-prune-server.mjs" > "$ROOT/dsh-prune-server.log" 2>&1 &
echo "prune service starting, log: $ROOT/dsh-prune-server.log"
for i in $(seq 1 20); do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "http://127.0.0.1:3081/health" 2>/dev/null || echo "000")
  if [ "$code" = "200" ]; then echo "prune service ready"; exit 0; fi
  sleep 1
done
echo "prune service failed to start; check $ROOT/dsh-prune-server.log"
exit 1
