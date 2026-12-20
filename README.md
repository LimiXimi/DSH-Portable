<div align="center">

<img src="assets/icon.ico" width="120" alt="DSH-Portable Logo" />

# DSH-Portable

**一个开箱即用、隐私优先、可删会话可删项目的 DeepSeek Harness 本地便携版**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg?style=for-the-badge)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-blue.svg?style=for-the-badge)](https://www.microsoft.com/windows)
[![Node](https://img.shields.io/badge/Node-v24%20built--in-339933.svg?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Author](https://img.shields.io/badge/Author-LimiXimi-orange.svg?style=for-the-badge)](mailto:)
[![QQ群](https://img.shields.io/badge/QQ%E7%BE%A4-1138677085-blue.svg?style=for-the-badge&logo=tencentqq&logoColor=white)](#-contact--联系方式)
[![打赏](https://img.shields.io/badge/%E8%AF%B7%E4%BD%9C%E8%80%85%E5%96%9D%E5%92%96%E5%95%A1-%E2%99%A5-ff69b4.svg?style=for-the-badge)](#-support--支持作者)

**[快速开始](#-快速开始) · [功能亮点](#-功能亮点) · [与原版对比](#-与官方-原版-dsh-的对比) · [模型接入](#-模型接入) · [隐私说明](#-隐私说明) · [打赏](#-support--支持作者)**

</div>

---

## 📌 这是什么

`DSH-Portable` 是基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 官方开源源码深度定制的**本地便携版**，由 **LimiXimi** 打包维护。

官方原版有两个长期被人诟病的痛点：

- ❌ **没有「单条会话 / 单轮对话」删除能力** —— 聊错了、敏感内容想删，删不掉；
- ❌ **没有「项目 / 工作区」删除能力** —— 建错的项目、不用的工作区，清不干净。

本版本针对这两点做了**功能级优化**，同时在「**最大程度精简框架、保护隐私、开箱即用**」的前提下，保留了原版的核心能力，并且**同时兼容云端 / 本地 / 官方三种模型接入方式**。

> 简而言之：**原生体验 + 能删会话 + 能删项目 + 更干净 + 更私密 + 解压即用。**

---

## ✨ 功能亮点

* **真正的删除自由。** 在原版基础上补齐了**单条消息删除 / 编辑**、**整会话删除（带回收站）**、**项目 / 工作区删除**能力。消息删除走宿主进程内热完成，不重启、不卡顿；误删还能从 `session-trash` / `prune-backups` 找回。
* **隐私优先，出口全封。** 遥测、埋点、联网搜索与网页抓取、聊天记录导入、账号通知轮询、会话日志外带等所有对外数据通道，在启动层就强制关闭并锁定，Web 界面无法改动。
* **三路模型，随你接。** 官方 DeepSeek、任意 OpenAI 兼容的云端 / 第三方 API、**本地或局域网的 llama.cpp / Ollama**，三种接入方式开箱即配。默认走本地端点，**不填云端密钥就绝不外发一个字**。
* **开箱即用，零依赖安装。** 内置 Node 24 + pnpm 11 + PortableGit 与完整依赖，目标机器无需单独装任何运行环境；一次 `安装.cmd` 完成桌面入口创建。
* **独立控制台，全程可视。** 一个无地址栏的独立窗口集中显示宿主 / 兜底服务 / 监视器状态，一键启动、关闭、重启、看日志，右上角带作者标识 **LimiXimi**。
* **不碰你的浏览器。** 所有窗口都用隔离临时 profile 以应用模式打开，不读写日常浏览器的历史 / Cookie / 书签，不改默认浏览器、不装插件、关窗即走。
* **零隐私残留交付。** 发布包内不含任何 API Key、账号凭据、历史会话或浏览器数据。你用的东西，只留在你自己的机器上。

---

## 🆚 与官方「原版 DSH」的对比

| 特性 | 官方原版 DSH | 本便携版 (LimiXimi) |
|---|:---:|:---:|
| 单条消息 / 单轮对话删除 | ❌ | ✅ 热删除 + 自动备份 |
| 整会话删除 | 部分 | ✅ 带回收站，可恢复 |
| 项目 / 工作区删除 | ❌ | ✅ |
| 遥测 / 埋点 / 会话日志外带 | 默认开启 | ✅ 启动层强制关闭并锁定 |
| 联网搜索 / 网页抓取 | 默认开启 | ✅ 默认封死 |
| 独立图形控制台 | ❌ | ✅ 带作者标识，一键管控 |
| 内置运行环境（Node/pnpm/Git） | ❌ 需自装 | ✅ 解压即用 |
| 浏览器隔离（不污染日常配置） | ❌ | ✅ 独立临时 profile |
| 官方 / 云端 / 本地 / 局域网模型 | 部分 | ✅ 三路全支持 |
| 交付包隐私残留 | —— | ✅ 零残留 |

---

## ⬇️ 下载

前往 [Releases 页面](https://github.com/LimiXimi/DSH-Portable/releases/latest) 下载，二选一：

| 版本 | 文件 | 说明 |
|---|---|---|
| **安装版（推荐）** | `DSH-Portable-v1.0-Setup.exe` | 双击安装向导，选目录、自动建桌面入口与卸载器，适合大多数用户 |
| **便携版** | `DSH-Portable-v1.0-slim.tar.gz` | 解压即用，不写注册表，适合绿色部署 / 换机器拷贝 |

> 两个版本功能完全一致，仅分发形态不同。安装版内嵌的就是便携版，安装过程由 Windows 自带 `tar` 解压，无需联网。

---

## 🚀 快速开始

> 面向最终用户，三步开箱。面向开发 / 排障请见包内 `DSH-启动说明.md`。

### 方式 A：安装版（`.exe`）

1. 双击 `DSH-Portable-v1.0-Setup.exe`，按向导选择安装目录（默认 `C:\Program Files\DSH-Portable`）。
2. 安装完成后桌面会出现 `DSH控制台`、`启动DSH`、`关闭DSH` 三个入口。
3. 双击桌面 **`DSH控制台`**，点「一键启动 DSH」，再点「打开 DSH 窗口」即可开始使用。

### 方式 B：便携版（`.tar.gz`）

1. 把压缩包解压到**不含中文和空格的路径**（例如 `D:\DSH-Portable`），不要放在 `C:\Program Files` 下以免权限问题。
2. 双击包内 **`安装.cmd`**（或 `install.cmd`），等待跑完。包内已内置完整运行环境与依赖，安装器会直接创建桌面三个静默入口：`DSH控制台`、`启动DSH`、`关闭DSH`（仅当依赖意外缺失时才会联网补齐）。
3. 双击桌面 **`DSH控制台`**，点「一键启动 DSH」，再点「打开 DSH 窗口」即可开始使用。

> 不想用控制台也可以：双击包内 `dsh-start.cmd` 启动、`dsh-stop.cmd` 关闭（会短暂显示控制台窗口，执行完自动关闭）。

### 系统要求

| 平台 | 最低版本 | 架构 |
|---|:---:|:---:|
| <img src="https://api.iconify.design/mdi/microsoft-windows.svg?color=%238B949E" width="16" height="16"> **Windows** | `10 / 11` | `x64` |

> 包内自带 Node 24.22.3 与 pnpm 11.28.5，仅适用于 64 位 Windows。

---

## 🧩 模型接入

不配任何模型也能正常启动控制台、浏览界面；只有实际对话时才需要模型。对话内容**只发往你在界面里选中的那个端点**。

| 接入方式 | 说明 | 配置位置 |
|---|---|---|
| **官方 DeepSeek** | 使用官方账号与官方模型，密钥仅存本机 | `dsh-home/.env` 的 `DEEPSEEK_API_KEY` |
| **自定义 / 云端 API** | 任意 OpenAI 兼容端点（第三方中转、云厂商等） | `cordis.patch.yml` 的 `custom-api` + `CUSTOM_API_KEY` |
| **本地 / 局域网模型** | 本机或**局域网其他机器**上的 llama.cpp / Ollama | `cordis.patch.yml` 的 `local-model` + `LOCAL_MODEL_API_KEY` |

> **默认模型是本地端点**：不填任何云端密钥时，不会产生任何外发请求。想接局域网 llama.cpp，只需把 `local-model.baseURL` 改成 `http://<局域网IP>:8080/v1`。

---

## 🗑️ 会话与项目删除

这是本版本相对原版最核心的增强：

* **单条消息 / 单轮对话删除**：`dsh-prune-core.mjs` 在宿主进程内直接物理重写会话日志，删除指定问答轮次，删除前自动备份到 `dsh-home/prune-backups/`（保留最近 20 份）。
* **整会话删除**：删除后进入 `dsh-home/session-trash/` 回收站，误删可恢复。
* **项目 / 工作区删除**：工作区记录与项目列表一并清理，不留残留。
* **3081 兜底服务**：旧版前端或外部脚本场景可提供 `/prune`、`/delete-session` 兜底接口；正常热删除链路不依赖它。

> 误删找回：整会话在 `dsh-home/session-trash/<时间戳>__<会话id>/payload/`；单条消息备份在 `dsh-home/prune-backups/`。

---

## 🔐 隐私说明

本版本把"尽量不外发"作为默认且锁定的策略：

**✅ 已关闭（不会外发对话内容）**
- 遥测 / 埋点：`session-telemetry-otel`、`otel`、`product-analytics`、`desktop-product-telemetry`
- 随官方请求附带的本地会话日志 / 插件清单：`session-log-deepseek`、`plugin-package-inventory-deepseek`
- 联网搜索与网页抓取：`tool-web` 的 search/fetch、`web-search-deepseek`、`web-deepseek-api`、`web-fetch-http`
- 聊天记录导入（会向官方请求导出平台历史）：`deepseek-chat-import`
- 账号通知轮询、插件市场 / 推荐 / 上游技能 / 电脑操作等外联入口

**🔓 保留（你主动选择才会联网）**
- 官方账号登录：仅用于浏览器授权、读取账号资料 / 余额；**不包含对话内容**
- 模型请求：只发往你在「设置 → 模型」里选中的端点，由你决定是官方、云端还是本地

**本地数据**：运行数据（会话、凭据、隔离浏览器配置）只写在 `dsh-home/` 下，且只在本机。想彻底清空，删除 `dsh-home/` 下的 `sessions/`、`storages/`、`session-trash/`、`prune-backups/`、`.credentials.yaml`、`.browser-profile/` 即可。

> 隐私开关锁定在 `dsh-privacy-overlay.yml`，Web 界面无法改动 —— 锁定是预期行为。

---

## 📁 目录结构

| 路径 | 说明 |
|---|---|
| `安装.cmd` / `install.cmd` / `dsh-install.mjs` | 一次性安装器（装依赖 + 建桌面入口） |
| `dsh-console.cmd` + `dsh-console-launcher.mjs` + `dsh-control.mjs` + `dsh-browser.mjs` | 整合控制台（3082）：启动 / 关闭 / 重启 / 状态 / 日志 |
| `dsh-start.cmd` / `dsh-stop.cmd` | 命令行版一键启动 / 关闭 |
| `dsh-prune-core.mjs` / `dsh-prune-server.mjs` | 单条消息删除核心 / 3081 兜底删除服务 |
| `start-dsh-private.sh` / `start-prune-server.sh` / `dsh-restart-watcher.sh` | 后台启动、兜底服务、重启监视器脚本 |
| `dsh-privacy-overlay.yml` | 隐私加固覆盖配置（出口关闭，锁定） |
| `dsh-home/.env.example` | 密钥填写模板 |
| `dsh-home/profiles/web/cordis.patch.yml` | 三路模型端点配置 |
| `assets/` | 图标与打赏二维码 |

---

## ❓ 常见问题

| 现象 | 处理 |
|---|---|
| 3080 / 3081 / 3082 被占用 | 双击桌面「关闭DSH」，或在控制台点「关闭全部服务」 |
| 首次启动弹 Windows 防火墙提示 | 选择允许（服务只监听 `127.0.0.1`，不对局域网开放） |
| 点了删除没反应 | 强制刷新页面（Ctrl+F5）加载最新前端；热删除走宿主同源路由 |
| 启动慢或失败 | 先看 `dsh-server.log`、`dsh-console.log` |
| 想换浏览器 | 自动探测 Chrome / Edge，可用环境变量 `DSH_BROWSER` 指定；不依赖任何机器路径 |

---

## 🗺️ Roadmap

- [x] 单条消息 / 单轮对话删除（带自动备份）
- [x] 整会话删除（带回收站恢复）
- [x] 项目 / 工作区删除
- [x] 隐私出口全封 + 启动层锁定
- [x] 三路模型接入（官方 / 云端 / 本地局域网）
- [x] 独立图形控制台 + 作者标识
- [ ] 更友好的图形化删除管理界面
- [ ] macOS / Linux 便携版（视需求）

---

## 💖 Support / 支持作者

<div align="center">

如果这个便携版帮你省了心、护住了隐私，**一杯咖啡的心意**就是作者继续打磨下去的最大动力。

这个控制台完全免费、无广告、不联网、不收集你的任何数据。

| <img src="assets/wechat-qr.jpg" width="220" alt="微信打赏" /><br/>**微信打赏** | <img src="assets/alipay-qr.jpg" width="220" alt="支付宝打赏" /><br/>**支付宝打赏** |
|:---:|:---:|

*扫码金额随意 · 感谢每一份支持 ☕*

</div>

---

## 🤝 Contributing

欢迎 Fork、提 Issue、发 PR。任何改进都**非常感谢**，别忘了给项目点个 Star ⭐

1. Fork the Project
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

---

## 📜 开源协议

本项目沿用 **DeepSeek Harness 官方开源协议 [MIT License](LICENSE)**（Copyright © 2026 DeepSeek）。你可以自由使用、修改、分发，但请保留原始版权声明。

---

## 📮 Contact / 联系方式

> [!IMPORTANT]
> 欢迎加入 **AI同合交流群：1138677085**，一起交流经验、分享玩法、互助答疑。一个人摸索容易走弯路，一群人交流才能进步更快 —— 欢迎你的加入！

- 作者：**LimiXimi**
- 群号：`1138677085`（点击控制台里的作者标签即可查看并复制）

---

## 🙏 致谢 / Acknowledgments

本项目能诞生，完全站在巨人的肩膀上：

- 特别鸣谢 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** 官方团队开源了如此优秀的 Agent Harness 源码 —— 没有你们的开放，就没有这个便携版。**感谢！**
- 感谢所有为开源社区贡献力量的开发者。

### References

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — 本项目的上游官方源码
- [llama.cpp](https://github.com/ggml-org/llama.cpp) — 本地 / 局域网推理服务
- [Ollama](https://github.com/ollama/ollama) — 本地模型运行框架

---

<div align="center">

**Star History**

<a href="https://www.star-history.com/#LimiXimi/DSH-Portable&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=LimiXimi/DSH-Portable&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=LimiXimi/DSH-Portable&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=LimiXimi/DSH-Portable&type=Date" />
 </picture>
</a>

<br/>

Made with ❤️ by **LimiXimi**

</div>
