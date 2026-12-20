# DSH 启动说明

> **由 LimiXimi 定制打包。** 面向最终用户请直接看 **[便携包说明.md](便携包说明.md)**（解压 → `安装.cmd` → 桌面「DSH控制台」三步开箱）。
> 本文是开发/排障参考，命令示例中的旧工作区路径仅为历史记录，实际使用时以脚本所在目录为准（所有脚本都已改为相对自身路径，换机器/换路径无需修改）。

> 以下命令均在 **Git Bash** 中执行（Windows 开始菜单搜索 “Git Bash” 打开即可）。

---

## 一、启动前的一次性准备

1. **填写 API Key**：编辑 `dsh-home/.env`，按需填入：
   - `DEEPSEEK_API_KEY` —— 云端官方模型
   - `CUSTOM_API_KEY` —— 指定 API（服务地址改 `dsh-privacy-overlay.yml` 里的 `custom-api.baseURL`）
   - `LOCAL_MODEL_API_KEY` —— 本地大模型（Ollama / llama.cpp，地址改 `local-model.baseURL`）
2. **运行环境已内置**：`tools/` 下自带 Node v24 与 pnpm，无需另外安装。
3. **隐私策略已锁定**：启动时通过 `dsh-privacy-overlay.yml` 强制关闭遥测、联网抓取等外发能力，不要去掉 `--patch` 参数。官方账号登录已放开（见第四节），但会话内容随官方请求外带、埋点、聊天记录导入等仍全部关闭。

---

## 二、启动 DSH（核心一步）

### 方式 A：前台启动（最简单，适合临时用）

```bash
cd <DSH-Portable 所在目录>
bash start-dsh-private.sh
```

- 该窗口会一直占用（日志直接打印在窗口里），**不要关闭这个窗口**，关闭即停止服务。
- 看到端口 3080 开始监听即启动完成，一般需要十几秒。

### 方式 B：后台启动（推荐日常使用）

```bash
cd <DSH-Portable 所在目录>
nohup bash start-dsh-private.sh >> dsh-server.log 2>&1 &
```

然后确认是否启动成功：

```bash
netstat -ano | grep ':3080' | grep -i listening
```

输出中能看到 `127.0.0.1:3080 ... LISTENING <PID>` 即成功；启动失败时查看 `dsh-server.log` 末尾的报错。

### 方式 C：桌面整合控制台（最推荐，日常只需记这一个）

桌面双击 **`DSH控制台`**（`DSH控制台.vbs`，静默启动不弹黑框），会打开一个独立窗口（Chrome 应用模式，无地址栏），里面把启动和关闭都整合好了：

- **运行状态**：实时显示 DSH 宿主(3080)、兜底服务(3081)、重启监视器是否在跑及 PID；
- **一键启动 DSH**：自动拉起 3081、watcher、宿主并等待就绪；
- **关闭全部服务**：一次停掉宿主、兜底服务、监视器，不会自动重启；
- **重启服务**：先关后开，一步完成；
- **打开 DSH 窗口**：在默认 Chrome 里打开固定链接；
- **运行日志**：页内直接查看宿主 / 删除服务 / 监视器三类日志。

窗口内所有操作都有结果提示，状态每 5 秒自动刷新。关闭这个窗口不会停止 DSH 服务本身；要停服务请点窗口里的「关闭全部服务」，或双击桌面的 `关闭DSH`。

> 浏览器：不再硬编码任何机器路径。启动器/控制台会自动探测 Chrome 或 Edge（环境变量 `DSH_BROWSER` → 注册表 → 常见安装位置 → PATH → 系统默认），并以**隔离的临时配置**打开应用窗口，不读写你日常浏览器的设置、历史与 Cookie。隔离配置目录为 `dsh-home/.browser-profile`。

**旧入口仍保留**：桌面 `启动DSH`（仅启动并打开页面）、`关闭DSH`（仅关闭），同为静默入口；项目目录里的 `dsh-start.cmd` / `dsh-stop.cmd` / `dsh-console.cmd` 保留作命令行调试用。

