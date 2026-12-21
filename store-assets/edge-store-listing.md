# Microsoft Edge 扩展商店上架文案与审核资料

本文档按 **Microsoft Partner Center → Microsoft Edge** 后台表单顺序整理，可直接逐项复制粘贴。

---

## 1. Properties（属性页）

- **Category（分类）**：`Productivity`（效率）
- **Privacy policy URL（隐私政策链接）**：
  ```text
  https://github.com/ilonglong/multi-site-session-keepalive/blob/main/PRIVACY.md
  ```
  > 提示：请先将仓库根目录的 `PRIVACY.md` 提交并推送到 GitHub `main` 分支，确认该链接在浏览器中可公开打开后再提交审核。
- **Website URL（官网/项目主页）**：
  ```text
  https://github.com/ilonglong/multi-site-session-keepalive
  ```
- **Support contact / URL（支持链接）**：
  ```text
  https://github.com/ilonglong/multi-site-session-keepalive/issues
  ```
- **Availability（可见性）**：
  - 公开上架供所有用户搜索安装：选择 **Public**
  - 仅限内部/同事凭链接安装：选择 **Hidden**

---

## 2. Store listings — 中文（简体 `zh-CN`）

- **Extension name（自动读取 `manifest.json`）**：`常在线`
- **Short description（自动读取 `manifest.json`，73 / 132 字符，无需在后台手填）**：
  > 基于浏览器后台定时器的通用多站点会话只读保活工具：零预置域名权限、按需动态授权、单站点独立接口探测与配置、分站点独立日志与桌面保活通知。

### Description（详细描述，直接复制）

```text
常在线（StayOn）是一款基于 Manifest V3 后台定时器的通用多站点会话只读保活扩展，适用于企业 ERP、OA、CRM、云平台与各类内部管理后台等容易因闲置超时自动退出登录的 Web 系统。

相比传统的页内保活脚本，常在线将定时调度与网络请求剥离出标签页进程，不再受标签页切换、窗口最小化或浏览器标签页休眠（Sleeping Tabs）影响，同时零 DOM 干扰，不会打断正在填写的表单与单据。

核心特性：
• 浏览器内核级后台调度：基于 MV3 Service Worker 与 alarms 定时执行，切标签页或最小化窗口依然稳定运行。
• 最小权限与按需授权：安装包零预置网站域名权限，仅在您手动添加站点并确认浏览器弹窗后，才授予对应单站点的访问权限。
• 零干扰只读保活：复用浏览器原生登录态发起轻量只读请求，不刷新页面、不模拟点击、不索取或保存明文账号密码。
• 自动防页签丢弃：自动为已启用保活的标签页锁定防内存回收（autoDiscardable = false），避免长时间切换后页面重载丢失未保存内容。
• 单站点只读接口自动探测：内置限时 2 分钟的只读接口探测器，自动过滤静态资源并标记风险写操作，无需手动排查网络请求即可快速测试并采用安全只读接口。
• 鉴权失效后令牌自愈：支持同接口同步、跨接口同名字段提取与页面存储按需读取，重新登录后自动刷新请求参数。
• 分站点总览、日志与桌面通知：实时展示各站点续期次数、成功率、耗时与下次保活倒计时；按站点隔离日志，支持筛选、搜索、导出与自动清理；支持会话失效桌面通知并点击直达对应标签页。
• 脱敏配置导出：支持多站点配置 JSON 导入导出，并内置「脱敏导出」自动清空敏感令牌值，方便安全备份或分享给同事。

隐私说明：
所有配置、日志与探测数据 100% 保存在本机浏览器本地存储中，无开发者服务器、无统计追踪、无广告、无远程代码。
```

### Search terms（搜索关键词，共 7 个，均符合 ≤30 字符限制）

```text
会话保活
防掉线
登录保活
常在线
ERP保活
后台定时保活
session keepalive
```

---

## 3. Store listings — English（`en-US`，可选）

> 若仅发布中文页面可跳过；如希望兼顾英文用户或审核浏览体验，可同时添加 `English (United States)` 商店列表。

### Description（English）

```text
StayOn (常在线) is a local-first, Manifest V3 multi-site read-only session keep-alive extension designed for enterprise ERP, OA, CRM, cloud consoles, and admin portals that automatically sign you out after idle timeouts.

Unlike in-page userscripts that stop working when tabs are throttled or put to sleep by Edge, StayOn runs scheduling inside the MV3 Service Worker using browser alarms—keeping your authorized sessions alive reliably without reloading pages, touching the DOM, or interrupting active forms.

Key Features:
• Kernel-Level MV3 Scheduling: Powered by Service Worker + chrome.alarms so keep-alive tasks continue reliably across tab switches and minimized windows.
• Least Privilege & On-Demand Host Access: Ships with zero pre-granted host permissions. Site access is requested strictly per domain via the browser prompt only when you add a site.
• Non-Intrusive Read-Only Requests: Reuses your existing browser session cookies with lightweight read-only fetch requests—no page reloads, no simulated clicks, and no plaintext passwords stored.
• Tab Discard Protection: Automatically sets autoDiscardable = false on enabled tabs to prevent losing unsaved work.
• Built-In Read-Only Endpoint Discovery: Optional 2-minute passive sniffer filters out static assets and flags risky write operations so you can test and adopt a safe read-only endpoint in clicks.
• Token Auto-Refresh: Automatically refreshes matching session token fields after re-login once validated by HTTP 200.
• Per-Site Dashboard, Logs & Alerts: Track daily renewals, success rates, latency, and next-run countdowns; inspect, filter, or export per-site logs; receive optional desktop notifications that jump directly back to the tab.
• Sanitized Config Export: Import/export multi-site JSON presets with built-in sanitization that clears sensitive header/token values before sharing.

Privacy First:
100% local execution. No developer backend servers, no analytics, no ads, and no remotely hosted code.
```

