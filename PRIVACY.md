# 隐私政策 / Privacy Policy — 常在线（StayOn）

**生效日期 / Effective Date:** 2026-12-21  
**适用产品 / Product:** 常在线（StayOn）浏览器扩展（Microsoft Edge / Google Chrome）  
**项目主页 / Repository:** https://github.com/ilonglong/multi-site-session-keepalive

---

## 中文版

### 1. 核心承诺

**常在线（StayOn）** 是一款完全在用户浏览器本地运行的通用多站点会话只读保活工具。我们高度重视您的隐私与数据安全，并郑重承诺：

- **零数据收集与零上传**：本扩展不设任何开发者后端服务器，不会收集、上传、共享或出售您的任何浏览记录、Cookie、令牌、账号信息或配置数据。
- **无第三方追踪与广告**：本扩展不集成任何第三方统计、埋点、崩溃上报或广告 SDK。
- **无远程托管代码**：扩展的全部脚本与样式均随安装包本地打包，不动态加载或执行任何远程代码。

### 2. 本地存储的数据与用途

本扩展仅使用浏览器本地存储（`chrome.storage.local`）保存运行所需的数据，全部数据均留在您的本机设备中：

1. **站点与全局配置**：您手动添加的网站显示名、域名/URL、保活间隔、闲置阈值、保活接口路径、请求方式及通知策略。
2. **运行状态与保活日志**：各站点的保活执行时间、耗时、HTTP 状态码及诊断日志（按站点隔离，可配置保留天数自动清理，也可随时手动清空）。
3. **界面偏好**：浅色/深色/跟随系统主题设置。
4. **授权站点的接口探测与令牌同步信息（可选，仅限已授权站点）**：
   - 当您对某个**已授权站点**手动触发「接口自动探测」（限时 2 分钟）或启用「鉴权失败/重登后自动刷新 Token」时，扩展可能在本地暂存该授权站点的候选只读接口路径、自定义请求头（例如 `Authorization` 或站点会话令牌字段）及请求体，或在必要时从该授权页面的 `localStorage`、`sessionStorage` 或非 `HttpOnly` 的 `document.cookie` 中按已配置的同名键读取最新令牌值。
   - 上述信息**仅用于向同一授权域名发起您配置的只读保活请求**，绝不跨站使用，也绝不发送给任何第三方。
   - 本扩展**从不索取、读取或保存您的明文登录账号与密码**。

### 3. 网络请求说明

- 本扩展**不预置任何固定网站域名权限**。只有在您主动添加站点并通过浏览器权限弹窗确认授权后，扩展才会向该授权域名发起网络请求。
- 保活请求仅发送至您明确配置且已授权的目标域名，通过浏览器原生 `fetch` 携带当前浏览器登录态 Cookie（`credentials: "include"`）完成只读保活。
- 除用户主动点击页面页脚的 GitHub 开源仓库链接外，扩展不会主动访问任何外部或第三方域名。

### 4. 浏览器权限说明

| 权限 | 用途说明 |
| :--- | :--- |
| `alarms` | 使用浏览器内核级定时器按站点间隔调度后台保活任务，避免标签页休眠导致定时中断。 |
| `storage` | 在本机浏览器 `chrome.storage.local` 中保存站点配置、保活状态、日志与主题偏好。 |
| `tabs` | 识别已打开的目标站点标签页、点击保活通知时聚焦对应标签页，并对已启用保活的标签页设置防自动丢弃（`autoDiscardable = false`）。 |
| `webRequest` | 仅在您对已授权站点主动开启「接口自动探测」或启用「Token 自动同步」时，以只读方式观察该授权站点的 XHR/Fetch 请求，帮助识别只读接口并同步最新会话令牌（不拦截或篡改正常网页请求）。 |
| `scripting` | 仅在您明确授予域名权限的站点上动态注入轻量内容脚本（`content.js`），用于感知真实键鼠交互以计算闲置时间、记录标签页冻结/恢复诊断事件，以及在开启令牌自愈时按同名键读取最新本地存储令牌。 |
| `notifications` | 按您的站点通知策略发送保活成功或会话失效的桌面提醒。 |
| `favicon` | 在弹窗与设置页中展示已配置网站的浏览器本地图标。 |
| `optional_host_permissions`（`http://*/*`、`https://*/*`） | 仅在用户主动添加具体网站并确认浏览器授权弹窗后，按单个域名动态申请权限；未授权的网站扩展完全无法访问。 |

### 5. 您的数据控制权

您对本地数据拥有完全控制权，可随时执行以下操作：

- **撤销站点权限**：在扩展设置页删除站点或直接在浏览器扩展管理页撤销对应域名权限。
- **清理运行数据**：在弹窗或设置页一键清空指定站点的日志或全部探测候选记录。
- **脱敏导出配置**：使用设置页内置的「脱敏导出」功能导出 JSON 配置时，扩展会自动清空其中的敏感请求头/令牌字段值，方便安全备份或分享给同事。
- **彻底删除**：在浏览器中卸载本扩展，浏览器将自动清除其全部 `chrome.storage.local` 本地数据。