> 说明：桌面入口是 `.vbs` 静默脚本（由 wscript 运行，没有控制台窗口，双击后只在后台起服务并弹出浏览器/控制台窗口，不会驻留黑框）。想要带图标的快捷方式：右键对应 `.vbs` → 发送到 → 桌面快捷方式，再改名即可。

---

## 三、打开页面

浏览器访问固定链接（token 已写死在启动脚本里，重启后地址不变）：

```
http://127.0.0.1:3080/?token=dOIynGA8LhCjBlagDCtc_-LGRouYB0R-MDV2XP1oY9Y
```

> 首次访问会种下登录 cookie；之后直接访问 `http://127.0.0.1:3080/` 也可以。

---

## 四、官方账号登录与隐私边界

**已启用**：DSH 官方账号登录（`deepseek-account`），可在「设置 → 账号」里正常登录/登出，查看账号资料与余额。

登录后会联网的动作只有这些，**都不包含对话内容**：

| 动作 | 目标 | 说明 |
|---|---|---|
| 浏览器授权登录 | `platform.deepseek.com` | 浏览器跳转授权，token 只保存在本机 `dsh-home/.credentials.yaml` |
| 读账号资料 / 余额 | `platform.deepseek.com` | 打开账号页时查询 |
| 使用官方 DeepSeek 模型 | `api.deepseek.com` | **仅当你在模型选择里选了官方 DeepSeek 路由**；默认模型仍是 `limiximi` |

**仍然关闭（不会外发）**：

- 遥测 / 埋点：`session-telemetry-otel`、`otel`、`product-analytics`、`desktop-product-telemetry`
- 随官方模型请求附带的本地会话日志 / 插件清单：`session-log-deepseek`、`plugin-package-inventory-deepseek`
- 联网搜索与网页抓取：`tool-web` 的 search/fetch 及 `web-search-deepseek`、`web-deepseek-api`、`web-fetch-http`
- 聊天记录导入（会向 `harness.deepseek.com` 请求导出平台历史）：`deepseek-chat-import`
- 账号通知轮询（会定时请求 `harness.deepseek.com` 并回传“已展示/点击/关闭”）：`ui-account-notifications`
- 插件市场 / 推荐 / 上游技能 / 电脑操作等外联入口

> 如需彻底关闭账号登录：在 `dsh-privacy-overlay.yml` 中给 `deepseek-account` 加回 `disabled: true`，然后重启 DSH。

---

## 五、3081 兜底删除服务（可选，通常不需要）

消息删除 / 编辑、整会话删除现在都已在 **DSH 宿主进程内热完成**，不再重启 3080，也不依赖 3081。

只有在以下情况才需要启动它：
- 页面还是旧版前端 bundle、走到了 3081 兜底路径；
- 需要外部脚本直接调用 `http://127.0.0.1:3081/prune` 或 `/delete-session`。

启动命令（会自动顺带拉起重启监视器）：

```bash
cd <DSH-Portable 所在目录>
bash start-prune-server.sh
```

验证：

```bash
curl -s http://127.0.0.1:3081/health
# 期望输出：{"ok":true,"busy":false}
```

> 注：`dsh-restart-watcher.sh` 是纯 bash 监视器，仅用于 3081 兜底路径下重启 3080 并同步 `dsh-3080.pid`。正常热删除链路不经过它。

---

## 六、停止与重启

### 停止

**最简单：双击桌面 `关闭DSH`**（同时停掉 3080 宿主、3081 兜底服务、重启 watcher，并清理残留请求文件；不会自动重启）。

命令行方式：

```bash
cd <DSH-Portable 所在目录>
bash dsh-hard-stop.sh stop
```

或手动按 PID 停止（推荐，干净）：

```bash
PID=$(netstat -ano | grep ':3080 ' | grep -i listening | awk '{print $NF}')
./tools/node_modules/node/bin/node.exe -e "process.kill(Number(process.argv[1]),'SIGTERM')" "$PID"
```

### 重启

```bash
bash dsh-hard-stop.sh          # 硬停 + 后台重启（默认模式）
```

