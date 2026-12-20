#!/usr/bin/env bash
# 一键硬停 / 重启 DeepSeek Harness 服务。
# 用途：当 Web UI 的"停止"按钮不及时生效、agent 卡在长任务时，
#       强制杀掉整个服务进程树并（可选）重启。固定 token，重启后地址不变。
#
# 用法：
#   bash dsh-hard-stop.sh          # 硬停 + 后台重启（默认）
#   bash dsh-hard-stop.sh stop     # 只硬停，不重启
#   bash dsh-hard-stop.sh status   # 查看当前服务进程与端口状态

set -uo pipefail

# 脚本所在目录即项目根（换机器/换路径都不用改）。
# 补齐 MSYS 自带命令（dirname/cat/date/awk/grep/sleep/sort 等）：从 Node 启动时
# 继承的 PATH 可能只有 Windows 目录，缺 /usr/bin 会让脚本第一行就失败。
export PATH="/usr/bin:/bin:/mingw64/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd -W)"
PORT=3080
TOKEN="dOIynGA8LhCjBlagDCtc_-LGRouYB0R-MDV2XP1oY9Y"
URL="http://127.0.0.1:${PORT}/?token=${TOKEN}"
LOG="$ROOT/dsh-server.log"
MODE="${1:-restart}"

find_listener_pid() {
  # 取监听本服务端口的进程 PID（Windows netstat）。
  netstat -ano 2>/dev/null \
    | grep -E ":${PORT}[[:space:]]" \
    | grep -i listen \
    | awk '{print $NF}' \
    | head -1
}

status() {
  local pid
  pid=$(find_listener_pid)
  if [ -n "$pid" ]; then
    echo "服务运行中：端口 ${PORT} 由 PID ${pid} 监听"
    echo "访问地址：${URL}"
  else
    echo "服务未运行：端口 ${PORT} 无监听进程"
  fi
}

hard_stop() {
  local pid
  pid=$(find_listener_pid)
  if [ -z "$pid" ]; then
    echo "端口 ${PORT} 无监听进程，可能已停止；仍尝试清理残留进程…"
  else
    echo "硬停：杀掉 PID ${pid} 及其整棵进程树…"
    # Git Bash 下 taskkill 的 / 需写成 // 防止路径转换；/T 杀子进程树，/F 强制。
    taskkill //PID "$pid" //T //F 2>/dev/null \
      || taskkill /PID "$pid" /T /F 2>/dev/null \
      || { echo "taskkill 失败，请手动结束 PID ${pid}"; return 1; }
  fi
  # 兜底：清理任何仍存活、命令行里带本仓库路径的 node 进程。
  # 用 wmic 按命令行匹配（不误伤其它 node）。
  wmic process where "name='node.exe' and CommandLine like '%deepseek-harness%'" \
    call terminate >/dev/null 2>&1 || true
  sleep 1
  if [ -n "$(find_listener_pid)" ]; then
    echo "警告：端口 ${PORT} 仍被占用，请再运行一次或手动检查。"
    return 1
  fi
  echo "已停止。所有 agent 任务/工具进程一并终止。"
}

start_bg() {
  echo "后台重启服务…"
  cd "$ROOT"
  nohup bash "$ROOT/start-dsh-private.sh" > "$LOG" 2>&1 &
  echo "启动中，日志：${LOG}"
  # 等待端口就绪
  local i code
  for i in $(seq 1 30); do
    code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:${PORT}/" 2>/dev/null || echo "000")
    if [ "$code" != "000" ]; then
      echo "服务就绪（http=${code}）。"
      echo "访问地址：${URL}"
      return 0
    fi
    sleep 1
  done
  echo "等待超时，请查看日志：${LOG}"
  return 1
}

case "$MODE" in
  stop)    hard_stop ;;
  status)  status ;;
  restart) hard_stop && start_bg ;;
  *)       echo "用法: bash $0 [stop|status|restart]（默认 restart）"; exit 1 ;;
esac
