#!/usr/bin/env bash
# One-shot launcher: starts the DSH Host in the background and exits immediately.
# Called via spawnSync by the prune daemon (async spawn is unreliable here).
# 脚本所在目录即项目根（换机器/换路径都不用改）。
# 补齐 MSYS 自带命令（dirname/cat/date/awk/grep/sleep/sort 等）：从 Node 启动时
# 继承的 PATH 可能只有 Windows 目录，缺 /usr/bin 会让脚本第一行就失败。
export PATH="/usr/bin:/bin:/mingw64/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd -W)"
LOG="$ROOT/dsh-server.log"
nohup bash "$ROOT/start-dsh-private.sh" >> "$LOG" 2>&1 &
echo "launched"
exit 0