或：先执行上面的停止命令，再按「方式 A / 方式 B」重新启动。

### 查看状态

```bash
bash dsh-hard-stop.sh status
```

---

## 七、常用命令速查

| 目的 | 命令 |
|---|---|
| 桌面整合控制台（最推荐） | 双击桌面 `DSH控制台`（一个窗口里启动/关闭/重启/状态/日志） |
| 仅启动并打开页面 | 双击桌面 `启动DSH` |
| 仅关闭全部服务 | 双击桌面 `关闭DSH` |
| 前台启动 | `bash start-dsh-private.sh` |
| 后台启动 | `nohup bash start-dsh-private.sh >> dsh-server.log 2>&1 &` |
| 查看 3080 是否在监听 | `netstat -ano \| grep ':3080 ' \| grep -i listening` |
| 查看 3081 是否健康 | `curl -s http://127.0.0.1:3081/health` |
| 启动 3081 兜底服务 | `bash start-prune-server.sh` |
| 停止服务 | `bash dsh-hard-stop.sh stop` |
| 硬停并重启 | `bash dsh-hard-stop.sh` |
| 查看状态 | `bash dsh-hard-stop.sh status` |
| 查看启动日志 | `tail -50 dsh-server.log` |
| 查看删除服务日志 | `tail -50 dsh-prune-server.log` |

---

## 八、常见问题

| 现象 | 原因与处理 |
|---|---|
| 启动报 `EADDRINUSE`（3080 被占用） | 已有一个 DSH 实例在运行。直接用浏览器打开固定链接即可；确实要重启就先执行停止命令。 |
| 启动后页面打不开 / 401 | 必须使用带 `?token=...` 的完整链接首次访问；token 固定为上文那串。若日志出现 `SAFE_DELETE_BULK_CONFIRM_REQUIRED` 或 `authentication-token ... did not activate`，说明外层沙箱的删除拦截垫片干扰了凭据锁文件——启动脚本已自动剥离该环境变量，直接从普通 Git Bash 窗口重启即可。 |
| 点了删除/编辑没反应或提示连不上服务 | 先强制刷新页面（Ctrl+F5）加载最新前端；热删除走宿主同源路由，正常不需要 3081。 |
| 启动窗口关掉后服务没了 | 前台模式会随窗口退出；日常请用「方式 B：后台启动」。 |
| 想看启动过程哪里报错 | `tail -80 dsh-server.log`；3081 的问题看 `dsh-prune-server.log`。 |
| 误删了会话想找回 | 整会话在 `dsh-home/session-trash/<时间戳>__<会话id>/payload/`；单条消息备份在 `dsh-home/prune-backups/`（保留最近 20 份）。 |
| 选默认工作区报 `directory picker failed: ... worker exited before reporting a result` | 已修复：tsx 源码模式下 `import.meta.url` 被改写，原生对话框 worker 误走 built 分支去找不存在的 `src/worker.cjs`。已把 `lib/worker.cjs` 补到 `src/worker.cjs`（自包含，仅动态依赖 koffi）。若升级/重装 DSH 后重现，重新复制一次即可：`cp deepseek-harness/packages/host/directory-picker-native/lib/worker.cjs deepseek-harness/packages/host/directory-picker-native/src/worker.cjs`，然后重启宿主。 |
| 宿主 3080 起不来、日志停在 `[ELIFECYCLE] Command failed with exit code 1` | 2026-12-19 修复：①`dsh-restart-watcher.sh` 的 PATH 清理不识别 Windows 分号格式，safe-bin 垫片留在 PATH 首位，循环里每次 fork 都失败刷屏（`dofork ... exit code 0x5`），把系统进程创建拖垮，连带宿主子进程全部以状态 5 失败。现已改为同时按 `;` 与 `:` 切分，并加“PATH 仍含 safe-bin 就拒绝运行”的安全阀 + 单实例锁。②watcher 从 Node 启动时 PATH 只有 Windows 目录，缺少 `/usr/bin`，`cat/date/awk/sort` 找不到（`-u系统找不到指定的文件。` 刷屏、`dsh-watcher.winpid` 为空）。现已在三个 `.sh` 顶部补 `/usr/bin:/bin:/mingw64/bin`。③若日志刷满，直接删掉 `dsh-restart-watcher.log` 即可（追加写入，删除不影响运行）。 |
| 启动后桌面上一直留着一个空的 `cmd.exe` 黑框（标题 `C:\Windows\system32\cmd.exe`） | 2026-12-20 修复：原来通过 `pnpm dsh` 启动宿主，pnpm 在 Windows 上会再起一个 `cmd /d /s /c node ...` 子进程；宿主是 detached（无控制台）启动的，这个 cmd 会向系统申请新的可见控制台窗口并随宿主一直驻留。现已改为直接用 Node 运行 CLI（`--import tsx/esm apps/cli/src/bin.ts ...`），不再经过 pnpm，黑框彻底消失；桌面入口也改为 `.vbs` 静默入口（wscript 无控制台窗口），双击后全程后台运行。 |
| 控制台按钮点“启动/关闭”报超时，但宿主其实已起 | 先看 `dsh-console.log`；`/api/diag` 可快速判断控制台是否还能创建子进程（`spawnStatus:0` 为正常）。某些带文件句柄隔离的受限终端环境里，子进程创建可能被拦成状态 5——这是运行环境限制，不是 DSH 问题。请直接从桌面双击 `DSH控制台`（普通桌面环境）启动即可。 |