### 6. 政策变更与联系方式

如本隐私政策随扩展功能迭代有所更新，我们将同步更新本页面顶部的生效日期。若您对隐私与数据安全有任何疑问或建议，请通过 GitHub 仓库提交 Issue 联系我们：  
https://github.com/ilonglong/multi-site-session-keepalive/issues

---

## English Version

### 1. Core Commitment

**StayOn (常在线)** is a local-first, multi-site read-only session keep-alive browser extension. We respect your privacy and adhere strictly to the following principles:

- **Zero Data Collection or Transmission**: StayOn operates with no developer backend servers. We do not collect, transmit, share, or sell your browsing history, cookies, tokens, credentials, configurations, or logs.
- **No Third-Party Analytics or Ads**: The extension contains no telemetry, analytics, crash-reporting SDKs, or advertisements.
- **No Remotely Hosted Code**: All JavaScript, HTML, and CSS files are bundled directly inside the extension package. No remote code is fetched or executed.

### 2. Data Stored Locally and Its Purpose

All data processed by StayOn is stored exclusively on your local device via `chrome.storage.local`:

1. **Site & Global Configurations**: Site display names, domains/URLs, keep-alive intervals, idle thresholds, endpoint paths, HTTP methods, and notification preferences configured by you.
2. **Runtime State & Keep-Alive Logs**: Per-site execution timestamps, latency, HTTP status codes, and diagnostic logs (automatically pruned by your retention policy and manually clearable at any time).
3. **UI Preferences**: Light/dark/system theme choice.
4. **Endpoint Discovery & Token Auto-Sync Data (Optional, Authorized Sites Only)**:
   - When you manually start the time-limited (2-minute) **Endpoint Sniffer** on an **authorized site**, or enable **Auto Token Sync** for that site, the extension may locally store candidate read-only endpoint metadata, custom request headers (such as `Authorization` or site-specific session token fields), and request payloads captured from that authorized site, or read matching token key names from `localStorage`, `sessionStorage`, or non-`HttpOnly` `document.cookie` on that authorized origin.
   - This data is used **strictly to send your configured read-only keep-alive request back to the same authorized origin**. It is never shared across origins or sent to any third party.
   - StayOn **never asks for, reads, or stores plaintext usernames or passwords**.

### 3. Network Communication

- StayOn ships with **zero pre-granted host permissions**. Network requests are sent only to domains that you explicitly add and grant permission to via the browser's permission prompt.
- Keep-alive requests use native `fetch` with `credentials: "include"` solely against your authorized target origins to preserve active sessions.
- Apart from optional user-clicked links to the open-source GitHub repository in the UI footer, the extension never contacts any external or third-party domains.

### 4. Browser Permissions Explained

| Permission | Purpose |
| :--- | :--- |
| `alarms` | Schedules reliable background keep-alive checks using MV3 alarms even when tabs are inactive or sleeping. |
| `storage` | Persists site configurations, keep-alive state, logs, and UI theme locally in `chrome.storage.local`. |
| `tabs` | Detects open tabs matching configured sites, focuses the relevant tab when clicking a desktop notification, and sets `autoDiscardable = false` on enabled tabs to prevent memory-discard loss. |
| `webRequest` | Passively observes XHR/Fetch requests strictly on user-authorized sites during manual 2-minute endpoint sniffing or optional token auto-sync to detect safe read-only endpoints and refresh expired session tokens. It never blocks or modifies page requests. |
| `scripting` | Dynamically registers and injects the lightweight content script (`content.js`) exclusively on user-authorized origins to track passive user idle activity, log tab freeze/resume diagnostics, and read matching token keys on demand during token self-healing. |
| `notifications` | Displays optional desktop notifications for keep-alive success or session-expiration alerts. |
| `favicon` | Renders local browser favicons for configured sites inside the popup and options UI. |
| `optional_host_permissions` (`http://*/*`, `https://*/*`) | Requests per-domain access strictly on demand when the user adds a site and approves the browser prompt. Unauthorized sites cannot be accessed. |

### 5. Your Data Controls

You retain full control over all local data at all times:

- **Revoke Site Access**: Remove a site in the extension settings or revoke its host permission in the browser's extension settings page.
- **Clear Local Records**: Clear per-site logs or sniffer candidates with one click in the popup or options page.
- **Sanitized Config Export**: Use the built-in **Sanitized Export** option to strip sensitive header/token values automatically before backing up or sharing configuration JSON files.
- **Complete Removal**: Uninstalling StayOn from your browser automatically removes all extension data stored in `chrome.storage.local`.

### 6. Changes & Contact

If this Privacy Policy is updated in future versions, the Effective Date at the top of this document will be revised accordingly. For privacy questions or feedback, please open an issue in our GitHub repository:  
https://github.com/ilonglong/multi-site-session-keepalive/issues