### Search terms（English，共 7 个 / 12 词，符合 ≤7 项且 ≤21 词规范）

```text
session keepalive
prevent timeout
stay logged in
auto keep alive
ERP keepalive
idle timeout
session manager
```

---

## 4. Notes for certification（审核备注 — 强烈建议直接复制）

> 微软审核团队多以英文沟通，以下采用「英文主文 + 中文摘要」格式，便于审核人员快速理解权限边界并按步骤完成实测。

```text
=== 1. Extension Overview ===
"StayOn (常在线)" is a local-only, Manifest V3 multi-site read-only session keep-alive utility for web applications (such as ERP, OA, CRM, and admin dashboards) that log users out after periods of inactivity.

=== 2. Privacy, Security & No Remote Code ===
- Zero pre-granted host permissions: manifest.json contains NO fixed "host_permissions". All site access is requested dynamically per domain via "optional_host_permissions" ONLY after the user explicitly adds a domain and approves the browser permission prompt.
- 100% local execution: All configurations, per-site logs, and optional endpoint discovery candidates are stored exclusively in chrome.storage.local on the user's device.
- Zero external telemetry or servers: The extension never sends any data to developer servers or third parties. Network requests are sent solely to user-added, user-authorized origins.
- No remotely hosted code: All JS/HTML/CSS assets are bundled inside the package.
- No passwords: The extension never asks for or stores usernames or passwords.

=== 3. Permission Justifications ===
- "alarms": Schedules periodic background keep-alive checks reliably in the MV3 Service Worker even when tabs are inactive or sleeping.
- "storage": Persists user-configured sites, global preferences, UI theme, and per-site logs locally in chrome.storage.local.
- "tabs": Checks whether an authorized site is open, focuses the matching tab when a user clicks a desktop notification, and sets autoDiscardable = false on enabled tabs so unsaved form data is not discarded.
- "webRequest": Passively observes XHR/fetch requests ONLY for user-added, user-authorized domains during (a) a user-initiated 2-minute "Endpoint Auto-Discovery" session or (b) optional "Auto Token Sync" after authentication refresh. It never blocks or modifies requests and ignores all unconfigured sites.
- "scripting": Dynamically registers and injects content.js ONLY on domains explicitly granted by the user via optional_host_permissions, used to passively detect user interaction (for idle-threshold calculation), record tab freeze/resume lifecycle diagnostics, and read matching token key names on demand when Token Auto-Sync is enabled.
- "notifications": Sends optional desktop alerts for keep-alive success or session-expiration warnings (configurable per site).
- "favicon": Displays local browser favicons of configured sites inside popup.html and options.html via /_favicon/.
- "optional_host_permissions" (http://*/*, https://*/*): Used strictly to request single-domain access on demand when the user adds a site in Settings.

=== 4. How Reviewers Can Test (No Special Account Required) ===
Because this tool works with any web origin, reviewers can verify all core features using any public endpoint (e.g., https://httpbin.org):
1. Click the toolbar icon -> click "打开完整设置" (Open Settings) to open options.html.
2. Go to the "网站与接口管理" (Sites & Endpoints) tab -> click "新增网站" (Add Site).
   - Display Name: Test Site
   - Domain / URL: https://httpbin.org/get
   - Endpoint Path: /get (Method: GET)
   - Click Save and approve the browser's on-demand permission prompt for httpbin.org.
3. Return to the "总览" (Overview) tab or open the toolbar popup -> click "立即保活" (Keep-Alive Now).
   - Observe a successful HTTP 200 keep-alive execution, updated counters/latency, and an entry in the per-site log panel.
4. (Optional) Open the "接口自动探测" (Endpoint Sniffer) tab, select the authorized site, click "开始探测（2 分钟）", and browse https://httpbin.org in another tab to verify passive candidate discovery and one-click endpoint testing.

=== 中文要点摘要 ===
本扩展为纯本地运行的 MV3 多站点只读保活工具：零预置域名权限、按需单域名动态授权、无远程代码、无任何数据上传至第三方服务器。所有权限均严格限定于用户主动添加并授权的目标站点。
```

---

## 5. 上架素材文件清单

- **扩展安装包（Packages 页上传）**：`store-assets/stayon-v2.8.0.zip`
- **商店 Logo（Store listings 页上传）**：
  - 推荐高清版（`300×300` PNG）：`store-assets/edge-store-logo-300x300.png`
  - 已有基础版（`128×128` PNG）：`store-assets/edge-store-logo-128x128.png`
- **建议补充的功能截图（`1280×800` PNG，建议 2～4 张）**：
  1. 工具栏弹窗（`popup.html`）状态总览与分站点日志视图
  2. 设置页「总览」面板（多站点保活状态卡片与 16 次脉搏条）
  3. 设置页「网站与接口管理」页签（展示按需授权与配置项）
  4. 设置页「接口自动探测」页签（展示只读推荐候选与一键测试）