---

## 九、关键文件说明

| 文件 / 目录 | 作用 |
|---|---|
| `start-dsh-private.sh` | **主启动脚本**：固定 token、隐私环境变量、加载隐私 overlay、启动 web profile |
| `dsh-start.cmd` / `dsh-launcher.mjs` | **一键启动器**：桌面 `启动DSH`（`启动DSH.vbs`）调用它；自动拉起 3081/watcher/宿主并打开浏览器 |
| `dsh-stop.cmd` / `dsh-stop.mjs` | **一键关闭器**：桌面 `关闭DSH`（`关闭DSH.vbs`）调用它；停掉 3080/3081/watcher 并清理请求文件 |
| `dsh-console.cmd` / `dsh-console-launcher.mjs` / `dsh-control.mjs` | **整合控制台**：桌面 `DSH控制台`（`DSH控制台.vbs`）调用它；控制服务(3082)提供网页 UI，Chrome app 模式开窗，页面按钮完成启动/关闭/重启/状态/日志 |
| `dsh-console.log` | 控制台服务(3082)自身日志 |
| `dsh-privacy-overlay.yml` | 隐私加固覆盖配置（遥测关闭、联网 provider 禁用等） |
| `dsh-home/.env` | API Key 存放处（仅本机使用，勿外传） |
| `dsh-home/profiles/web/cordis.patch.yml` | Web UI 可编辑的模型配置（自定义 API / 本地模型地址） |
| `dsh-home/sessions/` | 会话日志（`session.v4.jsonl.zstd`） |
| `dsh-home/storages/` | 工作区记录、会话列表等存储 |
| `dsh-home/session-trash/` | 整会话删除回收站 |
| `dsh-home/prune-backups/` | 单条消息删除/编辑前的自动备份 |
| `start-prune-server.sh` / `dsh-prune-server.mjs` | 3081 兜底删除服务 |
| `dsh-restart-watcher.sh` | 3081 兜底路径的重启监视器（同步 pidfile） |
| `dsh-hard-stop.sh` | 硬停 / 重启 / 状态查看脚本 |
| `dsh-server.log` / `dsh-prune-server.log` | 运行日志 |

---

## 十、最简流程（记住这三步就够）

```bash
# 1. 启动（后台）
cd <DSH-Portable 所在目录>
nohup bash start-dsh-private.sh >> dsh-server.log 2>&1 &

# 2. 确认端口在监听
netstat -ano | grep ':3080 ' | grep -i listening

# 3. 浏览器打开固定链接
# http://127.0.0.1:3080/?token=dOIynGA8LhCjBlagDCtc_-LGRouYB0R-MDV2XP1oY9Y
```
