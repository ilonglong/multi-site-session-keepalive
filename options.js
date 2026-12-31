const $ = (id) => document.getElementById(id);

let currentData = null;
let editingSiteId = null;
let isNewDraftSite = false;
let siteFormDirty = false;
let loadedSiteSnapshot = '';
let dismissedSyncAt = 0;
let snifferViewSiteId = null;
let selectedLogSiteId = null;
let currentLogFilter = 'ALL';
let sniffCountdownTimer = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtLogTime(l) {
  if (!l || !l.ts) return l ? (l.time || '') : '';
  const d = new Date(l.ts);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hms = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return hms;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hms}`;
}

function fmtAgo(ts) {
  if (!ts) return '无';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)}分${sec % 60}秒前`;
  return `${Math.floor(sec / 3600)}小时${Math.floor((sec % 3600) / 60)}分前`;
}

let toastHideTimer = null;
let toastCountdownTimer = null;
let toastActionHandler = null;
let toastExpireHandler = null;
let pendingUndoDelete = null;
let recentlyRestoredSiteId = null;
let currentThemeMode = 'auto';
let isDraggingCard = false;
let dragBlockedByControl = false;
let draggedCardEl = null;
let lastCardSwapAt = 0;
let isDraggingSidebar = false;
let draggedSidebarEl = null;
let lastSidebarSwapAt = 0;

// ---------- 网站 Favicon 解析与零破图回退 ----------
function getSiteFaviconSrc(site, cachedFavIconUrl = '') {
  const cached = String(cachedFavIconUrl || '').trim();
  const pageUrl = (site && site.siteUrl) || (site && site.domain && !site.domain.startsWith('*.') ? `https://${site.domain}` : '');
  const chromeFav = pageUrl
    ? chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`)
    : '';
  if (cached) {
    return { primary: cached, fallback: chromeFav };
  }
  return { primary: chromeFav, fallback: '' };
}

function getSiteInitial(site) {
  const label = String((site && (site.name || site.domain)) || '站').trim();
  return label ? label.charAt(0).toUpperCase() : '站';
}

function getCachedFavIconForSite(siteId) {
  if (!currentData || !Array.isArray(currentData.siteSummaries)) return '';
  const found = currentData.siteSummaries.find((x) => x.site && x.site.id === siteId);
  return (found && found.favIconUrl) || '';
}

function renderFaviconHtml(site, { sizeClass = '', cachedFavIconUrl = '', statusDot = '' } = {}) {
  const { primary, fallback } = getSiteFaviconSrc(site, cachedFavIconUrl);
  const initial = getSiteInitial(site);
  const dotHtml = statusDot ? `<span class="fav-status-dot ${statusDot}"></span>` : '';
  if (!primary) {
    return `<span class="site-favicon ${sizeClass} is-fallback" aria-hidden="true">
      <span class="site-favicon-fallback">${escapeHtml(initial)}</span>
      ${dotHtml}
    </span>`;
  }
  const fbAttr = fallback ? ` data-fallback-src="${escapeHtml(fallback)}"` : '';
  return `<span class="site-favicon ${sizeClass}" aria-hidden="true">
    <img class="site-fav-img" src="${escapeHtml(primary)}"${fbAttr} alt="" />
    <span class="site-favicon-fallback">${escapeHtml(initial)}</span>
    ${dotHtml}
  </span>`;
}

function updateEditorFavicon(site, cachedFavIconUrl = '') {
  const wrap = $('siteEditorFavicon');
  if (!wrap) return;
  const img = wrap.querySelector('img');
  const fb = wrap.querySelector('.site-favicon-fallback');
  const initial = getSiteInitial(site);
  if (fb) fb.textContent = initial;
  const { primary, fallback } = getSiteFaviconSrc(site, cachedFavIconUrl);
  if (!primary || !img) {
    wrap.classList.add('is-fallback');
    if (img) {
      img.removeAttribute('src');
      delete img.dataset.fallbackSrc;
    }
    return;
  }
  wrap.classList.remove('is-fallback');
  img.className = 'site-fav-img';
  if (fallback) img.dataset.fallbackSrc = fallback;
  else delete img.dataset.fallbackSrc;
  img.src = primary;
}

// MV3 CSP 安全：全局捕获 favicon 加载失败并静默切到备用源或首字母徽标
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.classList.contains('site-fav-img')) return;
  if (img.dataset.fallbackSrc) {
    const next = img.dataset.fallbackSrc;
    delete img.dataset.fallbackSrc;
    img.src = next;
    return;
  }
  const wrap = img.closest('.site-favicon');
  if (wrap) wrap.classList.add('is-fallback');
}, true);

const THEME_ICONS = {
  auto: '<svg class="ic" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  light: '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  dark: '<svg class="ic" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
};
const THEME_LABELS = {
  auto: '跟随系统主题（点击切换为暖纸浅色）',
  light: '暖纸浅色主题（点击切换为暖曜石深色）',
  dark: '暖曜石深色主题（点击恢复跟随系统）'
};

const darkMediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function applyThemeMode(mode) {
  currentThemeMode = ['auto', 'light', 'dark'].includes(mode) ? mode : 'auto';
  const resolved = currentThemeMode === 'auto'
    ? (darkMediaQuery && darkMediaQuery.matches ? 'dark' : 'light')
    : currentThemeMode;
  document.documentElement.dataset.theme = resolved;
  const btn = $('btnThemeToggle');
  if (btn) {
    btn.innerHTML = THEME_ICONS[currentThemeMode];
    btn.title = THEME_LABELS[currentThemeMode];
  }
}

async function initTheme() {
  try {
    const cached = localStorage.getItem('kd_uiTheme');
    if (cached) applyThemeMode(cached);
  } catch { /* ignore */ }
  try {
    const res = await chrome.storage.local.get(['uiTheme']);
    if (res && res.uiTheme) {
      applyThemeMode(res.uiTheme);
      try { localStorage.setItem('kd_uiTheme', res.uiTheme); } catch { /* ignore */ }
    } else {
      applyThemeMode('auto');
    }
  } catch {
    applyThemeMode('auto');
  }
  if (darkMediaQuery && darkMediaQuery.addEventListener) {
    darkMediaQuery.addEventListener('change', () => {
      if (currentThemeMode === 'auto') applyThemeMode('auto');
    });
  }
}

function clearToastVisual() {
  const el = $('floatingToast');
  const actionBtn = $('floatingToastAction');
  const progressBar = $('floatingToastProgress');
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }
  if (toastCountdownTimer) {
    clearInterval(toastCountdownTimer);
    toastCountdownTimer = null;
  }
  toastActionHandler = null;
  if (el) {
    el.classList.remove('show', 'has-action');
  }
  if (actionBtn) {
    actionBtn.hidden = true;
    actionBtn.textContent = '';
  }
  if (progressBar) {
    progressBar.classList.remove('is-counting');
  }
}

function flushToastExpire() {
  if (!toastExpireHandler) return;
  const fn = toastExpireHandler;
  toastExpireHandler = null;
  try { fn(); } catch { /* ignore */ }
}

function setToast(text, kind = 'ok', options = null) {
  const el = $('floatingToast');
  const txt = $('floatingToastText');
  const actionBtn = $('floatingToastAction');
  const progressBar = $('floatingToastProgress');
  if (!el || !txt) return;

  flushToastExpire();
  clearToastVisual();

  const opts = options && typeof options === 'object' ? options : null;
  const hasAction = !!(opts && opts.actionLabel && typeof opts.onAction === 'function' && actionBtn);
  const duration = Math.max(1200, Number(opts && opts.duration) || (hasAction ? 5000 : 3200));

  txt.textContent = text;
  el.className = `floating-toast toast-${kind} show${hasAction ? ' has-action' : ''}`;

  if (hasAction) {
    toastActionHandler = opts.onAction;
    toastExpireHandler = typeof opts.onExpire === 'function' ? opts.onExpire : null;
    const endAt = Date.now() + duration;
    const renderActionLabel = () => {
      const remSec = Math.max(1, Math.ceil((endAt - Date.now()) / 1000));
      actionBtn.innerHTML = `<span>${escapeHtml(opts.actionLabel)}</span><span class="toast-action-cd">${remSec}s</span>`;
    };
    renderActionLabel();
    actionBtn.hidden = false;
    toastCountdownTimer = setInterval(renderActionLabel, 250);

    if (progressBar) {
      progressBar.style.setProperty('--undo-ms', `${duration}ms`);
      progressBar.classList.remove('is-counting');
      void progressBar.offsetWidth;
      progressBar.classList.add('is-counting');
    }
  }

  toastHideTimer = setTimeout(() => {
    clearToastVisual();
    flushToastExpire();
  }, duration);
}

const floatingToastActionBtn = $('floatingToastAction');
if (floatingToastActionBtn) {
  floatingToastActionBtn.addEventListener('click', () => {
    const fn = toastActionHandler;
    toastExpireHandler = null;
    clearToastVisual();
    if (typeof fn === 'function') fn();
  });
}

function normalizeDomain(raw) {
  return String(raw || '').trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase();
}

function parseSiteAddress(raw) {
  const input = String(raw || '').trim();
  if (!input) return { domain: '', siteUrl: '' };

  const stripped = input.replace(/^https?:\/\//i, '');
  if (stripped.startsWith('*.')) {
    return {
      domain: stripped.replace(/[/?#].*$/, '').toLowerCase(),
      siteUrl: ''
    };
  }

  try {
    const withProto = /^https?:\/\//i.test(input)
      ? input
      : (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(input) ? `http://${input}` : `https://${input}`);
    const u = new URL(withProto);
    const domain = u.host.toLowerCase();
    const cleanUrl = (u.pathname === '/' && !u.search && !u.hash)
      ? u.origin
      : `${u.origin}${u.pathname}${u.search}${u.hash}`;
    return { domain, siteUrl: cleanUrl };
  } catch {
    const domain = normalizeDomain(input);
    return { domain, siteUrl: domain ? `https://${domain}` : '' };
  }
}

function domainToOriginPatterns(domain) {
  const hostOnly = normalizeDomain(domain).replace(/:\d+$/, '');
  if (!hostOnly) return [];
  return [`https://${hostOnly}/*`, `http://${hostOnly}/*`];
}

async function requestDomainPermission(domain) {
  const origins = domainToOriginPatterns(domain);
  if (origins.length === 0) return false;
  try {
    const already = await chrome.permissions.contains({ origins });
    if (already) return true;
    const granted = await chrome.permissions.request({ origins });
    if (granted) {
      await chrome.runtime.sendMessage({ type: 'PERMISSIONS_UPDATED' }).catch(() => {});
    }
    return granted;
  } catch {
    return false;
  }
}

async function requestMultipleDomainsPermission(domains) {
  const originSet = new Set();
  for (const d of domains || []) {
    for (const pat of domainToOriginPatterns(d)) {
      originSet.add(pat);
    }
  }
  const origins = Array.from(originSet);
  if (origins.length === 0) return true;
  try {
    const already = await chrome.permissions.contains({ origins });
    if (already) return true;
    const granted = await chrome.permissions.request({ origins });
    if (granted) {
      await chrome.runtime.sendMessage({ type: 'PERMISSIONS_UPDATED' }).catch(() => {});
    }
    return granted;
  } catch {
    return false;
  }
}

// ---------- 未保存修改守卫（Dirty Guard） ----------
function updateDirtyUI() {
  const hint = $('siteBarHint');
  if (!hint) return;
  if (siteFormDirty) {
    const label = $('sName').value.trim() || (isNewDraftSite ? '新网站' : '当前网站');
    hint.innerHTML = `<span class="dirty-indicator">● 「${escapeHtml(label)}」有未保存修改</span>`;
  } else {
    const label = $('sName').value.trim() || $('sDomain').value.trim();
    hint.textContent = isNewDraftSite ? '正在新建保活网站' : `当前站点：${label || '未命名'}`;
  }
}

function markSiteFormDirty() {
  siteFormDirty = true;
  updateDirtyUI();
  updateAdvSummary();
}

function confirmDiscardIfDirty() {
  if (!siteFormDirty) return true;
  const name = $('sName').value.trim() || '当前网站';
  return confirm(`「${name}」有未保存的修改，确定放弃修改并继续吗？`);
}

// ---------- #9 页签滑动指示器与页签切换 ----------
function updateTabSlider(animate = true) {
  const bar = $('tabBar');
  const slider = $('tabSlider');
  if (!bar || !slider) return;
  const activeBtn = bar.querySelector('.tab-btn.active');
  if (!activeBtn) return;

  if (!animate) slider.classList.add('no-anim');
  slider.style.width = `${activeBtn.offsetWidth}px`;
  slider.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
  slider.classList.add('ready');
  if (!animate) {
    // 强制重排后恢复过渡
    void slider.offsetWidth;
    slider.classList.remove('no-anim');
  }
}

function switchTab(tabName, skipDirtyCheck = false) {
  const valid = ['overview', 'sites', 'sniffer', 'strategy', 'logs'];
  const target = valid.includes(tabName) ? tabName : 'overview';

  const currentlyOnSites = $('panel-sites') && $('panel-sites').classList.contains('active');
  if (!skipDirtyCheck && currentlyOnSites && target !== 'sites' && !confirmDiscardIfDirty()) {
    return false;
  }

  $('tabBar').querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === target);
  });
  valid.forEach((name) => {
    const panel = $(`panel-${name}`);
    if (panel) panel.classList.toggle('active', name === target);
  });
  requestAnimationFrame(() => updateTabSlider(true));

  const baseHash = `#${target}`;
  if (!location.hash.startsWith(baseHash)) {
    history.replaceState(null, '', baseHash);
  }
  return true;
}

$('tabBar').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab-btn[data-tab]');
  if (btn) switchTab(btn.dataset.tab);
});

// ---------- 表单辅助 ----------
function toggleSitePostFields() {
  const isPost = $('sMethod').value === 'POST';
  $('sContentType').disabled = !isPost;
  $('sPostBody').disabled = !isPost;
  $('sPostBodyWrap').style.opacity = isPost ? '1' : '0.55';
}

function checkSiteIntervalWarn() {
  const v = Number($('sIntervalMin').value) || 10;
  $('sIntervalWarn').style.display = v < 3 ? 'block' : 'none';
}

const EXPORT_TOKEN_KEY_RE = /(token|csrf|xsrf|auth|ticket|session|sid|signature|sig|sign|nonce|pageid|contextid|kdservice|access_token|id_token|jwt|cookie|secret|apikey|api_key|access_key|secret_key|password|passwd|pwd|credential|user|uid|member|account|openid|unionid|traceid|trace_id|enterprise|tenant|hint)/i;
const EXPORT_OPAQUE_BLOB_RE = /^(Bearer\s+\S+|Basic\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[A-Za-z0-9+/=_-]{64,})$/i;

function isSensitiveValue(key, val) {
  if (EXPORT_TOKEN_KEY_RE.test(String(key || ''))) return true;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed && EXPORT_OPAQUE_BLOB_RE.test(trimmed)) return true;
  }
  return false;
}

function sanitizeJsonTokens(obj, scrubbedList = null, mask = '') {
  if (Array.isArray(obj)) return obj.map((item) => sanitizeJsonTokens(item, scrubbedList, mask));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (isSensitiveValue(k, v)) {
          if (trimmed && scrubbedList) scrubbedList.push(k);
          out[k] = trimmed ? mask : '';
        } else if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
          try {
            out[k] = JSON.stringify(sanitizeJsonTokens(JSON.parse(trimmed), scrubbedList, mask));
          } catch {
            out[k] = v;
          }
        } else {
          out[k] = v;
        }
      } else if (typeof v === 'number' && EXPORT_TOKEN_KEY_RE.test(k)) {
        if (scrubbedList) scrubbedList.push(k);
        out[k] = mask;
      } else {
        out[k] = sanitizeJsonTokens(v, scrubbedList, mask);
      }
    }
    return out;
  }
  return obj;
}

function sanitizeSearchParamsUnified(params, { scrubbedList = null, mask = '', labelPrefix = '' } = {}) {
  let changed = false;
  for (const [k, v] of Array.from(params.entries())) {
    const trimmed = String(v || '').trim();
    if (isSensitiveValue(k, trimmed)) {
      if (trimmed) {
        if (scrubbedList) scrubbedList.push(labelPrefix ? `${labelPrefix}.${k}` : k);
        params.set(k, mask);
        changed = true;
      }
    } else if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const nextStr = JSON.stringify(sanitizeJsonTokens(JSON.parse(trimmed), scrubbedList, mask));
        if (nextStr !== trimmed) {
          params.set(k, nextStr);
          changed = true;
        }
      } catch {
        // ignore
      }
    }
  }
  return changed;
}

function sanitizeHashUnified(rawHash, { scrubbedList = null, mask = '', labelPrefix = '' } = {}) {
  if (!rawHash || rawHash === '#') return rawHash || '';
  const body = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!body) return '';
  const qIdx = body.indexOf('?');
  if (qIdx >= 0) {
    const prefix = body.slice(0, qIdx);
    const queryStr = body.slice(qIdx + 1);
    try {
      const params = new URLSearchParams(queryStr);
      if (sanitizeSearchParamsUnified(params, { scrubbedList, mask, labelPrefix })) {
        return `#${prefix}?${params.toString()}`;
      }
    } catch {
      // ignore
    }
    return rawHash;
  }
  if (body.includes('=')) {
    try {
      const params = new URLSearchParams(body);
      if (sanitizeSearchParamsUnified(params, { scrubbedList, mask, labelPrefix })) {
        return `#${params.toString()}`;
      }
    } catch {
      // ignore
    }
  }
  if (EXPORT_OPAQUE_BLOB_RE.test(body.trim())) {
    if (scrubbedList) scrubbedList.push(labelPrefix ? `${labelPrefix}#hash` : 'hash');
    return mask ? `#${mask}` : '#';
  }
  return rawHash;
}

function sanitizeUrlUnified(rawUrl, { mode = 'display', scrubbedList = null, labelPrefix = '' } = {}) {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  const mask = mode === 'export' ? '' : '***';
  const isAbsolute = /^https?:\/\//i.test(input);
  try {
    const u = isAbsolute ? new URL(input) : new URL(input, 'https://placeholder.local');
    let changed = false;
    if (u.username) {
      if (scrubbedList) scrubbedList.push(labelPrefix ? `${labelPrefix}.username` : 'username');
      u.username = mask;
      changed = true;
    }
    if (u.password) {
      if (scrubbedList) scrubbedList.push(labelPrefix ? `${labelPrefix}.password` : 'password');
      u.password = mask;
      changed = true;
    }
    if (sanitizeSearchParamsUnified(u.searchParams, { scrubbedList, mask, labelPrefix })) {
      changed = true;
    }
    const cleanHash = sanitizeHashUnified(u.hash, { scrubbedList, mask, labelPrefix });
    if (cleanHash !== u.hash) {
      changed = true;
    }
    if (!changed) return input;
    if (isAbsolute) {
      const auth = (u.username || u.password) ? `${u.username}${u.password ? `:${u.password}` : ''}@` : '';
      const pathPart = (u.pathname === '/' && !u.search && !cleanHash) ? '' : `${u.pathname}${u.search}${cleanHash}`;
      return `${u.protocol}//${auth}${u.host}${pathPart}`;
    }
    return `${u.pathname}${u.search}${cleanHash}`;
  } catch {
    return input.replace(/([?&#][^=&#]*?(?:token|csrf|xsrf|auth|ticket|session|sid|sign|nonce|pageid|contextid|kdservice|jwt|cookie|secret|key|pass|pwd|uid|user|account|openid|unionid)[^=&#]*=)[^&#]*/gi, `$1${mask}`);
  }
}

function sanitizeSiteForExport(site, scrubbedList = null) {
  const copy = { ...site };
  // 0) 脱敏网站启动地址 siteUrl（含 query、hash 与内嵌凭据）
  if (copy.siteUrl) {
    copy.siteUrl = sanitizeUrlUnified(copy.siteUrl, {
      mode: 'export',
      scrubbedList,
      labelPrefix: 'siteUrl'
    });
  }
  // 1) 脱敏 endpointPath 查询参数与 hash 中的 Token / 签名 / 用户标识 / 长加密串
  if (copy.endpointPath && (copy.endpointPath.includes('?') || copy.endpointPath.includes('#'))) {
    copy.endpointPath = sanitizeUrlUnified(copy.endpointPath, {
      mode: 'export',
      scrubbedList
    });
  }
  // 2) 脱敏 postBody（JSON / 嵌套 JSON / 表单参数 / 长加密载荷）
  const rawBody = String(copy.postBody || '').trim();
  if (rawBody) {
    if (rawBody.startsWith('{') || rawBody.startsWith('[')) {
      try {
        copy.postBody = JSON.stringify(sanitizeJsonTokens(JSON.parse(rawBody), scrubbedList, ''));
      } catch {
        if (EXPORT_OPAQUE_BLOB_RE.test(rawBody)) {
          if (scrubbedList) scrubbedList.push('postBody');
          copy.postBody = '';
        }
      }
    } else if (rawBody.includes('=')) {
      try {
        const params = new URLSearchParams(rawBody);
        if (sanitizeSearchParamsUnified(params, { scrubbedList, mask: '' })) {
          copy.postBody = params.toString();
        }
      } catch {
        // ignore
      }
    } else if (EXPORT_OPAQUE_BLOB_RE.test(rawBody)) {
      if (scrubbedList) scrubbedList.push('postBody');
      copy.postBody = '';
    }
  }
  // 3) 脱敏 customHeaders
  const rawHdr = String(copy.customHeaders || '').trim();
  if (rawHdr) {
    try {
      const parsed = JSON.parse(rawHdr);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        copy.customHeaders = JSON.stringify(sanitizeJsonTokens(parsed, scrubbedList, ''));
      }
    } catch {
      // ignore
    }
  }
  return copy;
}

function getRemovableOriginPatterns(deletedSite, allSites) {
  const targetDomain = normalizeDomain(deletedSite && deletedSite.domain);
  const targetHostOnly = targetDomain.replace(/:\d+$/, '');
  if (!targetHostOnly) return [];

  const remaining = (allSites || []).filter((s) => s && s.id !== (deletedSite && deletedSite.id));
  for (const s of remaining) {
    const otherDomain = normalizeDomain(s.domain);
    const otherHostOnly = otherDomain.replace(/:\d+$/, '');
    if (!otherHostOnly) continue;
    if (otherHostOnly === targetHostOnly) return [];
    if (targetHostOnly.startsWith('*.')) {
      const base = targetHostOnly.slice(2);
      const otherBase = otherHostOnly.startsWith('*.') ? otherHostOnly.slice(2) : otherHostOnly;
      if (otherBase === base || otherBase.endsWith('.' + base)) return [];
    }
  }
  return domainToOriginPatterns(targetHostOnly);
}

function formatManualPingFeedback(resp) {
  const summary = resp && resp.summary;
  if (!summary) {
    return { text: '手动保活请求未返回执行结果，请查看日志', type: 'warn' };
  }
  if (summary.busy) {
    return { text: '后台保活任务正在执行中，请稍后再试', type: 'warn' };
  }
  if (summary.total === 0) {
    if (summary.noOpenTabs) {
      return { text: `未检测到已打开的保活站点页签（跳过 ${summary.skipped} 个）`, type: 'warn' };
    }
    return { text: `没有可执行的已启用站点（跳过 ${summary.skipped} 个）`, type: 'warn' };
  }
  const parts = [];
  if (summary.success > 0) parts.push(`成功 ${summary.success} 个`);
  if (summary.expired > 0) parts.push(`失效 ${summary.expired} 个`);
  if (summary.failed > 0) parts.push(`失败 ${summary.failed} 个`);
  if (summary.skipped > 0) parts.push(`跳过 ${summary.skipped} 个`);

  if (summary.failed === 0 && summary.expired === 0) {
    return { text: `手动保活完成：${parts.join('，')}`, type: 'ok' };
  }
  if (summary.success > 0) {
    return { text: `手动保活部分异常：${parts.join('，')}（请查看日志）`, type: 'warn' };
  }
  return { text: `手动保活未成功：${parts.join('，')}（请查看日志）`, type: 'err' };
}

function renderEnvTagHtml(tag) {
  const t = String(tag || '').trim();
  if (!t) return '';
  let cls = 'env-tag-default';
  if (/生产|正式|prod/i.test(t)) cls = 'env-tag-prod';
  else if (/测试|沙箱|预发|test|uat|dev/i.test(t)) cls = 'env-tag-test';
  return `<span class="env-tag ${cls}">${escapeHtml(t)}</span>`;
}

function syncSiteEnabledSwitchUI() {
  const on = $('sEnabled') ? $('sEnabled').checked : false;
  const label = $('sEnabledLabel');
  const pill = $('sEnabledPill');
  if (label) label.textContent = on ? '已开启' : '已暂停';
  if (pill) pill.classList.toggle('is-on', on);
}

function updateAdvSummary() {
  const parts = [];
  const pokeFrontend = $('sPokeFrontend').checked;
  const autoSyncToken = $('sAutoSyncToken').checked;
  const method = $('sMethod').value;
  const rawEp = ($('sEndpoint').value || '').trim();
  const safeEp = sanitizeUrlUnified(rawEp, { mode: 'display' }) || rawEp;
  const body = ($('sPostBody').value || '').trim();
  const hdrs = ($('sCustomHeaders').value || '').trim();
  const extraKw = ($('sExpiredKeywords').value || '').trim();
  const okKw = ($('sSuccessKeywords').value || '').trim();

  if (safeEp) {
    const shortEp = safeEp.length > 26 ? `${safeEp.slice(0, 26)}…` : safeEp;
    parts.push(`${method} ${shortEp}`);
  }
  if (!pokeFrontend) parts.push('关前端信号');
  if (!autoSyncToken) parts.push('关 Token 自愈');
  if (method === 'POST' && body && body !== '{}') parts.push(`POST 体 ${body.length} 字符`);
  if (hdrs) {
    try {
      const cnt = Object.keys(JSON.parse(hdrs)).length;
      if (cnt > 0) parts.push(`${cnt} 个请求头`);
    } catch {
      parts.push('自定义请求头');
    }
  }
  if (extraKw) parts.push('含单站失效词');
  if (okKw) parts.push('含成功白名单');
  $('advSummaryMeta').textContent = parts.length > 0 ? parts.join(' · ') : '使用默认参数';
}

function showTestBox(boxId, ok, text) {
  const box = $(boxId);
  box.style.display = 'block';
  box.className = `test-box ${ok ? 'test-ok' : 'test-err'}`;
  box.textContent = text;
}

// ---------- 精确倒计时（几分几秒） ----------
function formatCountdownSec(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec >= 3600) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}小时${m}分`;
  }
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}分${String(s).padStart(2, '0')}秒`;
}

function estimateNextPingText(item, globalConfig, lastTickAt, nextAlarmAt, inQuietHours = false) {
  const s = item.site;
  if (!s.enabled) return '已暂停';
  if (item.tabCount === 0) return '未打开';
  if (item.expired) return '待重登';
  if (inQuietHours) return '静默时段';

  const now = Date.now();
  const idleDue = item.lastActivity > 0 ? item.lastActivity + s.idleMin * 60_000 : 0;
  let nextTs = 0;

  if (item.failures > 0) {
    const waitMin = item.failures >= globalConfig.maxFailures ? globalConfig.longRetryMin : globalConfig.retryMin;
    nextTs = (item.lastAttempt || now) + waitMin * 60_000;
  } else {
    const intervalDue = item.lastSuccess > 0 ? item.lastSuccess + s.intervalMin * 60_000 : 0;
    nextTs = Math.max(idleDue, intervalDue);
  }

  let diffSec = Math.ceil((nextTs - now) / 1000);
  if (diffSec <= 0) {
    // 已到点，精准使用 chrome.alarms 真实下一次触发时间（不受其他站点手动保活影响）
    if (nextAlarmAt > now) {
      diffSec = Math.ceil((nextAlarmAt - now) / 1000);
    } else if (lastTickAt > 0) {
      const nextTick = lastTickAt + 60_000;
      const tickDiff = Math.ceil((nextTick - now) / 1000);
      diffSec = tickDiff > 0 ? Math.min(60, tickDiff) : 0;
    } else {
      diffSec = 0;
    }
  }
  return formatCountdownSec(diffSec);
}

const PULSE_DISPLAY_COUNT = 10;

function renderPulseBarsHtml(pulses) {
  const list = Array.isArray(pulses) ? pulses.slice(-PULSE_DISPLAY_COUNT) : [];
  const padCount = Math.max(0, PULSE_DISPLAY_COUNT - list.length);
  const maxMs = Math.max(400, ...list.map((p) => (p && p.ok && p.ms > 0 ? p.ms : 0)));
  const bars = [];
  for (let i = 0; i < padCount; i++) {
    bars.push('<span class="pbar" style="--bar-h:24%;" data-spark-kind="empty" data-spark-tip="暂无记录"></span>');
  }
  list.forEach((p, idx) => {
    const isLatest = idx === list.length - 1;
    const cls = p.ok ? 'pbar-ok' : (p.expired ? 'pbar-exp' : 'pbar-warn');
    const kind = p.ok ? 'ok' : (p.expired ? 'exp' : 'warn');
    const stText = p.ok ? '保活成功' : (p.expired ? '会话失效' : '请求异常');
    const msText = p.ms > 0 ? ` · ${p.ms}ms` : '';
    const tip = `${fmtLogTime({ ts: p.ts })} · ${stText}${msText}`;
    // 幂次缩放延迟柱高：既凸显慢请求尖峰，也避免单次超时把其余正常柱子压成小圆点
    let pct = 50;
    if (!p.ok) {
      pct = 92;
    } else if (p.ms > 0) {
      pct = Math.round(32 + Math.min(1, Math.pow(p.ms / maxMs, 0.35)) * 68);
    }
    bars.push(`<span class="pbar ${cls}${isLatest ? ' pbar-latest' : ''}" style="--bar-h:${pct}%;" data-spark-kind="${kind}" data-spark-tip="${escapeHtml(tip)}"></span>`);
  });
  return bars.join('');
}

// ---------- 渲染：顶部状态 & 页签 1（分站点实时保活总览） ----------
function isCompactSite(item) {
  return !item.site.enabled || item.tabCount === 0;
}

function renderOverviewCards(summaries, renderContent) {
  const grid = $('overviewGrid');
  // 在后台打开网站时保留原布局，切回设置页后再展示归位动画。
  if (document.hidden && grid.querySelector('[data-site-id]')) return;
  // 自动分组只改变呈现顺序，组内沿用已保存的站点顺序。
  const expanded = [];
  const compact = [];
  for (const item of summaries) (isCompactSite(item) ? compact : expanded).push(item);
  const items = expanded.concat(compact);
  const oldCards = new Map(Array.from(grid.children, el => [el.dataset.siteId, el]));
  const changed = items.length !== grid.childElementCount || items.some((item, i) => {
    const el = grid.children[i];
    return el.dataset.siteId !== item.site.id || el.classList.contains('is-compact') !== isCompactSite(item);
  });
  const before = new Map();
  if (changed && grid.offsetWidth && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const [id, el] of oldCards) before.set(id, el.getBoundingClientRect());
  }

  // 快速连续切换时，从当前画面衔接，先消除上次位移再测量目标位置。
  if (changed) {
    for (const animation of grid.getAnimations({ subtree: true })) {
      if (animation.id === 'site-reflow') animation.cancel();
    }
  }

  // 保留卡片外层，避免开关回调与存储通知连续刷新时打断归位动画。
  const cards = items.map(item => {
    const card = oldCards.get(item.site.id) || document.createElement('div');
    card.dataset.siteId = item.site.id;
    card.draggable = false;
    card.innerHTML = renderContent(item, card);
    if (recentlyRestoredSiteId && item.site.id === recentlyRestoredSiteId) {
      card.classList.add('is-restoring');
      setTimeout(() => card.classList.remove('is-restoring'), 520);
    }
    return card;
  });
  if (recentlyRestoredSiteId && items.some((x) => x.site.id === recentlyRestoredSiteId)) {
    recentlyRestoredSiteId = null;
  }
  if (!changed) return;
  grid.replaceChildren(...cards);

  // 按站点 ID 从旧位置平移到新位置，展开时逐步显示详情，避免拉伸文字。
  if (!before.size) return;
  const after = cards.map(card => card.getBoundingClientRect());
  cards.forEach((card, i) => {
    const from = before.get(card.dataset.siteId);
    if (!from) return;
    const to = after[i];
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (!dx && !dy && from.height === to.height) return;
    const start = { translate: `${dx}px ${dy}px`, opacity: 0.65 };
    const end = { translate: '0px 0px' };
    if (to.height > from.height) {
      start.clipPath = `inset(0 0 ${to.height - from.height}px round 14px)`;
      end.clipPath = 'inset(0 round 14px)';
    }
    card.animate([start, end], {
      id: 'site-reflow', duration: 360, easing: 'cubic-bezier(.22, .8, .3, 1)'
    });
  });
}

function renderHeaderAndOverview(data) {
  const { globalConfig, sites, siteSummaries, sniffer, dailyStats, notificationPermission, lastTickAt, nextAlarmAt, inQuietHours } = data;
  const sniffing = sniffer && sniffer.activeUntil > Date.now();
  const enabledSitesCount = sites.filter((s) => s.enabled).length;
  const openSitesCount = siteSummaries.filter((x) => x.tabCount > 0).length;
  const openEnabledItems = siteSummaries.filter((x) => x.site && x.site.enabled && x.tabCount > 0);
  const guardedSitesCount = openEnabledItems.filter((x) => !x.expired && x.failures === 0 && x.hasPermission !== false).length;

  const pill = $('statusPill');
  const pillText = $('statusPillText');
  pill.title = '';
  if (sniffing) {
    pillText.textContent = '接口探测中';
    pill.className = 'status-pill pill-scan';
  } else if (sites.length === 0 || enabledSitesCount === 0) {
    pillText.textContent = '全部已暂停';
    pill.className = 'status-pill pill-off';
  } else if (inQuietHours) {
    const ws = globalConfig.workStart || '08:30';
    const we = globalConfig.workEnd || '20:30';
    const day = new Date().getDay();
    const isWeekendQuiet = !!globalConfig.workWeekdaysOnly && (day === 0 || day === 6);
    pillText.textContent = isWeekendQuiet ? '静默时段 (非工作日)' : `静默时段 (${we}-${ws})`;
    pill.title = `守护时段：${globalConfig.workWeekdaysOnly ? '周一至周五 ' : '每日 '}${ws}–${we}`;
    pill.className = 'status-pill pill-quiet';
  } else if (guardedSitesCount === sites.length) {
    pillText.textContent = '全部守护中';
    pill.className = 'status-pill pill-on';
  } else if (guardedSitesCount > 0) {
    pillText.textContent = `守护中 (${guardedSitesCount}/${sites.length})`;
    pill.title = `已启用 ${enabledSitesCount}/${sites.length}，其中 ${guardedSitesCount} 个已打开站点正在正常守护`;
    pill.className = 'status-pill pill-on';
  } else if (openEnabledItems.length === 0) {
    pillText.textContent = '待命中';
    pill.title = `已启用 ${enabledSitesCount}/${sites.length}，当前无已打开的启用站点`;
    pill.className = 'status-pill pill-quiet';
  } else {
    pillText.textContent = `需关注 (${openEnabledItems.length})`;
    pill.title = `已打开的 ${openEnabledItems.length} 个启用站点存在失效、重试或待授权状态`;
    pill.className = 'status-pill pill-quiet';
  }

  // 域名未授权一键授权条
  const ungrantedItems = siteSummaries.filter((x) => x.hasPermission === false);
  const permBanner = $('permBanner');
  if (permBanner) {
    if (ungrantedItems.length > 0) {
      const names = ungrantedItems.map((x) => `「${x.site.name}」`).join('、');
      $('permBannerText').innerHTML = `🔐 检测到 <strong>${ungrantedItems.length} 个站点</strong>尚未授予浏览器访问权限（${escapeHtml(names)}），点击右侧按钮一键授权后即可正常保活。`;
      permBanner.classList.add('show');
    } else {
      permBanner.classList.remove('show');
    }
  }

  // 会话失效提醒条（仅统计已开启保活且当前已打开网页的站点）
  const expiredItems = siteSummaries.filter((x) => x.site && x.site.enabled && x.tabCount > 0 && x.expired);
  const expBanner = $('expiredBanner');
  if (expBanner) {
    if (expiredItems.length > 0) {
      const names = expiredItems.map((x) => `「${x.site.name}」`).join('、');
      $('expiredBannerText').innerHTML = `⚠️ 检测到 <strong>${expiredItems.length} 个已打开站点</strong>会话失效（${escapeHtml(names)}），请切换到对应标签页检查登录状态，重登录后将自动同步新 Token。`;
      expBanner.classList.add('show');
    } else {
      expBanner.classList.remove('show');
    }
  }

  $('btnEnableAll').disabled = sites.length === 0 || enabledSitesCount === sites.length;
  $('btnDisableAll').disabled = sites.length === 0 || enabledSitesCount === 0;

  // 页签 4 通知权限状态
  const permEl = $('notifPermStatus');
  if (permEl) {
    if (notificationPermission === 'granted') {
      permEl.textContent = 'Edge 扩展通知权限已允许（granted）';
      permEl.style.color = '#1F5C4B';
    } else if (notificationPermission === 'denied') {
      permEl.textContent = 'Edge 已禁用通知权限（denied），请到 Edge 设置开启';
      permEl.style.color = '#B83B3B';
    } else {
      permEl.textContent = `状态：${notificationPermission || '未知'}`;
      permEl.style.color = '#78716C';
    }
  }

  const openTabsTotal = siteSummaries.reduce((acc, s) => acc + s.tabCount, 0);
  const ovCnt = $('overviewSiteCountBadge');
  if (ovCnt) {
    if (sites.length === 0) {
      ovCnt.textContent = '0';
      ovCnt.className = 'section-count';
    } else {
      ovCnt.textContent = `${guardedSitesCount} 运行 / 共 ${sites.length}`;
      ovCnt.className = guardedSitesCount > 0 ? 'section-count is-active' : 'section-count';
    }
  }

  // 无框画廊式状态摘要（左侧大号守护比例锚点 + 右侧 3 项竖线指标）
  const warningItems = siteSummaries.filter((x) => x.site && x.site.enabled && x.tabCount > 0 && !x.expired && x.failures > 0);
  const pendingIds = new Set([
    ...ungrantedItems.map((x) => x.site.id),
    ...expiredItems.map((x) => x.site.id),
    ...warningItems.map((x) => x.site.id)
  ]);
  const pendingCount = pendingIds.size;

  const digestTitleEl = $('digestTitle');
  const digestSubEl = $('digestSub');
  if (digestTitleEl && digestSubEl) {
    const renderHeroCount = (num, total, haloCls, labelText, muted) => `
      <span class="digest-count-wrap">
        <span class="digest-num${muted ? ' is-muted' : ''}">${num}</span>
        <span class="digest-slash">/ ${total}</span>
      </span>
      <span class="digest-label-wrap">
        <span class="halo-dot ${haloCls}"></span>
        <span class="digest-label${muted ? ' is-muted' : ''}">${escapeHtml(labelText)}</span>
      </span>
    `;

    if (sniffing) {
      digestTitleEl.className = 'digest-title is-scan';
      digestTitleEl.innerHTML = `<span class="digest-label-wrap"><span class="halo-dot halo-terra"></span><span class="digest-label is-scan">接口探测中</span></span>`;
    } else if (sites.length === 0) {
      digestTitleEl.className = 'digest-title is-muted';
      digestTitleEl.innerHTML = `<span class="digest-label is-muted">尚未配置保活网站</span>`;
    } else if (enabledSitesCount === 0) {
      digestTitleEl.className = 'digest-title is-muted';
      digestTitleEl.innerHTML = renderHeroCount(0, sites.length, 'halo-muted', '全部已暂停', true);
    } else if (inQuietHours) {
      digestTitleEl.className = 'digest-title is-muted';
      digestTitleEl.innerHTML = renderHeroCount(0, sites.length, 'halo-muted', '静默时段暂停守护', true);
    } else if (guardedSitesCount > 0) {
      digestTitleEl.className = 'digest-title';
      digestTitleEl.innerHTML = renderHeroCount(guardedSitesCount, sites.length, 'halo-sage', '个网站守护中', false);
    } else if (openEnabledItems.length === 0) {
      digestTitleEl.className = 'digest-title is-muted';
      digestTitleEl.innerHTML = renderHeroCount(0, sites.length, 'halo-muted', '当前待命中', true);
    } else {
      digestTitleEl.className = 'digest-title is-muted';
      digestTitleEl.innerHTML = renderHeroCount(0, sites.length, expiredItems.length > 0 ? 'halo-brick' : 'halo-terra', '已打开站点需关注', true);
    }

    const subParts = [];
    if (globalConfig.workHoursEnabled) {
      const ws = globalConfig.workStart || '08:30';
      const we = globalConfig.workEnd || '20:30';
      const prefix = globalConfig.workWeekdaysOnly ? '工作日' : '每日';
      subParts.push(`${prefix} ${ws}–${we}`);
    }
    if (sites.length > 0) {
      subParts.push(`已启用 ${enabledSitesCount} 站`);
      subParts.push(
        openTabsTotal > 0
          ? `已打开 ${openSitesCount} 站 · ${openTabsTotal} 页签`
          : '尚未打开已启用站点网页'
      );
    } else {
      subParts.push('点击下方「+ 新增保活网站」开始守护');
    }
    digestSubEl.textContent = subParts.join(' · ');
  }

  const okCnt = (dailyStats && dailyStats.success) || 0;
  const failCnt = (dailyStats && dailyStats.fail) || 0;
  const totalCnt = okCnt + failCnt;
  $('sumToday').innerHTML = `${okCnt}<span class="digest-unit">次</span>`;
  $('sumRate').textContent = totalCnt > 0 ? `${Math.round((okCnt / totalCnt) * 100)}%` : '--';

  const pendingEl = $('sumPending');
  const pendingWrap = $('digestPendingWrap');
  if (pendingEl) {
    pendingEl.textContent = String(pendingCount);
    if (expiredItems.length > 0) {
      pendingEl.className = 'digest-v brick';
    } else if (pendingCount > 0) {
      pendingEl.className = 'digest-v terra';
    } else {
      pendingEl.className = 'digest-v pending-zero';
    }
  }
  if (pendingWrap) {
    const reasons = [];
    if (expiredItems.length > 0) reasons.push(`会话失效 ${expiredItems.length}`);
    if (warningItems.length > 0) reasons.push(`异常重试 ${warningItems.length}`);
    if (ungrantedItems.length > 0) reasons.push(`待授权 ${ungrantedItems.length}`);
    pendingWrap.title = reasons.length > 0 ? `需关注站点：${reasons.join('、')}` : '当前无待处理站点';
  }

  // 各网站专属实时保活总览卡片（空态展示暖纸欢迎引导卡，支持向导添加与导入配置双入口）
  if (siteSummaries.length === 0) {
    $('overviewGrid').innerHTML = `
      <div class="empty-welcome-card">
        <div class="empty-welcome-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        </div>
        <h3 class="empty-welcome-title">30 秒守护你的第一个工作系统</h3>
        <p class="empty-welcome-desc">
          离开 ERP、OA 或管理后台太久总被踢下线？选一个已打开的网页，常在线会自动寻找安全只读接口，在后台静默续期，不刷新页面也不打断填写中的表单。
        </p>
        <div class="empty-welcome-actions">
          <button type="button" class="primary" data-empty-action="wizard">+ 向导添加第一个网站</button>
          <button type="button" data-empty-action="import">导入同事分享的配置 (JSON)</button>
        </div>
        <div class="empty-welcome-steps">
          <div class="empty-step-box">
            <div class="empty-step-head"><span class="empty-step-num">01</span><span>选已开网页</span></div>
            <div class="empty-step-text">点选当前已打开标签页，仅对该域名按需授权</div>
          </div>
          <div class="empty-step-box">
            <div class="empty-step-head"><span class="empty-step-num">02</span><span>自动找接口</span></div>
            <div class="empty-step-text">在网页点一下头像或消息，自动筛出安全只读接口</div>
          </div>
          <div class="empty-step-box">
            <div class="empty-step-head"><span class="empty-step-num">03</span><span>选节奏守护</span></div>
            <div class="empty-step-text">选一档办公节奏即可启用，Token 变化自动同步</div>
          </div>
        </div>
      </div>
    `;
  } else {
    renderOverviewCards(siteSummaries, (item, card) => {
      const s = item.site;
      let haloClass = 'halo-muted';
      let cardStateClass = 'state-unopened';
      let tagClass = 'soft-tag-stone';
      let tagText = '未打开';

      if (!s.enabled) {
        haloClass = 'halo-muted';
        cardStateClass = 'state-paused';
        tagClass = 'soft-tag-stone';
        tagText = item.tabCount > 0 ? `已暂停 · ${item.tabCount} 页签` : '已暂停';
      } else if (item.tabCount === 0) {
        haloClass = 'halo-muted';
        cardStateClass = 'state-unopened';
        tagClass = 'soft-tag-stone';
        tagText = '未打开';
      } else if (item.expired) {
        haloClass = 'halo-brick';
        cardStateClass = 'state-expired';
        tagClass = 'soft-tag-brick';
        tagText = '会话失效';
      } else if (item.failures > 0) {
        haloClass = 'halo-terra';
        cardStateClass = 'state-warning';
        tagClass = 'soft-tag-terra';
        tagText = `异常重试 (${item.failures})`;
      } else if (inQuietHours) {
        haloClass = 'halo-muted';
        cardStateClass = 'state-quiet';
        tagClass = 'soft-tag-stone';
        tagText = `静默时段 · ${item.tabCount} 页签`;
      } else {
        haloClass = 'halo-sage';
        cardStateClass = 'state-active';
        tagClass = 'soft-tag-sage';
        tagText = `${item.tabCount} 页签守护中`;
      }
      const tagHtml = `<span class="soft-tag ${tagClass}"><span class="halo-dot ${haloClass}"></span>${escapeHtml(tagText)}</span>`;

      const fastTag = s.intervalMin <= 2
        ? '<span class="soft-tag soft-tag-terra" title="保活间隔 ≤2 分钟，验证完建议改回 10~15 分钟">测试高频</span>'
        : '';
      const permTag = item.hasPermission === false
        ? `<button class="soft-tag soft-tag-terra soft-tag-btn" data-ov-grant="${escapeHtml(s.id)}" title="点击授予浏览器访问该域名的权限">待授权 · 点击允许</button>`
        : '';

      const sTotal = (item.dailySuccess || 0) + (item.dailyFail || 0);
      const sRate = sTotal > 0 ? `${Math.round((item.dailySuccess / sTotal) * 100)}%` : '--';
      const sLatency = item.lastLatencyMs > 0 ? `${item.lastLatencyMs}ms` : '--';
      const nextText = estimateNextPingText(item, globalConfig, lastTickAt, nextAlarmAt, !!inQuietHours);
      const envTagHtml = renderEnvTagHtml(s.envTag);

      const safeSiteDisplay = sanitizeUrlUnified(s.siteUrl || s.domain, { mode: 'display' }) || s.domain;
      const fullSubTitle = `${safeSiteDisplay} · 闲置 ${s.idleMin}分钟 / 间隔 ${s.intervalMin}分钟 · 上次操作：${fmtAgo(item.lastActivity)} · 最近续期：${fmtAgo(item.lastSuccess)}`;
      const isCompact = isCompactSite(item);
      const openDisabledAttr = !s.siteUrl && item.tabCount === 0
        ? 'disabled title="通配符域名无固定入口地址"'
        : `title="${item.tabCount > 0 ? '切换到已打开的页签' : `打开 ${escapeHtml(safeSiteDisplay)}`}"`;

      card.className = `site-bento-card ${cardStateClass}${isCompact ? ' is-compact' : ''}`;
      if (isCompact) {
        const compactTitle = `${s.name} · ${fullSubTitle}`;
        return `<div class="compact-row">
            <div class="compact-identity" data-sub-site="${escapeHtml(s.id)}" title="${escapeHtml(compactTitle)}">
              ${renderFaviconHtml(s, { cachedFavIconUrl: item.favIconUrl })}
              <span class="compact-name">${escapeHtml(s.name)}</span>
              ${envTagHtml}
              ${tagHtml}
              ${permTag}
              ${fastTag}
            </div>
            <div class="compact-actions">
              <div class="action-capsule action-capsule-compact">
                <button class="cap-btn" data-ov-open="${escapeHtml(s.id)}" ${openDisabledAttr}><svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>打开</button>
                <span class="cap-vsep" aria-hidden="true"></span>
                <button class="cap-btn cap-btn-icon" data-ov-sniff="${escapeHtml(s.id)}" title="探测只读接口" aria-label="探测 ${escapeHtml(s.name)}"><svg class="ic ic-xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49"/></svg></button>
                <button class="cap-btn cap-btn-icon" data-ov-logs="${escapeHtml(s.id)}" title="查看日志" aria-label="查看 ${escapeHtml(s.name)} 日志"><svg class="ic ic-xs" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></button>
                <button class="cap-btn cap-btn-icon" data-ov-edit="${escapeHtml(s.id)}" title="编辑设置" aria-label="编辑 ${escapeHtml(s.name)}"><svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
              </div>
              <label class="ios-switch is-compact" title="${s.enabled ? '点击暂停该网站保活' : '点击开启该网站保活'}">
                <input type="checkbox" data-ov-switch="${escapeHtml(s.id)}" ${s.enabled ? 'checked' : ''} aria-label="${escapeHtml(s.name)}保活开关" />
                <span class="ios-track"></span>
              </label>
            </div>
          </div>`;
      }

      return `<div class="site-bento-head">
          <div class="site-bento-identity">
            ${renderFaviconHtml(s, { cachedFavIconUrl: item.favIconUrl })}
            <div class="site-bento-titles">
              <div class="site-bento-top">
                <span class="site-bento-name">${escapeHtml(s.name)}</span>
                ${envTagHtml}
                ${tagHtml}
                ${permTag}
                ${fastTag}
              </div>
              <div class="site-domain-line" data-sub-site="${escapeHtml(s.id)}" title="${escapeHtml(fullSubTitle)}">
                <span class="site-domain-url">${escapeHtml(safeSiteDisplay)}</span>
                <span class="site-domain-meta">· 闲置 ${s.idleMin}m / 间隔 ${s.intervalMin}m</span>
              </div>
            </div>
          </div>

          <!-- 开启/暂停开关在卡片右上角 -->
          <label class="ios-switch" title="${s.enabled ? '点击暂停该网站保活' : '点击开启该网站保活'}">
            <input type="checkbox" data-ov-switch="${escapeHtml(s.id)}" ${s.enabled ? 'checked' : ''} />
            <span class="ios-track"></span>
            <span class="ios-label">${s.enabled ? '开启' : '暂停'}</span>
          </label>
        </div>

        <div class="site-metrics">
          <div class="sm-item">
            <div class="sm-k">今日续期</div>
            <div class="sm-v sage">${item.dailySuccess || 0} 次</div>
          </div>
          <div class="sm-item">
            <div class="sm-k">成功率</div>
            <div class="sm-v">${sRate}</div>
          </div>
          <div class="sm-item">
            <div class="sm-k">最近续期</div>
            <div class="sm-v" data-ago-site="${escapeHtml(s.id)}" title="${item.lastSuccess ? `最近续期：${fmtAgo(item.lastSuccess)}` : '暂无续期记录'}">${escapeHtml(fmtAgo(item.lastSuccess))}</div>
          </div>
          <div class="sm-item">
            <div class="sm-k">最近耗时</div>
            <div class="sm-v">${sLatency}</div>
          </div>
          <div class="sm-item">
            <div class="sm-k">下次预计</div>
            <div class="sm-v" data-countdown-site="${escapeHtml(s.id)}">${escapeHtml(nextText)}</div>
          </div>
        </div>

        <div class="site-bento-foot">
          <div class="pulse-inline">
            <span class="pulse-label">近 ${PULSE_DISPLAY_COUNT} 次</span>
            <div class="pulse-bars">${renderPulseBarsHtml(item.recentPulses)}</div>
          </div>
          <div class="action-capsule">
            <button class="cap-btn" data-ov-open="${escapeHtml(s.id)}" ${openDisabledAttr}><svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>打开</button>
            <span class="cap-sep">·</span>
            <button class="cap-btn" data-ov-sniff="${escapeHtml(s.id)}"><svg class="ic ic-xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49"/></svg>探测</button>
            <span class="cap-sep">·</span>
            <button class="cap-btn" data-ov-logs="${escapeHtml(s.id)}"><svg class="ic ic-xs" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>日志</button>
            <span class="cap-sep">·</span>
            <button class="cap-btn" data-ov-edit="${escapeHtml(s.id)}"><svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>编辑</button>
          </div>
        </div>`;
    });
  }

  // 底部 Edge 休眠白名单快捷复制
  const copyButtons = [
    { label: 'edge://settings/system', val: 'edge://settings/system' },
    { label: 'edge://discards', val: 'edge://discards' },
    ...sites.map((s) => ({ label: s.domain, val: s.domain }))
  ];
  $('copyHelpers').innerHTML = copyButtons
    .map((b) => `<button class="copy-pill" data-copy="${escapeHtml(b.val)}">${escapeHtml(b.label)}</button>`)
    .join('');
}

// 每秒仅刷新倒计时与相对时间文本，不重绘整张卡片（零闪烁）
function tickOverviewCountdowns() {
  if (!currentData || document.hidden) return;
  const panel = $('panel-overview');
  if (!panel || !panel.classList.contains('active')) return;
  const { siteSummaries, globalConfig, lastTickAt, nextAlarmAt, inQuietHours } = currentData;
  for (const item of siteSummaries) {
    const el = panel.querySelector(`[data-countdown-site="${CSS.escape(item.site.id)}"]`);
    if (el) {
      el.textContent = estimateNextPingText(item, globalConfig, lastTickAt, nextAlarmAt, !!inQuietHours);
    }
    const agoEl = panel.querySelector(`[data-ago-site="${CSS.escape(item.site.id)}"]`);
    if (agoEl) {
      const agoText = fmtAgo(item.lastSuccess);
      agoEl.textContent = agoText;
      agoEl.title = item.lastSuccess ? `最近续期：${agoText}` : '暂无续期记录';
    }
    const subEl = panel.querySelector(`[data-sub-site="${CSS.escape(item.site.id)}"]`);
    if (subEl) {
      const s = item.site;
      const isCompact = isCompactSite(item);
      const safeSiteDisplay = sanitizeUrlUnified(s.siteUrl || s.domain, { mode: 'display' }) || s.domain;
      const base = `${safeSiteDisplay} · 闲置 ${s.idleMin}分钟 / 间隔 ${s.intervalMin}分钟 · 上次操作：${fmtAgo(item.lastActivity)} · 最近续期：${fmtAgo(item.lastSuccess)}`;
      subEl.title = isCompact ? `${s.name} · ${base}` : base;
    }
  }
}

// ---------- 渲染：页签 2（网站与接口管理） ----------
function siteParamsSnapshot(site) {
  return JSON.stringify([site.endpointPath || '', site.postBody || '', site.customHeaders || '', site.contentType || '']);
}

function populateSiteForm(site, isNew = false) {
  editingSiteId = site.id;
  isNewDraftSite = isNew;
  siteFormDirty = false;
  loadedSiteSnapshot = siteParamsSnapshot(site);
  dismissedSyncAt = 0;

  $('siteEditorTitle').textContent = isNew ? '新增保活网站（未保存）' : (site.name || '未命名网站');
  updateEditorFavicon(site, isNew ? '' : getCachedFavIconForSite(site.id));
  $('btnDeleteSite').disabled = isNew;
  $('btnGoSniffSite').disabled = isNew;
  $('tokenSyncBanner').classList.remove('show');

  $('sName').value = site.name || '';
  $('sEnvTag').value = site.envTag || '';
  $('sDomain').value = site.siteUrl || site.domain || '';
  $('sEnabled').checked = site.enabled !== false;
  $('sPokeFrontend').checked = site.pokeFrontend !== false;
  $('sAutoSyncToken').checked = site.autoSyncToken !== false;
  $('sIdleMin').value = site.idleMin ?? 8;
  $('sIntervalMin').value = site.intervalMin ?? 10;
  $('sNotifyMode').value = site.notifyMode || 'inherit';
  $('sMethod').value = (site.method || 'GET').toUpperCase();
  $('sContentType').value = site.contentType || 'application/json; charset=UTF-8';
  $('sEndpoint').value = site.endpointPath || '/';
  $('sPostBody').value = site.postBody ?? '{}';
  $('sCustomHeaders').value = site.customHeaders || '';
  $('sExpiredKeywords').value = site.expiredKeywords || '';
  $('sSuccessKeywords').value = site.successKeywords || '';
  $('siteTestResult').style.display = 'none';
  $('sAdvancedBox').open = false;

  toggleSitePostFields();
  checkSiteIntervalWarn();
  syncSiteEnabledSwitchUI();
  updateAdvSummary();
  updateDirtyUI();
}

function checkTokenSyncBanner(data) {
  if (isNewDraftSite || !editingSiteId || !data) return;
  const summary = data.siteSummaries.find((x) => x.site.id === editingSiteId);
  if (!summary) return;

  const freshSnap = siteParamsSnapshot(summary.site);
  const syncAt = summary.lastTokenSyncAt || 0;
  if (freshSnap !== loadedSiteSnapshot && syncAt > dismissedSyncAt) {
    $('tokenSyncText').textContent = `后台已于 ${fmtLogTime({ ts: syncAt })} 自动同步「${summary.site.name}」的最新 Token / 请求体参数。`;
    $('tokenSyncBanner').classList.add('show');
  } else {
    $('tokenSyncBanner').classList.remove('show');
  }
}

function readSiteForm() {
  const name = $('sName').value.trim();
  const parsedAddr = parseSiteAddress($('sDomain').value);
  const domain = parsedAddr.domain;
  const siteUrl = parsedAddr.siteUrl;
  const endpointPath = $('sEndpoint').value.trim();
  const customHeaders = $('sCustomHeaders').value.trim();

  if (!name) throw new Error('请填写网站自定义显示名（如：公司 ERP、OA 系统）');
  if (!domain) throw new Error('请填写网站地址或域名（如：https://erp.example.com/home）');
  if (!endpointPath) throw new Error('请填写保活接口路径（如：/api/heartbeat）');
  if (customHeaders) {
    try {
      const parsed = JSON.parse(customHeaders);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('附加请求头必须是 JSON 对象');
      }
    } catch (e) {
      throw new Error(`附加请求头 JSON 格式有误：${e.message}`);
    }
  }

  return {
    id: editingSiteId || `site_${Date.now()}`,
    name,
    envTag: $('sEnvTag').value.trim().slice(0, 12),
    domain,
    siteUrl,
    enabled: $('sEnabled').checked,
    pokeFrontend: $('sPokeFrontend').checked,
    autoSyncToken: $('sAutoSyncToken').checked,
    idleMin: Math.max(1, Math.min(120, Number($('sIdleMin').value) || 8)),
    intervalMin: Math.max(1, Math.min(120, Number($('sIntervalMin').value) || 10)),
    notifyMode: $('sNotifyMode').value || 'inherit',
    method: $('sMethod').value,
    contentType: $('sContentType').value.trim() || 'application/json; charset=UTF-8',
    endpointPath,
    postBody: $('sPostBody').value,
    customHeaders,
    expiredKeywords: $('sExpiredKeywords').value.trim(),
    successKeywords: $('sSuccessKeywords').value.trim()
  };
}

function renderSiteSidebar(sites, forceRepopulate = false) {
  if (!isNewDraftSite && (!editingSiteId || !sites.some((s) => s.id === editingSiteId))) {
    if (sites.length > 0) {
      populateSiteForm(sites[0], false);
    } else {
      startCreateNewSite(true);
    }
  } else if (forceRepopulate && !isNewDraftSite) {
    const found = sites.find((s) => s.id === editingSiteId);
    if (found) populateSiteForm(found, false);
  }

  $('siteNavList').innerHTML = sites.map((s) => {
    const active = !isNewDraftSite && s.id === editingSiteId;
    const favHtml = renderFaviconHtml(s, {
      sizeClass: 'fav-sm',
      cachedFavIconUrl: getCachedFavIconForSite(s.id),
      statusDot: s.enabled ? 'dot-on' : 'dot-off'
    });
    return `<div class="site-nav-item ${active ? 'active' : ''}" draggable="true" data-pick-site="${escapeHtml(s.id)}" role="button" tabindex="0" title="点击编辑 · 按住拖动可调整顺序">
      ${favHtml}
      <div class="site-nav-main">
        <div class="site-nav-name">
          <span class="site-nav-name-text">${escapeHtml(s.name)}</span>
          ${renderEnvTagHtml(s.envTag)}
        </div>
        <div class="site-nav-dom">${escapeHtml(s.domain)}</div>
      </div>
    </div>`;
  }).join('');
}

function startCreateNewSite(skipDirtyCheck = false) {
  if (!skipDirtyCheck && !confirmDiscardIfDirty()) return;
  populateSiteForm({
    id: `site_${Date.now()}`,
    name: '',
    envTag: '',
    domain: '',
    siteUrl: '',
    enabled: true,
    pokeFrontend: true,
    autoSyncToken: true,
    idleMin: 8,
    intervalMin: 10,
    notifyMode: 'inherit',
    method: 'GET',
    contentType: 'application/json; charset=UTF-8',
    endpointPath: '/',
    postBody: '{}',
    customHeaders: '',
    expiredKeywords: '',
    successKeywords: ''
  }, true);
  if (currentData) renderSiteSidebar(currentData.sites, false);
  $('sName').focus();
}

// ---------- 渲染：页签 3（单站点接口自动探测） ----------
function renderSniffer(data) {
  const { sites, sniffer } = data;
  const remaining = sniffer ? Math.max(0, Math.ceil((sniffer.activeUntil - Date.now()) / 1000)) : 0;

  if (!snifferViewSiteId || !sites.some((s) => s.id === snifferViewSiteId)) {
    snifferViewSiteId = (sniffer && sniffer.targetSiteId && sites.some((s) => s.id === sniffer.targetSiteId))
      ? sniffer.targetSiteId
      : (sites[0] ? sites[0].id : '');
  }

  const sel = $('snifferSiteSelect');
  sel.innerHTML = sites.length === 0
    ? '<option value="">请先添加网站</option>'
    : sites.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.domain)})</option>`).join('');
  sel.value = snifferViewSiteId || '';

  const allList = (sniffer && sniffer.candidatesBySite && sniffer.candidatesBySite[snifferViewSiteId]) || [];

  const timerEl = $('snifferTimer');
  if (remaining > 0) {
    const activeTarget = sites.find((s) => s.id === sniffer.targetSiteId);
    const activeName = activeTarget
      ? activeTarget.name
      : (sniffer.targetSiteId === WIZARD_SNIFF_KEY && sniffer.draftDomain ? `向导：${sniffer.draftDomain}` : '目标站点');
    timerEl.textContent = `正在探测「${activeName}」，剩余 ${remaining} 秒...`;
    timerEl.style.color = '#C26D3A';
    $('btnStartSniff').disabled = true;
    $('btnStopSniff').disabled = false;
    startSniffCountdown();
  } else {
    timerEl.textContent = '未开启探测';
    timerEl.style.color = '#78716C';
    $('btnStartSniff').disabled = sites.length === 0;
    $('btnStopSniff').disabled = true;
    stopSniffCountdown();
  }

  const hideRisky = $('chkHideRisky').checked;
  const visible = allList
    .map((item, origIdx) => ({ item, origIdx }))
    .filter(({ item }) => !hideRisky || item.level !== 'risky');

  const container = $('candidatesContainer');
  if (visible.length === 0) {
    container.innerHTML = allList.length > 0
      ? '<div class="muted" style="margin-top:6px;">该网站捕获的均为疑似写操作接口，已被安全过滤。可取消勾选「隐藏疑似写操作」查看，或在该网站点击只读功能重试。</div>'
      : '<div class="muted" style="margin-top:6px;">该网站尚未捕获到接口记录。选择此网站点击「开始探测」后，去该网站页面点一下头像/消息通知即可实时出现。</div>';
    return;
  }

  container.innerHTML = visible.map(({ item: c, origIdx }) => {
    const tagClass = c.level === 'recommended' ? 'tag-recommended' : (c.level === 'risky' ? 'tag-risky' : 'tag-neutral');
    const bodyPreview = c.body
      ? `<div class="cand-meta">Payload: ${escapeHtml(c.body.slice(0, 320))}${c.body.length > 320 ? '...' : ''}</div>`
      : '';
    const hdrPreview = c.capturedHeaders
      ? `<div class="cand-meta">捕获自定义头: ${escapeHtml(c.capturedHeaders.slice(0, 260))}</div>`
      : '';
    return `<div class="candidate ${escapeHtml(c.level || 'neutral')}">
      <div class="cand-top">
        <div>
          <span class="tag ${tagClass}">${escapeHtml(c.tag || '候选')}</span>
          <span class="tag tag-method">${escapeHtml(c.method)}</span>
          <span class="muted">HTTP ${escapeHtml(c.statusCode)} · 命中 ${escapeHtml(c.hits)} 次 · ${escapeHtml(new URL(c.origin).host)}</span>
        </div>
        <div class="btn-row">
          <button class="sm" data-action="test-cand" data-idx="${origIdx}">测试</button>
          <button class="sm primary" data-action="adopt-cand" data-idx="${origIdx}">一键采用到此网站</button>
        </div>
      </div>
      <div class="cand-path">${escapeHtml(c.pathWithQuery)}</div>
      ${bodyPreview}
      ${hdrPreview}
    </div>`;
  }).join('');
}

// ---------- 渲染：页签 4（全局策略） ----------
function updateWorkHoursUI() {
  const on = $('gWorkHoursEnabled') && $('gWorkHoursEnabled').checked;
  const ctrl = $('workHoursControls');
  if (ctrl) ctrl.classList.toggle('disabled', !on);
}

function fillGlobalForm(g) {
  $('gProtectDiscard').checked = g.autoProtectDiscard !== false;
  $('gNotifySuccess').checked = g.notifyOnSuccess !== false;
  $('gNotifyExpired').checked = g.notifyOnExpired !== false;
  $('gWorkHoursEnabled').checked = !!g.workHoursEnabled;
  $('gWorkStart').value = g.workStart || '08:30';
  $('gWorkEnd').value = g.workEnd || '20:30';
  $('gWorkWeekdaysOnly').checked = !!g.workWeekdaysOnly;
  updateWorkHoursUI();
  $('gTimeoutSec').value = g.timeoutSec ?? 15;
  $('gRetryMin').value = g.retryMin ?? 2;
  $('gMaxFailures').value = g.maxFailures ?? 3;
  $('gLongRetryMin').value = g.longRetryMin ?? 10;
  $('gLogRetentionDays').value = g.logRetentionDays ?? 7;
  $('gExpiredKeywords').value = g.expiredKeywords || '';
}

const exportSelectedSiteIds = new Set();
const exportKnownSiteIds = new Set();

function updateExportPickerSummary() {
  const sites = (currentData && currentData.sites) || [];
  const total = sites.length;
  const selected = sites.filter((s) => exportSelectedSiteIds.has(s.id)).length;
  const pill = $('exportSelectedCount');
  if (pill) {
    pill.textContent = `已选 ${selected} / ${total}`;
    pill.classList.toggle('is-empty', selected === 0);
  }
  const btn = $('btnExportAll');
  if (btn) {
    btn.disabled = selected === 0;
    if (selected === 0) {
      btn.textContent = '请先勾选网站';
    } else if (selected === total) {
      btn.textContent = `导出全部配置 (${total} 个网站)`;
    } else {
      btn.textContent = `导出所选配置 (${selected}/${total} 个网站)`;
    }
  }
}

function renderExportSitePicker(data) {
  const listEl = $('exportSiteList');
  if (!listEl) return;
  const sites = (data && data.sites) || [];
  const favMap = new Map(((data && data.siteSummaries) || []).map((x) => [x.site.id, x.favIconUrl || '']));
  const currentIds = new Set(sites.map((s) => s.id));

  // 清理已删除站点，新增站点默认勾选
  for (const id of Array.from(exportSelectedSiteIds)) {
    if (!currentIds.has(id)) exportSelectedSiteIds.delete(id);
  }
  for (const id of Array.from(exportKnownSiteIds)) {
    if (!currentIds.has(id)) exportKnownSiteIds.delete(id);
  }
  for (const s of sites) {
    if (!exportKnownSiteIds.has(s.id)) {
      exportKnownSiteIds.add(s.id);
      exportSelectedSiteIds.add(s.id);
    }
  }

  if (sites.length === 0) {
    listEl.innerHTML = '<div class="muted">暂无可导出的网站。</div>';
    updateExportPickerSummary();
    return;
  }

  listEl.innerHTML = sites.map((s) => {
    const checked = exportSelectedSiteIds.has(s.id);
    const favHtml = renderFaviconHtml(s, { sizeClass: 'sm', cachedFavIconUrl: favMap.get(s.id) || '' });
    const envHtml = renderEnvTagHtml(s.envTag);
    const pausedHtml = !s.enabled ? '<span class="export-site-paused">已暂停</span>' : '';
    return `<label class="export-site-item ${checked ? 'is-checked' : ''}" data-export-row="${escapeHtml(s.id)}">
      <input type="checkbox" data-export-site="${escapeHtml(s.id)}" ${checked ? 'checked' : ''} />
      ${favHtml}
      <div class="export-site-info">
        <div class="export-site-name-row">
          <span class="export-site-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</span>
          ${envHtml}
          ${pausedHtml}
        </div>
        <div class="export-site-domain" title="${escapeHtml(sanitizeUrlUnified(s.siteUrl || s.domain, { mode: 'display' }) || s.domain)}">${escapeHtml(s.domain)}</div>
      </div>
    </label>`;
  }).join('');

  updateExportPickerSummary();
}

// ---------- 渲染：页签 5（分站点独立日志） ----------
function getSelectedLogs(data) {
  if (!data) return [];
  if (selectedLogSiteId === '__system__') return data.systemLogs || [];
  return (data.logsBySite && data.logsBySite[selectedLogSiteId]) || [];
}

function renderLogsTab(data) {
  const { siteSummaries, systemLogs } = data;

  const validIds = new Set(siteSummaries.map((s) => s.site.id));
  validIds.add('__system__');
  if (!selectedLogSiteId || !validIds.has(selectedLogSiteId)) {
    selectedLogSiteId = siteSummaries[0] ? siteSummaries[0].site.id : '__system__';
  }

  const pillsHtml = siteSummaries.map((item) => {
    const active = selectedLogSiteId === item.site.id;
    return `<button class="log-site-pill ${active ? 'active' : ''}" data-log-site="${escapeHtml(item.site.id)}">${escapeHtml(item.site.name)} (${item.logCount})</button>`;
  }).join('');
  const sysActive = selectedLogSiteId === '__system__';
  $('logSitePills').innerHTML = pillsHtml +
    `<button class="log-site-pill ${sysActive ? 'active' : ''}" data-log-site="__system__">系统日志 (${(systemLogs || []).length})</button>`;

  const kw = ($('logSearch').value || '').trim().toLowerCase();
  const filtered = getSelectedLogs(data).filter((l) => {
    if (currentLogFilter !== 'ALL' && l.level !== currentLogFilter) return false;
    if (kw) {
      return `${l.time} ${l.host} ${l.level} ${l.message}`.toLowerCase().includes(kw);
    }
    return true;
  });

  $('logsBox').innerHTML = filtered.length === 0
    ? '<div class="muted">当前网站在此筛选条件下暂无日志。</div>'
    : filtered.map((l) => {
        const hostPart = l.host ? `[${escapeHtml(l.host)}] ` : '';
        return `<div class="log-${escapeHtml(l.level)}">[${escapeHtml(fmtLogTime(l))}] ${hostPart}[${escapeHtml(l.level)}] ${escapeHtml(l.message)}</div>`;
      }).join('');
}

// ---------- 总加载 ----------
async function loadAll(initForms = false) {
  const data = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  if (!initForms && (isDraggingCard || isDraggingSidebar)) return;
  currentData = data;
  renderHeaderAndOverview(data);
  renderSiteSidebar(data.sites, initForms);
  checkTokenSyncBanner(data);
  renderSniffer(data);
  if (initForms) {
    fillGlobalForm(data.globalConfig);
  }
  renderExportSitePicker(data);
  renderLogsTab(data);
  if (typeof syncWizardLiveSniffer === 'function') {
    syncWizardLiveSniffer(data);
  }
  // 徽章数字变动可能改变页签宽度，轻量校准滑动指示器
  requestAnimationFrame(() => updateTabSlider(false));
}

function startSniffCountdown() {
  if (sniffCountdownTimer) return;
  sniffCountdownTimer = setInterval(() => {
    if (currentData) renderSniffer(currentData);
  }, 1000);
}

function stopSniffCountdown() {
  if (sniffCountdownTimer) {
    clearInterval(sniffCountdownTimer);
    sniffCountdownTimer = null;
  }
}

async function runEndpointTest(boxId, siteCfg, origin) {
  showTestBox(boxId, true, `正在使用「${siteCfg.name}」的当前登录态发起测试请求...`);
  const resp = await chrome.runtime.sendMessage({
    type: 'TEST_ENDPOINT',
    siteCfg,
    origin
  });
  if (!resp || !resp.ok) {
    showTestBox(boxId, false, `测试失败：${(resp && resp.error) || '未知错误'}`);
    return;
  }
  const r = resp.result;
  const statusLine = r.expiredReason
    ? `⚠️ 疑似会话失效：${r.expiredReason}`
    : (r.ok
      ? (r.verificationMode === 'whitelist'
        ? '✅ 请求成功（已通过成功白名单校验）'
        : '✅ 请求成功（未命中登录失效特征，建议配置成功白名单以防假 200）')
      : `⚠️ 异常状态码 HTTP ${r.status}`);
  showTestBox(boxId, r.ok && !r.expiredReason, [
    statusLine,
    `目标 URL：${r.method} ${sanitizeUrlUnified(r.targetUrl, { mode: 'display' })}`,
    `HTTP 状态：${r.status} ｜ 耗时：${r.elapsed}ms${r.redirected ? ` ｜ 重定向至：${sanitizeUrlUnified(r.finalUrl, { mode: 'display' })}` : ''}`,
    `响应预览：${r.preview || '(空响应体)'}`
  ].join('\n'));
}

// ---------- 概览页全部开启 / 全部暂停 / 立即保活 ----------
$('btnEnableAll').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'SET_ALL_SITES_ENABLED', enabled: true });
  await loadAll(false);
  if (!isNewDraftSite && !siteFormDirty && currentData) {
    const s = currentData.sites.find((x) => x.id === editingSiteId);
    if (s) {
      $('sEnabled').checked = s.enabled;
      syncSiteEnabledSwitchUI();
    }
  }
  setToast('已全部开启保活', 'ok');
});

$('btnDisableAll').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'SET_ALL_SITES_ENABLED', enabled: false });
  await loadAll(false);
  if (!isNewDraftSite && !siteFormDirty && currentData) {
    const s = currentData.sites.find((x) => x.id === editingSiteId);
    if (s) {
      $('sEnabled').checked = s.enabled;
      syncSiteEnabledSwitchUI();
    }
  }
  setToast('已全部暂停保活', 'ok');
});

$('btnManualAll').addEventListener('click', async () => {
  const btn = $('btnManualAll');
  const label = btn.querySelector('span');
  btn.disabled = true;
  if (label) label.textContent = '执行中...';
  const resp = await chrome.runtime.sendMessage({ type: 'MANUAL_PING' }).catch(() => null);
  btn.disabled = false;
  if (label) label.textContent = '全部手动保活';
  await loadAll(false);
  const fb = formatManualPingFeedback(resp);
  setToast(fb.text, fb.type);
});

// #11 主题切换（auto -> light -> dark）
$('btnThemeToggle').addEventListener('click', async () => {
  const order = ['auto', 'light', 'dark'];
  const next = order[(order.indexOf(currentThemeMode) + 1) % order.length];
  applyThemeMode(next);
  try { localStorage.setItem('kd_uiTheme', next); } catch { /* ignore */ }
  await chrome.storage.local.set({ uiTheme: next }).catch(() => {});
  const nameMap = { auto: '跟随系统', light: '暖纸浅色', dark: '暖曜石深色' };
  setToast(`主题已切换：${nameMap[next]}`, 'ok');
});

// #8 Sparkline 延迟柱：鼠标滑动饱和度波浪渐显（无间隙闪烁）+ 深色悬浮提示
let activePulseContainer = null;

function clearPulseWave() {
  if (activePulseContainer) {
    activePulseContainer.classList.remove('is-hovering');
    activePulseContainer.querySelectorAll('.pbar[data-dist]').forEach((b) => {
      delete b.dataset.dist;
    });
    activePulseContainer = null;
  }
  const tip = $('sparkTooltip');
  if (tip) tip.classList.remove('show');
}

let activeTiltCard = null;
let tiltRafId = 0;
let pendingTiltEvent = null;

function resetCardTilt(card) {
  if (!card) return;
  card.classList.remove('is-tilting');
  card.style.removeProperty('--tilt-rx');
  card.style.removeProperty('--tilt-ry');
  card.style.removeProperty('--tilt-mx');
  card.style.removeProperty('--tilt-my');
  card.style.removeProperty('--tilt-sx');
  card.style.removeProperty('--tilt-sy');
  if (activeTiltCard === card) activeTiltCard = null;
}

function applyCardTiltFrame() {
  tiltRafId = 0;
  if (!pendingTiltEvent || isDraggingCard) return;
  const { card, clientX, clientY } = pendingTiltEvent;
  pendingTiltEvent = null;
  if (!card || !card.isConnected) return;

  const rect = card.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const px = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const py = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  const isMuted = card.classList.contains('state-paused') || card.classList.contains('state-unopened');
  const maxY = isMuted ? 3.0 : 4.6;
  const maxX = isMuted ? 2.6 : 4.2;

  // 物理微压感：鼠标靠近哪一角，那一角顺势轻沉，对角微抬，同时投射反向柔和阴影与高光
  const ry = (px - 0.5) * 2 * maxY;
  const rx = (0.5 - py) * 2 * maxX;
  const sx = -ry * 2.2;
  const sy = rx * 2.0;

  card.classList.add('is-tilting');
  card.style.setProperty('--tilt-rx', `${rx.toFixed(2)}deg`);
  card.style.setProperty('--tilt-ry', `${ry.toFixed(2)}deg`);
  card.style.setProperty('--tilt-mx', `${(px * 100).toFixed(1)}%`);
  card.style.setProperty('--tilt-my', `${(py * 100).toFixed(1)}%`);
  card.style.setProperty('--tilt-sx', `${sx.toFixed(1)}px`);
  card.style.setProperty('--tilt-sy', `${sy.toFixed(1)}px`);
}

$('overviewGrid').addEventListener('mousemove', (e) => {
  if (isDraggingCard) {
    clearPulseWave();
    resetCardTilt(activeTiltCard);
    return;
  }

  // 1) Bento 卡片 3D 磁吸微倾 + 随动高光
  const card = e.target.closest('.site-bento-card[data-site-id]');
  if (activeTiltCard && activeTiltCard !== card) {
    resetCardTilt(activeTiltCard);
  }
  if (card) {
    activeTiltCard = card;
    pendingTiltEvent = { card, clientX: e.clientX, clientY: e.clientY };
    if (!tiltRafId) {
      tiltRafId = requestAnimationFrame(applyCardTiltFrame);
    }
  }

  // 2) 近 10 次细短脉搏条聚光波浪 + Tooltip
  const container = e.target.closest('.pulse-bars');
  if (!container) {
    if (activePulseContainer) clearPulseWave();
    return;
  }

  if (activePulseContainer && activePulseContainer !== container) {
    clearPulseWave();
  }
  activePulseContainer = container;
  container.classList.add('is-hovering');

  const bars = Array.from(container.querySelectorAll('.pbar'));
  if (bars.length === 0) return;

  // 直接按鼠标横坐标定位最近柱子，跨越柱间距时零闪烁、顺滑连续
  const cRect = container.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(0.9999, (e.clientX - cRect.left) / Math.max(1, cRect.width)));
  const focusIdx = Math.min(bars.length - 1, Math.floor(ratio * bars.length));

  bars.forEach((b, i) => {
    const d = Math.abs(i - focusIdx);
    b.dataset.dist = d <= 3 ? String(d) : 'far';
  });

  const bar = bars[focusIdx];
  const tip = $('sparkTooltip');
  if (bar && tip) {
    const rect = bar.getBoundingClientRect();
    $('sparkTipText').textContent = bar.dataset.sparkTip || '';
    $('sparkTipDot').className = `st-dot st-${bar.dataset.sparkKind || 'empty'}`;
    tip.style.left = `${rect.left + rect.width / 2}px`;
    tip.style.top = `${rect.top}px`;
    tip.classList.add('show');
  }
});

$('overviewGrid').addEventListener('mouseleave', () => {
  clearPulseWave();
  if (tiltRafId) {
    cancelAnimationFrame(tiltRafId);
    tiltRafId = 0;
  }
  pendingTiltEvent = null;
  resetCardTilt(activeTiltCard);
});

// ========================================
// 概览页 Bento 卡片：长按/拖拽排序 + 底部磁吸销毁坞 + Canvas 粒子湮灭引擎
// ========================================
const AnnihilationFX = (() => {
  const MAX_PARTICLES = 900;
  let canvas = null;
  let ctx = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let particles = [];
  let shockwaves = [];
  let rafId = 0;
  let lastTs = 0;

  function isDarkTheme() {
    return document.documentElement.dataset.theme === 'dark';
  }

  function isReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function ensureCanvas() {
    if (!canvas) canvas = $('annihilationCanvas');
    if (!canvas) return false;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!ctx || width !== w || height !== h || dpr !== nextDpr) {
      width = w;
      height = h;
      dpr = nextDpr;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx = canvas.getContext('2d');
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    canvas.classList.add('is-active');
    return !!ctx;
  }

  function getCardPalette(stateClass = '') {
    const dark = isDarkTheme();
    const accentByState = {
      'state-active': dark ? '#3FA688' : '#1F5C4B',
      'state-expired': dark ? '#EB6E6E' : '#B83B3B',
      'state-warning': dark ? '#E08B5A' : '#C26D3A',
      'state-quiet': dark ? '#948C82' : '#78716C',
      'state-unopened': dark ? '#8C847B' : '#948C82',
      'state-paused': dark ? '#756D65' : '#9A9288'
    };
    const accent = accentByState[stateClass] || (dark ? '#3FA688' : '#1F5C4B');
    if (dark) {
      return {
        dark: true,
        matter: ['#4A433C', '#6A6158', '#968C80', '#C6BEB4', '#332E29'],
        ember: ['#FF7B54', '#EB6E6E', '#F5B971', '#E08B5A', accent],
        shard: ['#3A342E', '#574F47', '#80766B', '#C26D3A'],
        ringPrimary: 'rgba(235, 110, 110, ',
        ringSecondary: 'rgba(245, 185, 113, '
      };
    }
    return {
      dark: false,
      matter: ['#D5CEC2', '#B5ACA0', '#7D756C', '#4A443F', '#E6DFD3'],
      ember: ['#B83B3B', '#C26D3A', '#D9822B', '#D64545', accent],
      shard: ['#CCC4B6', '#9D9589', '#5A534C', '#C26D3A'],
      ringPrimary: 'rgba(184, 59, 59, ',
      ringSecondary: 'rgba(194, 109, 58, '
    };
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function pushParticle(p) {
    if (particles.length >= MAX_PARTICLES) {
      particles.splice(0, Math.max(1, particles.length - MAX_PARTICLES + 1));
    }
    particles.push(p);
  }

  function ensureRunning() {
    if (rafId) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function spawnShedEmbers(cardRect, dockCenter, stateClass = '') {
    if (isReducedMotion() || !cardRect || !dockCenter) return;
    if (!ensureCanvas()) return;
    const palette = getCardPalette(stateClass);
    const count = 5;
    for (let i = 0; i < count; i++) {
      const edgePick = Math.random();
      let x;
      let y;
      if (edgePick < 0.55) {
        x = cardRect.left + Math.random() * cardRect.width;
        y = cardRect.bottom - Math.random() * Math.min(18, cardRect.height * 0.32);
      } else if (edgePick < 0.78) {
        x = cardRect.left + Math.random() * 14;
        y = cardRect.top + Math.random() * cardRect.height;
      } else {
        x = cardRect.right - Math.random() * 14;
        y = cardRect.top + Math.random() * cardRect.height;
      }

      const dx = dockCenter.x - x;
      const dy = dockCenter.y - y;
      const dist = Math.hypot(dx, dy) || 1;
      const pull = 75 + Math.random() * 95;
      const swirlSign = Math.random() < 0.5 ? 1 : -1;
      const swirl = (32 + Math.random() * 55) * swirlSign;
      const isEmber = Math.random() < 0.65;

      pushParticle({
        kind: isEmber ? 'ember' : 'matter',
        x,
        y,
        px: x,
        py: y,
        vx: (dx / dist) * pull + (-dy / dist) * swirl,
        vy: (dy / dist) * pull + (dx / dist) * swirl - 16,
        size: isEmber ? (1.4 + Math.random() * 2.0) : (1.8 + Math.random() * 2.2),
        color: isEmber ? pick(palette.ember) : pick(palette.matter),
        age: 0,
        delay: 0,
        life: 0.36 + Math.random() * 0.24,
        drag: 0.94,
        buoyancy: isEmber ? 42 : 18,
        vortexX: dockCenter.x,
        vortexY: dockCenter.y,
        vortexStrength: 130,
        swirlDir: swirlSign,
        turbAmp: 46,
        turbPhase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 6,
        w: 2,
        h: 2,
        dark: palette.dark
      });
    }
    ensureRunning();
  }

  function triggerAnnihilationBurst(cardRect, dockCenter, meta = {}) {
    if (!cardRect || !dockCenter) return;
    if (!ensureCanvas()) return;
    const palette = getCardPalette(meta.stateClass || '');
    const cx = cardRect.left + cardRect.width / 2;
    const cy = cardRect.top + cardRect.height / 2;

    if (isReducedMotion()) {
      shockwaves.push({
        x: dockCenter.x,
        y: dockCenter.y,
        r0: 18,
        r1: 72,
        age: 0,
        delay: 0,
        duration: 0.28,
        colorPrefix: palette.ringPrimary,
        lineWidth: 2
      });
      for (let i = 0; i < 24; i++) {
        const x = cardRect.left + Math.random() * cardRect.width;
        const y = cardRect.top + Math.random() * cardRect.height;
        pushParticle({
          kind: i % 2 === 0 ? 'ember' : 'matter',
          x,
          y,
          px: x,
          py: y,
          vx: (Math.random() - 0.5) * 28,
          vy: -14 - Math.random() * 24,
          size: 2.2 + Math.random() * 1.8,
          color: i % 2 === 0 ? pick(palette.ember) : pick(palette.matter),
          age: 0,
          delay: 0,
          life: 0.26 + Math.random() * 0.14,
          drag: 0.92,
          buoyancy: 14,
          vortexX: dockCenter.x,
          vortexY: dockCenter.y,
          vortexStrength: 0,
          swirlDir: 1,
          turbAmp: 8,
          turbPhase: 0,
          rot: 0,
          vRot: 0,
          w: 2,
          h: 2,
          dark: palette.dark
        });
      }
      ensureRunning();
      return;
    }

    // 双层能量涟漪（销毁中心 + 卡片中心微闪）
    shockwaves.push(
      {
        x: dockCenter.x,
        y: dockCenter.y,
        r0: 16,
        r1: 138,
        age: 0,
        delay: 0,
        duration: 0.48,
        colorPrefix: palette.ringPrimary,
        lineWidth: 2.4
      },
      {
        x: dockCenter.x,
        y: dockCenter.y,
        r0: 8,
        r1: 96,
        age: 0,
        delay: 0.055,
        duration: 0.38,
        colorPrefix: palette.ringSecondary,
        lineWidth: 1.6
      },
      {
        x: cx,
        y: cy,
        r0: 12,
        r1: Math.min(120, Math.max(cardRect.width, cardRect.height) * 0.58),
        age: 0,
        delay: 0.02,
        duration: 0.34,
        colorPrefix: palette.ringSecondary,
        lineWidth: 1.3
      }
    );

    const total = meta.isCompact ? 260 : 410;
    const maxCornerDist = Math.hypot(cardRect.width, cardRect.height) + 40;
    const baseSwirlDir = Math.random() < 0.5 ? 1 : -1;

    for (let i = 0; i < total; i++) {
      // 采样点保留卡片边框轮廓与内部结构密度
      const regionRoll = Math.random();
      let x;
      let y;
      if (regionRoll < 0.30) {
        // 卡片边框轮廓：产生"边缘先裂解燃烧"的视觉冲击
        const side = Math.floor(Math.random() * 4);
        if (side === 0) {
          x = cardRect.left + Math.random() * cardRect.width;
          y = cardRect.top + (Math.random() - 0.5) * 6;
        } else if (side === 1) {
          x = cardRect.left + Math.random() * cardRect.width;
          y = cardRect.bottom + (Math.random() - 0.5) * 6;
        } else if (side === 2) {
          x = cardRect.left + (Math.random() - 0.5) * 6;
          y = cardRect.top + Math.random() * cardRect.height;
        } else {
          x = cardRect.right + (Math.random() - 0.5) * 6;
          y = cardRect.top + Math.random() * cardRect.height;
        }
      } else if (regionRoll < 0.56) {
        // 卡片标题行 / 指标带 / 底栏脉冲带
        const band = meta.isCompact ? 0.5 : pick([0.22, 0.56, 0.84]);
        x = cardRect.left + 10 + Math.random() * Math.max(12, cardRect.width - 20);
        y = cardRect.top + band * cardRect.height + (Math.random() - 0.5) * (meta.isCompact ? cardRect.height * 0.65 : 22);
      } else {
        x = cardRect.left + Math.random() * cardRect.width;
        y = cardRect.top + Math.random() * cardRect.height;
      }

      // 从最靠近销毁涡旋的一侧向外扩散的波纹湮灭延迟
      const distToDock = Math.hypot(x - dockCenter.x, y - dockCenter.y);
      const waveRatio = Math.min(1, distToDock / Math.max(140, maxCornerDist));
      const delay = waveRatio * 0.175 + Math.random() * 0.065;

      const kindRoll = Math.random();
      const kind = kindRoll < 0.52 ? 'matter' : (kindRoll < 0.84 ? 'ember' : 'shard');

      // 初始速度：由中心略微炸散 + 旋涡切向角动量 + 轻盈上升热流
      const rx = x - cx;
      const ry = y - cy;
      const rDist = Math.hypot(rx, ry) || 1;
      const radialSpeed = kind === 'ember'
        ? (55 + Math.random() * 145)
        : (28 + Math.random() * 98);
      const dxDock = dockCenter.x - x;
      const dyDock = dockCenter.y - y;
      const dDock = Math.hypot(dxDock, dyDock) || 1;
      const swirlSpeed = (45 + Math.random() * 95) * baseSwirlDir;

      const vx = (rx / rDist) * radialSpeed + (-dyDock / dDock) * swirlSpeed * 0.65 + (Math.random() - 0.5) * 44;
      const vy = (ry / rDist) * radialSpeed * 0.72 + (dxDock / dDock) * swirlSpeed * 0.45 - (35 + Math.random() * 88);

      const isShard = kind === 'shard';
      const w = isShard ? (3.2 + Math.random() * 4.4) : 2;
      const h = isShard ? (2.0 + Math.random() * 3.0) : 2;

      pushParticle({
        kind,
        x,
        y,
        px: x,
        py: y,
        vx,
        vy,
        size: kind === 'ember' ? (1.4 + Math.random() * 2.5) : (1.7 + Math.random() * 2.8),
        color: kind === 'ember'
          ? pick(palette.ember)
          : (kind === 'shard' ? pick(palette.shard) : pick(palette.matter)),
        age: 0,
        delay,
        life: kind === 'ember'
          ? (0.64 + Math.random() * 0.44)
          : (kind === 'shard' ? (0.56 + Math.random() * 0.34) : (0.68 + Math.random() * 0.46)),
        drag: kind === 'ember' ? 0.962 : (kind === 'shard' ? 0.952 : 0.958),
        buoyancy: kind === 'ember' ? (96 + Math.random() * 64) : (48 + Math.random() * 48),
        vortexX: dockCenter.x,
        vortexY: dockCenter.y,
        vortexStrength: kind === 'shard' ? 52 : 84,
        swirlDir: baseSwirlDir,
        turbAmp: kind === 'ember' ? (75 + Math.random() * 65) : (52 + Math.random() * 46),
        turbPhase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 11,
        w,
        h,
        dark: palette.dark
      });
    }

    ensureRunning();
  }

  function tick(now) {
    const dt = Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    if (!ctx || !canvas) {
      rafId = 0;
      return;
    }

    ctx.clearRect(0, 0, width, height);

    // 1. 绘制能量波纹
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const s = shockwaves[i];
      s.age += dt;
      const tRaw = s.age - s.delay;
      if (tRaw < 0) continue;
      const t = tRaw / s.duration;
      if (t >= 1) {
        shockwaves.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const r = s.r0 + (s.r1 - s.r0) * ease;
      const alpha = Math.pow(1 - t, 1.7) * 0.62;
      ctx.save();
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = `${s.colorPrefix}${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.6, s.lineWidth * (1 - t * 0.55));
      ctx.stroke();
      ctx.restore();
    }

    // 2. 更新并绘制粒子（灰烬、微碎片、余烬火花）
    const timeSec = now * 0.001;
    const dragPow = dt * 60;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      const activeAge = p.age - p.delay;
      if (activeAge < 0) continue;
      const progress = activeAge / p.life;
      if (progress >= 1) {
        particles.splice(i, 1);
        continue;
      }

      p.px = p.x;
      p.py = p.y;

      // 早期微旋涡牵引，随后热流漂浮 + 类卷曲噪声扰动消散
      if (p.vortexStrength > 0 && progress < 0.34) {
        const vxTo = p.vortexX - p.x;
        const vyTo = p.vortexY - p.y;
        const dist = Math.hypot(vxTo, vyTo) + 18;
        const factor = (1 - progress / 0.34) * p.vortexStrength * dt;
        p.vx += (vxTo / dist) * factor * 0.55 + (-vyTo / dist) * factor * 0.85 * p.swirlDir;
        p.vy += (vyTo / dist) * factor * 0.55 + (vxTo / dist) * factor * 0.85 * p.swirlDir;
      }

      const curlX = Math.sin(p.y * 0.017 + timeSec * 2.6 + p.turbPhase);
      const curlY = Math.cos(p.x * 0.017 - timeSec * 2.2 + p.turbPhase);
      p.vx += curlX * p.turbAmp * dt;
      p.vy += (curlY * p.turbAmp * 0.7 - p.buoyancy) * dt;

      const damp = Math.pow(p.drag, dragPow);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;

      // 平滑淡入与尾部立方衰减
      const fadeIn = Math.min(1, progress / 0.09);
      const fadeOut = Math.pow(1 - progress, 1.78);
      const alpha = fadeIn * fadeOut;
      if (alpha <= 0.004) continue;

      const scale = Math.max(0.15, 1 - progress * 0.68);

      if (p.kind === 'ember') {
        ctx.save();
        if (p.dark) ctx.globalCompositeOperation = 'lighter';

        // 短尾迹火花线
        const speed = Math.hypot(p.x - p.px, p.y - p.py);
        if (speed > 1.2) {
          ctx.beginPath();
          ctx.moveTo(p.px, p.py);
          ctx.lineTo(p.x, p.y);
          ctx.strokeStyle = p.color;
          ctx.globalAlpha = alpha * (p.dark ? 0.55 : 0.45);
          ctx.lineWidth = Math.max(0.8, p.size * scale * 0.78);
          ctx.lineCap = 'round';
          ctx.stroke();
        }

        // 外光晕
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * scale * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = alpha * (p.dark ? 0.30 : 0.22);
        ctx.fill();

        // 炽热核心点
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.75, p.size * scale * 0.85), 0, Math.PI * 2);
        ctx.fillStyle = p.dark ? '#FFF1D6' : p.color;
        ctx.globalAlpha = Math.min(1, alpha * 0.96);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'shard') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = alpha * (p.dark ? 0.88 : 0.82);
        ctx.fillStyle = p.color;
        const sw = p.w * scale;
        const sh = p.h * scale;
        ctx.fillRect(-sw / 2, -sh / 2, sw, sh);
        ctx.restore();
      } else {
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.65, p.size * scale), 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = alpha * (p.dark ? 0.82 : 0.78);
        ctx.fill();
        ctx.restore();
      }
    }

    if (particles.length > 0 || shockwaves.length > 0) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
      canvas.classList.remove('is-active');
    }
  }

  return {
    spawnShedEmbers,
    triggerAnnihilationBurst
  };
})();

// 延迟域名权限清理（撤销窗口结束后或关闭页面时自动执行）
function finalizePendingDeletePermission() {
  if (!pendingUndoDelete || !pendingUndoDelete.site) return;
  const target = pendingUndoDelete.site;
  pendingUndoDelete = null;
  chrome.runtime.sendMessage({
    type: 'REVOKE_DELETED_SITE_PERMISSION',
    site: { id: target.id, name: target.name, domain: target.domain }
  }).then((resp) => {
    // 兼容未重载的旧版后台：在设置页本地安全回收未共享的域名权限
    if (!resp && chrome.permissions && chrome.permissions.remove && currentData && Array.isArray(currentData.sites)) {
      const stillExists = currentData.sites.some((s) => s.id === target.id);
      if (stillExists) return;
      const removable = getRemovableOriginPatterns(target, currentData.sites);
      if (removable.length > 0) {
        chrome.permissions.remove({ origins: removable }).catch(() => {});
      }
    }
  }).catch(() => {});
}

window.addEventListener('pagehide', finalizePendingDeletePermission);

async function executeOverviewCardDelete(siteId, siteName, fallbackDomain = '', slotCardEl = null) {
  finalizePendingDeletePermission();

  // 先在前端缓存一份本地快照与排序，即使后台 Service Worker 尚未重载也能保证 5 秒撤销生效
  const preSites = currentData && Array.isArray(currentData.sites) ? currentData.sites : [];
  const localIdx = preSites.findIndex((s) => s.id === siteId);
  const localSiteCopy = localIdx >= 0 ? JSON.parse(JSON.stringify(preSites[localIdx])) : null;
  const localOrderIds = preSites.map((s) => s.id);

  const resp = await chrome.runtime.sendMessage({
    type: 'DELETE_SITE',
    siteId,
    revokePermission: false,
    includeUndoSnapshot: true
  });
  if (!resp || !resp.ok) {
    if (slotCardEl) slotCardEl.classList.remove('is-annihilated-slot');
    setToast(`删除「${siteName}」失败，请重试`, 'err');
    await loadAll(false);
    return;
  }

  if (editingSiteId === siteId) {
    editingSiteId = null;
    isNewDraftSite = false;
    siteFormDirty = false;
  }

  await loadAll(false);
  if (resp.sites && resp.sites.length > 0 && !editingSiteId) {
    populateSiteForm(resp.sites[0], false);
    renderSiteSidebar(resp.sites, false);
  }

  const snapshot = resp.deletedSnapshot || (localSiteCopy ? { site: localSiteCopy, index: localIdx, localFallback: true } : null);
  const deletedSiteInfo = (snapshot && snapshot.site) || { id: siteId, name: siteName, domain: fallbackDomain };

  if (snapshot) {
    pendingUndoDelete = { site: deletedSiteInfo, snapshot };
  }

  // 等销毁坞开始收起后立刻弹出带 5 秒倒计时条的撤销栏
  setTimeout(() => {
    if (isDraggingCard) return;
    if (snapshot) {
      setToast(`已移除「${siteName}」`, 'ok', {
        duration: 5000,
        actionLabel: '撤销',
        onAction: async () => {
          const restoreSnap = snapshot;
          if (pendingUndoDelete && pendingUndoDelete.site && pendingUndoDelete.site.id === siteId) {
            pendingUndoDelete = null;
          }
          recentlyRestoredSiteId = siteId;
          let restoredOk = false;
          try {
            const restoreResp = await chrome.runtime.sendMessage({
              type: 'RESTORE_SITE',
              snapshot: restoreSnap
            });
            restoredOk = !!(restoreResp && restoreResp.ok);
          } catch {
            restoredOk = false;
          }
          // 兼容旧版未重载后台：回退用 SAVE_SITE + REORDER_SITES_ORDER 恢复
          if (!restoredOk && restoreSnap && restoreSnap.site) {
            const saveResp = await chrome.runtime.sendMessage({
              type: 'SAVE_SITE',
              payload: restoreSnap.site
            });
            restoredOk = !!(saveResp && saveResp.ok);
            if (restoredOk && localOrderIds.length > 1) {
              await chrome.runtime.sendMessage({
                type: 'REORDER_SITES_ORDER',
                orderedIds: localOrderIds
              }).catch(() => {});
            }
          }
          if (restoredOk) {
            await loadAll(false);
            setToast(`已恢复网站「${siteName}」`, 'ok');
          } else {
            recentlyRestoredSiteId = null;
            setToast(`恢复「${siteName}」失败`, 'err');
          }
        },
        onExpire: () => {
          if (pendingUndoDelete && pendingUndoDelete.site && pendingUndoDelete.site.id === siteId) {
            finalizePendingDeletePermission();
          }
        }
      });
    } else {
      setToast(`已移除「${siteName}」`, 'ok');
    }
  }, 240);
}

// 概览页 Pointer 拖拽控制器（长按或拖动立即抬起，支持 FLIP 排序与磁吸销毁）
const cardDrag = {
  phase: 'idle', // 'idle' | 'priming' | 'dragging'
  pointerId: -1,
  cardEl: null,
  siteId: '',
  siteName: '',
  siteDomain: '',
  cardStateClass: '',
  isCompact: false,
  floatingEl: null,
  startX: 0,
  startY: 0,
  pointerX: 0,
  pointerY: 0,
  lastX: 0,
  offsetX: 0,
  offsetY: 0,
  cardWidth: 0,
  cardHeight: 0,
  smoothX: 0,
  smoothY: 0,
  tiltDeg: 0,
  currentScale: 1,
  holdTimer: 0,
  rafId: 0,
  dockClearTimer: 0,
  initialOrderIds: [],
  overTrash: false,
  lastSwapAt: 0,
  lastEmberAt: 0
};

function getDockGeometry() {
  const dock = $('dragDeleteDock');
  if (!dock) return null;
  const inner = dock.querySelector('.dock-inner') || dock;
  const rect = inner.getBoundingClientRect();
  // 以底部居中静止位置估算，避免磁吸偏移引发抖动
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight - 24 - rect.height / 2;
  return {
    dock,
    rect,
    cx,
    cy,
    halfW: Math.max(134, rect.width / 2),
    halfH: Math.max(32, rect.height / 2)
  };
}

function resetDockVisual() {
  const dock = $('dragDeleteDock');
  if (!dock) return;
  if (cardDrag.dockClearTimer) {
    clearTimeout(cardDrag.dockClearTimer);
    cardDrag.dockClearTimer = 0;
  }
  dock.classList.remove('is-visible', 'is-near', 'is-armed', 'is-absorbing');
  dock.style.removeProperty('--dock-mag-x');
  dock.style.removeProperty('--dock-mag-y');
  dock.style.removeProperty('--dock-scale');
  dock.style.removeProperty('--lid-open');
  dock.setAttribute('aria-hidden', 'true');
}

function updateTrashDockState(now) {
  const geo = getDockGeometry();
  if (!geo) return;
  const { dock, cx, cy, halfW, halfH } = geo;
  const dx = cardDrag.pointerX - cx;
  const dy = cardDrag.pointerY - cy;
  const dist = Math.hypot(dx, dy);

  const hitX = halfW + 28;
  const hitY = halfH + 26;
  const isOver = Math.abs(dx) <= hitX && Math.abs(dy) <= hitY;
  const proximity = Math.max(0, Math.min(1, 1 - (dist - 64) / 215));

  cardDrag.overTrash = isOver;
  dock.classList.toggle('is-near', !isOver && proximity > 0.22);
  dock.classList.toggle('is-armed', isOver);

  // 垃圾桶盖随距离平滑抬起，进入销毁区时完全张开
  const lidOpen = isOver ? 1 : (proximity * 0.68);
  dock.style.setProperty('--lid-open', lidOpen.toFixed(3));

  // 轻微磁吸牵引，带来物理吸附手感
  const magFactor = isOver ? 0.08 : (proximity * 0.055);
  const magX = Math.max(-10, Math.min(10, dx * magFactor));
  const magY = Math.max(-6, Math.min(5, dy * magFactor));
  dock.style.setProperty('--dock-mag-x', `${magX.toFixed(1)}px`);
  dock.style.setProperty('--dock-mag-y', `${magY.toFixed(1)}px`);
  dock.style.setProperty('--dock-scale', (isOver ? 1.07 : (1 + proximity * 0.032)).toFixed(3));

  const titleEl = $('dragDeleteTitle');
  const subEl = $('dragDeleteSub');
  if (titleEl && subEl) {
    if (isOver) {
      titleEl.textContent = `松手立即湮灭「${cardDrag.siteName}」`;
      subEl.textContent = '释放后粒子消散并移除 · 5 秒内可撤销';
    } else {
      titleEl.textContent = '拖至此区域销毁网站';
      subEl.textContent = '松手后粒子消散移除 · 5 秒内可撤销';
    }
  }

  if (cardDrag.floatingEl) {
    cardDrag.floatingEl.classList.toggle('is-over-trash', isOver);
  }
  if (cardDrag.cardEl) {
    cardDrag.cardEl.classList.toggle('is-deleting-preview', isOver);
  }

  // 进入销毁区后立即持续剥离边缘微余烬，预览“事件视界”消散感
  if (isOver && cardDrag.floatingEl && now - cardDrag.lastEmberAt >= 48) {
    cardDrag.lastEmberAt = now;
    const fRect = cardDrag.floatingEl.getBoundingClientRect();
    AnnihilationFX.spawnShedEmbers(fRect, { x: cx, y: cy }, cardDrag.cardStateClass);
  }
}

function trySwapCardInGrid(now) {
  if (cardDrag.overTrash || !cardDrag.cardEl) return;
  if (now - cardDrag.lastSwapAt < 95) return;

  const grid = $('overviewGrid');
  if (!grid) return;
  const siblings = Array.from(grid.querySelectorAll('.site-bento-card[data-site-id]'));
  const dragIdx = siblings.indexOf(cardDrag.cardEl);
  if (dragIdx < 0) return;

  let target = null;
  for (const el of siblings) {
    if (el === cardDrag.cardEl) continue;
    if (el.classList.contains('is-compact') !== cardDrag.isCompact) continue;
    const r = el.getBoundingClientRect();
    if (
      cardDrag.pointerX >= r.left &&
      cardDrag.pointerX <= r.right &&
      cardDrag.pointerY >= r.top &&
      cardDrag.pointerY <= r.bottom
    ) {
      target = el;
      break;
    }
  }
  if (!target) return;

  const targetIdx = siblings.indexOf(target);
  if (targetIdx < 0 || targetIdx === dragIdx) return;

  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const beforeRects = new Map();
  if (!reduceMotion) {
    for (const el of siblings) {
      if (el !== cardDrag.cardEl) beforeRects.set(el, el.getBoundingClientRect());
    }
  }

  cardDrag.lastSwapAt = now;
  if (dragIdx < targetIdx) {
    target.after(cardDrag.cardEl);
  } else {
    target.before(cardDrag.cardEl);
  }

  if (!reduceMotion) {
    for (const [el, from] of beforeRects) {
      const to = el.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' }
        ],
        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
  }
}

function dragRafLoop(now) {
  if (cardDrag.phase !== 'dragging' || !cardDrag.floatingEl) {
    cardDrag.rafId = 0;
    return;
  }

  // 长列表边缘轻柔自动滚动（仅在未悬停销毁区时向上/向下微滚）
  if (!cardDrag.overTrash) {
    const topEdge = 68;
    const bottomEdge = window.innerHeight - 132;
    if (cardDrag.pointerY < topEdge && window.scrollY > 0) {
      const speed = Math.max(2, ((topEdge - cardDrag.pointerY) / topEdge) * 11);
      window.scrollBy(0, -speed);
    } else if (cardDrag.pointerY > bottomEdge && cardDrag.pointerY < window.innerHeight - 92) {
      const speed = Math.max(2, ((cardDrag.pointerY - bottomEdge) / 40) * 7);
      window.scrollBy(0, speed);
    }
  }

  updateTrashDockState(now);
  trySwapCardInGrid(now);

  // 目标位置：进入销毁区时卡片自动缩小并悬浮于销毁坞正上方，避免遮挡垃圾桶与提示文案
  const targetScale = cardDrag.overTrash ? (cardDrag.isCompact ? 0.68 : 0.56) : 1.02;
  cardDrag.currentScale += (targetScale - cardDrag.currentScale) * 0.24;

  let targetX = cardDrag.pointerX - cardDrag.offsetX;
  let targetY = cardDrag.pointerY - cardDrag.offsetY;
  if (cardDrag.overTrash) {
    const geo = getDockGeometry();
    const dockTop = geo ? (geo.cy - geo.halfH) : (window.innerHeight - 90);
    const visualHalfH = (cardDrag.cardHeight * targetScale) / 2;
    targetX = (geo ? geo.cx : cardDrag.pointerX) + (cardDrag.pointerX - (geo ? geo.cx : cardDrag.pointerX)) * 0.22 - cardDrag.cardWidth / 2;
    targetY = dockTop - visualHalfH - 16 - cardDrag.cardHeight / 2;
  }

  cardDrag.smoothX += (targetX - cardDrag.smoothX) * 0.34;
  cardDrag.smoothY += (targetY - cardDrag.smoothY) * 0.34;

  const vx = cardDrag.pointerX - cardDrag.lastX;
  cardDrag.lastX = cardDrag.pointerX;
  const desiredTilt = cardDrag.overTrash
    ? Math.max(-3.5, Math.min(3.5, vx * 0.14))
    : Math.max(-5.2, Math.min(5.2, vx * 0.26));
  cardDrag.tiltDeg += (desiredTilt - cardDrag.tiltDeg) * 0.22;

  cardDrag.floatingEl.style.transform =
    `translate3d(${cardDrag.smoothX.toFixed(1)}px, ${cardDrag.smoothY.toFixed(1)}px, 0) scale(${cardDrag.currentScale.toFixed(3)}) rotate(${cardDrag.tiltDeg.toFixed(2)}deg)`;

  cardDrag.rafId = requestAnimationFrame(dragRafLoop);
}

function startCardDrag() {
  if (cardDrag.phase !== 'priming' || !cardDrag.cardEl) return;
  if (cardDrag.holdTimer) {
    clearTimeout(cardDrag.holdTimer);
    cardDrag.holdTimer = 0;
  }

  const card = cardDrag.cardEl;
  card.classList.remove('is-press-primed');
  cardDrag.phase = 'dragging';
  isDraggingCard = true;
  draggedCardEl = card;
  document.body.classList.add('is-card-dragging');

  // 清除 3D 倾斜、脉搏提示与选中文本
  clearPulseWave();
  if (tiltRafId) {
    cancelAnimationFrame(tiltRafId);
    tiltRafId = 0;
  }
  pendingTiltEvent = null;
  resetCardTilt(activeTiltCard);
  resetCardTilt(card);
  try {
    const sel = window.getSelection && window.getSelection();
    if (sel && sel.rangeCount) sel.removeAllRanges();
  } catch { /* ignore */ }

  // 避免旧提示与底部销毁坞重叠
  flushToastExpire();
  clearToastVisual();

  const rect = card.getBoundingClientRect();
  cardDrag.cardWidth = rect.width;
  cardDrag.cardHeight = rect.height;
  cardDrag.offsetX = Math.max(12, Math.min(rect.width - 12, cardDrag.startX - rect.left));
  cardDrag.offsetY = Math.max(10, Math.min(rect.height - 10, cardDrag.startY - rect.top));
  cardDrag.smoothX = rect.left;
  cardDrag.smoothY = rect.top;
  cardDrag.lastX = cardDrag.pointerX;
  cardDrag.tiltDeg = 0;
  cardDrag.currentScale = 1;
  cardDrag.overTrash = false;
  cardDrag.lastSwapAt = 0;
  cardDrag.lastEmberAt = 0;

  const grid = $('overviewGrid');
  cardDrag.initialOrderIds = grid
    ? Array.from(grid.querySelectorAll('.site-bento-card[data-site-id]')).map((el) => el.dataset.siteId)
    : [];

  // 克隆一张与原卡视觉 100% 一致的悬浮卡
  const clone = card.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.remove('is-tilting', 'is-press-primed', 'is-restoring', 'is-dragging', 'is-drag-placeholder');
  clone.classList.add('drag-floating-card');
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;
  clone.style.transform = `translate3d(${rect.left.toFixed(1)}px, ${rect.top.toFixed(1)}px, 0) scale(1.02)`;
  document.body.appendChild(clone);
  cardDrag.floatingEl = clone;

  card.classList.add('is-drag-placeholder');

  // 升起底部磁吸销毁坞
  const dock = $('dragDeleteDock');
  if (dock) {
    if (cardDrag.dockClearTimer) {
      clearTimeout(cardDrag.dockClearTimer);
      cardDrag.dockClearTimer = 0;
    }
    dock.classList.remove('is-absorbing', 'is-near', 'is-armed');
    dock.classList.add('is-visible');
    dock.setAttribute('aria-hidden', 'false');
    const titleEl = $('dragDeleteTitle');
    const subEl = $('dragDeleteSub');
    if (titleEl) titleEl.textContent = '拖至此区域销毁网站';
    if (subEl) subEl.textContent = '松手后粒子消散移除 · 5 秒内可撤销';
  }

  cardDrag.rafId = requestAnimationFrame(dragRafLoop);
}

function detachCardDragWindowListeners() {
  window.removeEventListener('pointermove', onCardDragPointerMove);
  window.removeEventListener('pointerup', onCardDragPointerUp);
  window.removeEventListener('pointercancel', onCardDragPointerCancel);
  window.removeEventListener('blur', onCardDragWindowBlur);
}

async function finishCardDrag(cancelled = false) {
  detachCardDragWindowListeners();

  if (cardDrag.holdTimer) {
    clearTimeout(cardDrag.holdTimer);
    cardDrag.holdTimer = 0;
  }
  if (cardDrag.rafId) {
    cancelAnimationFrame(cardDrag.rafId);
    cardDrag.rafId = 0;
  }

  if (cardDrag.phase === 'priming') {
    if (cardDrag.cardEl) cardDrag.cardEl.classList.remove('is-press-primed');
    cardDrag.phase = 'idle';
    cardDrag.cardEl = null;
    cardDrag.pointerId = -1;
    return;
  }

  if (cardDrag.phase !== 'dragging') return;

  const card = cardDrag.cardEl;
  const floating = cardDrag.floatingEl;
  const shouldDelete = !cancelled && cardDrag.overTrash;
  const siteId = cardDrag.siteId;
  const siteName = cardDrag.siteName;
  const siteDomain = cardDrag.siteDomain;
  const cardStateClass = cardDrag.cardStateClass;
  const isCompact = cardDrag.isCompact;
  const initialOrderIds = cardDrag.initialOrderIds.slice();

  cardDrag.phase = 'idle';
  cardDrag.pointerId = -1;
  cardDrag.cardEl = null;
  cardDrag.floatingEl = null;
  cardDrag.overTrash = false;
  document.body.classList.remove('is-card-dragging');

  if (shouldDelete && floating && card) {
    const floatRect = floating.getBoundingClientRect();
    const geo = getDockGeometry();
    const dockCenter = geo
      ? { x: geo.cx, y: geo.cy }
      : { x: window.innerWidth / 2, y: window.innerHeight - 54 };

    // 1. 触发全屏 Canvas 多层粒子湮灭消散特效
    AnnihilationFX.triggerAnnihilationBurst(floatRect, dockCenter, {
      stateClass: cardStateClass,
      isCompact
    });

    // 2. 悬浮卡片同步模糊坍缩消融
    floating.classList.add('is-annihilating');
    floating.style.transform =
      `translate3d(${(dockCenter.x - cardDrag.cardWidth / 2).toFixed(1)}px, ${(dockCenter.y - cardDrag.cardHeight / 2).toFixed(1)}px, 0) scale(0.32) rotate(${(cardDrag.tiltDeg * 1.4).toFixed(1)}deg)`;
    setTimeout(() => {
      if (floating.parentNode) floating.remove();
    }, 220);

    // 3. 销毁坞执行闭盖吞噬脉冲后优雅收起
    const dock = $('dragDeleteDock');
    if (dock) {
      const titleEl = $('dragDeleteTitle');
      const subEl = $('dragDeleteSub');
      if (titleEl) titleEl.textContent = `已湮灭「${siteName}」`;
      if (subEl) subEl.textContent = '正在消散移除…';
      dock.classList.remove('is-near');
      dock.classList.add('is-absorbing');
      cardDrag.dockClearTimer = setTimeout(() => {
        resetDockVisual();
      }, 460);
    }

    card.classList.remove('is-drag-placeholder', 'is-deleting-preview');
    card.classList.add('is-annihilated-slot');
    isDraggingCard = false;
    draggedCardEl = null;
    dragBlockedByControl = false;

    await executeOverviewCardDelete(siteId, siteName, siteDomain, card);
    return;
  }

  // 非删除路径（排序落位或取消拖拽）
  resetDockVisual();

  if (cancelled && initialOrderIds.length > 0) {
    const grid = $('overviewGrid');
    if (grid) {
      const byId = new Map(Array.from(grid.querySelectorAll('.site-bento-card[data-site-id]')).map((el) => [el.dataset.siteId, el]));
      const orderedEls = initialOrderIds.map((id) => byId.get(id)).filter(Boolean);
      if (orderedEls.length === byId.size) {
        grid.replaceChildren(...orderedEls);
      }
    }
  }

  if (floating && card && card.isConnected) {
    const targetRect = card.getBoundingClientRect();
    floating.classList.remove('is-over-trash');
    floating.style.transition = 'transform 0.21s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.21s ease, box-shadow 0.21s ease';
    floating.style.transform = `translate3d(${targetRect.left.toFixed(1)}px, ${targetRect.top.toFixed(1)}px, 0) scale(1) rotate(0deg)`;
    floating.style.opacity = '0.96';
    setTimeout(() => {
      if (floating.parentNode) floating.remove();
      if (card) card.classList.remove('is-drag-placeholder', 'is-deleting-preview');
    }, 215);
  } else {
    if (floating && floating.parentNode) floating.remove();
    if (card) card.classList.remove('is-drag-placeholder', 'is-deleting-preview');
  }

  const groupIds = Array.from($('overviewGrid').children)
    .filter((el) => el.dataset && el.dataset.siteId && el.classList.contains('is-compact') === isCompact)
    .map((el) => el.dataset.siteId);
  const group = new Set(groupIds);
  let index = 0;

  isDraggingCard = false;
  draggedCardEl = null;
  dragBlockedByControl = false;

  if (!cancelled) {
    const prevIds = (currentData && currentData.sites ? currentData.sites : []).map((s) => s.id);
    const orderedIds = prevIds.map((id) => (group.has(id) ? groupIds[index++] : id));
    const changed = orderedIds.some((id, i) => id !== prevIds[i]);
    if (changed) {
      await chrome.runtime.sendMessage({ type: 'REORDER_SITES_ORDER', orderedIds });
      setToast('已更新站点排序（设置页与弹窗已同步）', 'ok');
    }
    setTimeout(() => {
      if (!isDraggingCard) loadAll(false);
    }, 230);
  }
}

function cancelActiveCardDrag() {
  if (cardDrag.phase !== 'idle') {
    finishCardDrag(true);
  }
}

function onCardDragPointerMove(e) {
  if (e.pointerId !== cardDrag.pointerId) return;
  cardDrag.pointerX = e.clientX;
  cardDrag.pointerY = e.clientY;

  if (cardDrag.phase === 'priming') {
    const moved = Math.hypot(e.clientX - cardDrag.startX, e.clientY - cardDrag.startY);
    if (moved >= 6) {
      startCardDrag();
    }
    return;
  }

  if (cardDrag.phase === 'dragging' && e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
    finishCardDrag(false);
  }
}

function onCardDragPointerUp(e) {
  if (e.pointerId !== cardDrag.pointerId) return;
  cardDrag.pointerX = e.clientX;
  cardDrag.pointerY = e.clientY;
  if (cardDrag.phase === 'dragging') {
    updateTrashDockState(performance.now());
  }
  finishCardDrag(false);
}

function onCardDragPointerCancel(e) {
  if (e.pointerId !== cardDrag.pointerId) return;
  finishCardDrag(true);
}

function onCardDragWindowBlur() {
  cancelActiveCardDrag();
}

$('overviewGrid').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || isAnyModalOpen()) return;
  if (cardDrag.phase !== 'idle') return;
  if (e.target.closest('button, input, label.ios-switch, .action-capsule, .soft-tag-btn, a')) return;

  const card = e.target.closest('.site-bento-card[data-site-id]');
  if (!card) return;

  const siteId = card.dataset.siteId || '';
  const siteObj = currentData && Array.isArray(currentData.sites)
    ? currentData.sites.find((s) => s.id === siteId)
    : null;
  const fallbackNameEl = card.querySelector('.site-bento-name, .compact-name');
  const siteName = (siteObj && siteObj.name) || (fallbackNameEl ? fallbackNameEl.textContent.trim() : '该网站');
  const stateClass = Array.from(card.classList).find((c) => c.startsWith('state-')) || 'state-active';

  cardDrag.phase = 'priming';
  cardDrag.pointerId = e.pointerId;
  cardDrag.cardEl = card;
  cardDrag.siteId = siteId;
  cardDrag.siteName = siteName;
  cardDrag.siteDomain = (siteObj && siteObj.domain) || '';
  cardDrag.cardStateClass = stateClass;
  cardDrag.isCompact = card.classList.contains('is-compact');
  cardDrag.startX = e.clientX;
  cardDrag.startY = e.clientY;
  cardDrag.pointerX = e.clientX;
  cardDrag.pointerY = e.clientY;

  card.classList.add('is-press-primed');
  cardDrag.holdTimer = setTimeout(() => {
    if (cardDrag.phase === 'priming') {
      startCardDrag();
    }
  }, 185);

  window.addEventListener('pointermove', onCardDragPointerMove);
  window.addEventListener('pointerup', onCardDragPointerUp);
  window.addEventListener('pointercancel', onCardDragPointerCancel);
  window.addEventListener('blur', onCardDragWindowBlur);
});

$('btnOverviewAddSite').addEventListener('click', () => {
  openAddSiteWizard();
});

$('btnOpenExpiredAll').addEventListener('click', async () => {
  const resp = await chrome.runtime.sendMessage({ type: 'OPEN_EXPIRED_SITES' });
  if (resp && resp.ok && resp.focused > 0) {
    const label = resp.siteName ? `「${resp.siteName}」` : '失效站点';
    setToast(`已切换到${label}标签页，请检查登录状态`, 'ok');
  } else {
    setToast('当前没有已打开的失效站点标签页', 'warn');
    await loadAll(false);
  }
});

// 概览卡片右上角开关变化事件
$('overviewGrid').addEventListener('change', async (e) => {
  const sw = e.target.closest('input[data-ov-switch]');
  if (!sw) return;
  const id = sw.dataset.ovSwitch;
  await chrome.runtime.sendMessage({ type: 'TOGGLE_SITE', siteId: id, enabled: sw.checked });
  await loadAll(false);
  if (editingSiteId === id && !siteFormDirty) {
    $('sEnabled').checked = sw.checked;
    syncSiteEnabledSwitchUI();
  }
});

$('btnGrantMissingPerms').addEventListener('click', async () => {
  if (!currentData) return;
  const missing = currentData.siteSummaries
    .filter((x) => x.hasPermission === false)
    .map((x) => x.site.domain);
  if (missing.length === 0) return;
  const granted = await requestMultipleDomainsPermission(missing);
  await loadAll(false);
  if (granted) {
    setToast(`已成功授权 ${missing.length} 个网站域名，后台保活已就绪`, 'ok');
  } else {
    setToast('域名授权未完成，请重新点击「一键全部授权」并在浏览器弹窗中点击允许', 'warn');
  }
});

$('overviewGrid').addEventListener('click', async (e) => {
  const grantBtn = e.target.closest('button[data-ov-grant]');
  if (grantBtn && currentData) {
    const target = currentData.sites.find((s) => s.id === grantBtn.dataset.ovGrant);
    if (target) {
      const granted = await requestDomainPermission(target.domain);
      await loadAll(false);
      setToast(
        granted ? `已授权「${target.name}」(${target.domain})` : `未完成「${target.name}」授权，请重试并点击允许`,
        granted ? 'ok' : 'warn'
      );
    }
    return;
  }
  const openBtn = e.target.closest('button[data-ov-open]');
  if (openBtn) {
    const id = openBtn.dataset.ovOpen;
    const resp = await chrome.runtime.sendMessage({ type: 'OPEN_SITE', siteId: id });
    if (resp && !resp.ok && resp.error) {
      setToast(resp.error, 'err');
    }
    return;
  }
  const sniffBtn = e.target.closest('button[data-ov-sniff]');
  if (sniffBtn) {
    snifferViewSiteId = sniffBtn.dataset.ovSniff;
    switchTab('sniffer');
    if (currentData) renderSniffer(currentData);
    return;
  }
  const emptyBtn = e.target.closest('button[data-empty-action]');
  if (emptyBtn) {
    if (emptyBtn.dataset.emptyAction === 'wizard') {
      openAddSiteWizard();
    } else if (emptyBtn.dataset.emptyAction === 'import') {
      switchTab('strategy', true);
      requestAnimationFrame(() => {
        const impBtn = $('btnImportAll');
        if (impBtn) {
          impBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
          impBtn.focus();
        }
      });
    }
    return;
  }
  const logBtn = e.target.closest('button[data-ov-logs]');
  if (logBtn) {
    selectedLogSiteId = logBtn.dataset.ovLogs;
    switchTab('logs');
    if (currentData) renderLogsTab(currentData);
    return;
  }
  const editBtn = e.target.closest('button[data-ov-edit]');
  if (editBtn && currentData) {
    const target = currentData.sites.find((s) => s.id === editBtn.dataset.ovEdit);
    if (target) {
      populateSiteForm(target, false);
      renderSiteSidebar(currentData.sites, false);
      switchTab('sites', true);
    }
  }
});

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-copy]');
  if (!btn) return;
  const text = btn.dataset.copy;
  await navigator.clipboard.writeText(text);
  const orig = btn.textContent;
  btn.textContent = `已复制 ${text}`;
  setTimeout(() => (btn.textContent = orig), 1400);
});

// ---------- 网站与接口管理事件 ----------
[
  'sName', 'sEnvTag', 'sDomain', 'sEnabled', 'sPokeFrontend', 'sAutoSyncToken',
  'sIdleMin', 'sIntervalMin', 'sNotifyMode', 'sMethod', 'sContentType',
  'sEndpoint', 'sPostBody', 'sCustomHeaders', 'sExpiredKeywords', 'sSuccessKeywords'
].forEach((id) => {
  $(id).addEventListener('input', markSiteFormDirty);
  $(id).addEventListener('change', markSiteFormDirty);
});

$('btnAddSite').addEventListener('click', () => {
  if (!confirmDiscardIfDirty()) return;
  openAddSiteWizard();
});
$('sMethod').addEventListener('change', () => {
  toggleSitePostFields();
  updateAdvSummary();
});
$('sEnabled').addEventListener('change', syncSiteEnabledSwitchUI);
['sEndpoint', 'sPokeFrontend', 'sAutoSyncToken'].forEach((id) => {
  $(id).addEventListener('input', updateAdvSummary);
  $(id).addEventListener('change', updateAdvSummary);
});
$('sIntervalMin').addEventListener('input', checkSiteIntervalWarn);

$('btnReloadSyncedSite').addEventListener('click', () => {
  if (!currentData || !editingSiteId) return;
  const fresh = currentData.sites.find((s) => s.id === editingSiteId);
  if (fresh) {
    populateSiteForm(fresh, false);
    $('sAdvancedBox').open = true;
    setToast(`已载入「${fresh.name}」后台自动同步的最新参数`, 'ok');
  }
});

$('btnDismissSyncedSite').addEventListener('click', () => {
  if (currentData && editingSiteId) {
    const summary = currentData.siteSummaries.find((x) => x.site.id === editingSiteId);
    dismissedSyncAt = (summary && summary.lastTokenSyncAt) || Date.now();
  }
  $('tokenSyncBanner').classList.remove('show');
});

$('siteNavList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-site]');
  if (!btn || !currentData) return;
  if (btn.dataset.pickSite === editingSiteId && !isNewDraftSite) return;
  if (!confirmDiscardIfDirty()) return;
  const site = currentData.sites.find((s) => s.id === btn.dataset.pickSite);
  if (site) {
    populateSiteForm(site, false);
    renderSiteSidebar(currentData.sites, false);
  }
});

// 网站管理侧边栏直接拖拽排序（与概览页及弹窗实时同步）
$('siteNavList').addEventListener('dragstart', (e) => {
  const item = e.target.closest('.site-nav-item[data-pick-site]');
  if (!item) return;
  isDraggingSidebar = true;
  draggedSidebarEl = item;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', item.dataset.pickSite || '');
  }
  requestAnimationFrame(() => {
    if (draggedSidebarEl) draggedSidebarEl.classList.add('is-dragging');
  });
});

$('siteNavList').addEventListener('dragover', (e) => {
  if (!isDraggingSidebar || !draggedSidebarEl) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

  const target = e.target.closest('.site-nav-item[data-pick-site]');
  if (!target || target === draggedSidebarEl) return;

  const now = Date.now();
  if (now - lastSidebarSwapAt < 70) return;

  const rect = target.getBoundingClientRect();
  const insertAfter = e.clientY > rect.top + rect.height / 2;
  lastSidebarSwapAt = now;
  if (insertAfter) {
    target.after(draggedSidebarEl);
  } else {
    target.before(draggedSidebarEl);
  }
});

$('siteNavList').addEventListener('drop', (e) => {
  if (isDraggingSidebar) e.preventDefault();
});

$('siteNavList').addEventListener('dragend', async () => {
  if (!isDraggingSidebar) return;
  if (draggedSidebarEl) draggedSidebarEl.classList.remove('is-dragging');
  const orderedIds = Array.from($('siteNavList').querySelectorAll('.site-nav-item[data-pick-site]'))
    .map((el) => el.dataset.pickSite)
    .filter(Boolean);
  isDraggingSidebar = false;
  draggedSidebarEl = null;

  const prevIds = (currentData && currentData.sites ? currentData.sites : []).map((s) => s.id);
  const changed = orderedIds.length === prevIds.length && orderedIds.some((id, i) => id !== prevIds[i]);
  if (changed) {
    await chrome.runtime.sendMessage({ type: 'REORDER_SITES_ORDER', orderedIds });
    await loadAll(false);
    setToast('已更新站点排序（设置页与弹窗已同步）', 'ok');
  }
});

// 输入网址或名称时实时预览右侧详情 Favicon
['sName', 'sDomain'].forEach((id) => {
  $(id).addEventListener('input', () => {
    const parsed = parseSiteAddress($('sDomain').value);
    updateEditorFavicon(
      { name: $('sName').value.trim(), domain: parsed.domain, siteUrl: parsed.siteUrl },
      isNewDraftSite ? '' : getCachedFavIconForSite(editingSiteId)
    );
  });
});

$('btnSaveSite').addEventListener('click', async () => {
  try {
    const site = readSiteForm();
    const granted = await requestDomainPermission(site.domain);
    const resp = await chrome.runtime.sendMessage({ type: 'SAVE_SITE', site });
    if (resp && resp.site) {
      populateSiteForm(resp.site, false);
    }
    await loadAll(false);
    if (!granted) {
      setToast(`「${site.name}」已保存，但域名 ${site.domain} 未获得浏览器授权，请再次保存并点击允许。`, 'err');
    } else {
      setToast(`已保存「${site.name}」配置（${new Date().toLocaleTimeString()}）`, 'ok');
    }
  } catch (err) {
    setToast(err.message || '保存失败', 'err');
  }
});

$('btnTestSite').addEventListener('click', async () => {
  try {
    const siteCfg = readSiteForm();
    const granted = await requestDomainPermission(siteCfg.domain);
    if (!granted) {
      showTestBox('siteTestResult', false, `请先允许扩展访问域名 ${siteCfg.domain} 后再测试。`);
      return;
    }
    await runEndpointTest('siteTestResult', siteCfg);
  } catch (err) {
    showTestBox('siteTestResult', false, err.message);
  }
});

$('btnGoSniffSite').addEventListener('click', () => {
  if (isNewDraftSite) return;
  if (!confirmDiscardIfDirty()) return;
  snifferViewSiteId = editingSiteId;
  switchTab('sniffer', true);
  if (currentData) renderSniffer(currentData);
});

let pendingDeleteSite = null;

function closeDeleteSiteModal() {
  pendingDeleteSite = null;
  const modal = $('deleteSiteModal');
  if (modal) modal.classList.remove('show');
}

function openDeleteSiteModal(site) {
  if (!site || !currentData) return;
  pendingDeleteSite = site;
  const label = `${site.name} (${site.domain})`;
  $('deleteModalDesc').textContent = `确认删除保活网站「${label}」及其独立日志？此操作不可撤销。`;

  const removable = getRemovableOriginPatterns(site, currentData.sites);
  const chk = $('chkDeleteRevokePerm');
  const hint = $('deleteRevokeHint');
  if (removable.length === 0) {
    chk.checked = false;
    chk.disabled = true;
    hint.textContent = `其他保留站点仍在使用或依赖域名 ${site.domain} 的授权，删除本站点时将自动保留权限。`;
  } else {
    chk.disabled = false;
    chk.checked = true;
    hint.textContent = `撤销后扩展将不再访问 ${site.domain}，后续重新添加该域名时可再次授权。`;
  }
  $('deleteSiteModal').classList.add('show');
}

$('btnDeleteSite').addEventListener('click', () => {
  if (isNewDraftSite || !editingSiteId || !currentData) return;
  const site = currentData.sites.find((s) => s.id === editingSiteId);
  if (!site) return;
  openDeleteSiteModal(site);
});

$('btnCancelDeleteModal').addEventListener('click', closeDeleteSiteModal);

function bindModalBackdropDismiss(modalEl, onClose) {
  if (!modalEl) return;
  let pointerDownOnBackdrop = false;
  modalEl.addEventListener('pointerdown', (e) => {
    pointerDownOnBackdrop = e.target === modalEl;
  });
  modalEl.addEventListener('click', (e) => {
    const shouldClose = pointerDownOnBackdrop && e.target === modalEl;
    pointerDownOnBackdrop = false;
    if (shouldClose) onClose();
  });
}

bindModalBackdropDismiss($('deleteSiteModal'), closeDeleteSiteModal);

$('btnConfirmDeleteModal').addEventListener('click', async () => {
  if (!pendingDeleteSite) return;
  const site = pendingDeleteSite;
  const label = `${site.name} (${site.domain})`;
  const revokePermission = !$('chkDeleteRevokePerm').disabled && $('chkDeleteRevokePerm').checked;
  closeDeleteSiteModal();

  const resp = await chrome.runtime.sendMessage({
    type: 'DELETE_SITE',
    siteId: site.id,
    revokePermission
  });
  editingSiteId = null;
  isNewDraftSite = false;
  siteFormDirty = false;
  await loadAll(false);
  if (resp && resp.sites && resp.sites.length > 0) {
    populateSiteForm(resp.sites[0], false);
    renderSiteSidebar(resp.sites, false);
  }
  if (revokePermission && resp && resp.permissionRevoked) {
    setToast(`已删除网站「${label}」并撤销浏览器域名授权`, 'ok');
  } else if (revokePermission && resp && resp.permissionKeptReason === 'shared') {
    setToast(`已删除网站「${label}」（其他站点仍在使用该域名，已保留权限）`, 'ok');
  } else {
    setToast(`已删除网站「${label}」`, 'ok');
  }
});

// ---------- 探测器事件 ----------
$('snifferSiteSelect').addEventListener('change', () => {
  snifferViewSiteId = $('snifferSiteSelect').value;
  $('snifferTestResult').style.display = 'none';
  if (currentData) renderSniffer(currentData);
});

$('btnStartSniff').addEventListener('click', async () => {
  if (!snifferViewSiteId || !currentData) return;
  const site = currentData.sites.find((s) => s.id === snifferViewSiteId);
  if (site) {
    const granted = await requestDomainPermission(site.domain);
    if (!granted) {
      setToast(`请先授权访问域名 ${site.domain}，否则无法探测该站点接口。`, 'err');
      return;
    }
  }
  const resp = await chrome.runtime.sendMessage({
    type: 'START_SNIFFER',
    siteId: snifferViewSiteId,
    durationSec: 120
  });
  if (resp && !resp.ok && resp.error) {
    setToast(resp.error, 'err');
  } else {
    setToast(`已开启「${site ? site.name : '目标网站'}」的 2 分钟接口探测`, 'ok');
  }
  await loadAll(false);
});

$('btnStopSniff').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_SNIFFER' });
  await loadAll(false);
});

$('btnClearSniff').addEventListener('click', async () => {
  if (!snifferViewSiteId) return;
  await chrome.runtime.sendMessage({ type: 'CLEAR_SNIFFER', siteId: snifferViewSiteId });
  $('snifferTestResult').style.display = 'none';
  await loadAll(false);
});

$('chkHideRisky').addEventListener('change', () => {
  if (currentData) renderSniffer(currentData);
});

$('candidatesContainer').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn || !currentData || !currentData.sniffer || !snifferViewSiteId) return;
  const site = currentData.sites.find((s) => s.id === snifferViewSiteId);
  const list = (currentData.sniffer.candidatesBySite && currentData.sniffer.candidatesBySite[snifferViewSiteId]) || [];
  const cand = list[Number(btn.dataset.idx)];
  if (!site || !cand) return;

  const updatedSite = {
    ...site,
    method: cand.method,
    endpointPath: cand.pathWithQuery,
    contentType: cand.contentType || 'application/json; charset=UTF-8',
    postBody: cand.body || '{}',
    customHeaders: cand.capturedHeaders || ''
  };

  if (btn.dataset.action === 'test-cand') {
    await runEndpointTest('snifferTestResult', updatedSite, cand.origin);
    return;
  }

  if (btn.dataset.action === 'adopt-cand') {
    if (cand.level === 'risky') {
      const ok = confirm('该接口名称或参数包含疑似写操作/退出关键字，确认仍要设为保活接口吗？建议优先选择「推荐只读候选」接口。');
      if (!ok) return;
    }
    await chrome.runtime.sendMessage({ type: 'SAVE_SITE', site: updatedSite });
    await chrome.runtime.sendMessage({ type: 'STOP_SNIFFER' });
    if (editingSiteId === updatedSite.id) {
      populateSiteForm(updatedSite, false);
    }
    await loadAll(false);
    setToast(`已为「${updatedSite.name}」采用接口：${updatedSite.method} ${sanitizeUrlUnified(updatedSite.endpointPath, { mode: 'display' })}`, 'ok');
  }
});

// ---------- 全局策略与备份事件 ----------
$('btnTestNotif').addEventListener('click', async () => {
  $('btnTestNotif').disabled = true;
  $('btnTestNotif').textContent = '发送中...';
  const resp = await chrome.runtime.sendMessage({ type: 'TEST_NOTIFICATION' });
  $('btnTestNotif').disabled = false;
  $('btnTestNotif').textContent = '发送测试通知';
  if (resp && resp.ok) {
    showTestBox(
      'notifTestResult',
      true,
      `✅ 已成功向系统投递测试通知（Edge 权限：${resp.permission}）。\n如果 macOS 右上角仍未弹出横幅，请检查：\n1. macOS「系统设置 → 通知 → Microsoft Edge」开启“允许通知”并将提示样式设为“横幅”或“提醒”；\n2. 确认菜单栏右上角未开启“专注模式 / 勿扰模式”。`
    );
  } else {
    showTestBox(
      'notifTestResult',
      false,
      `❌ 通知发送失败（Edge 权限：${(resp && resp.permission) || 'unknown'}）：${(resp && resp.error) || '未知错误'}`
    );
  }
});

// 全局策略修改指示
[
  'gProtectDiscard', 'gNotifySuccess', 'gNotifyExpired',
  'gWorkHoursEnabled', 'gWorkStart', 'gWorkEnd', 'gWorkWeekdaysOnly',
  'gTimeoutSec', 'gRetryMin', 'gMaxFailures',
  'gLongRetryMin', 'gLogRetentionDays', 'gExpiredKeywords'
].forEach((id) => {
  const el = $(id);
  if (!el) return;
  const markGlobalDirty = () => {
    if (id === 'gWorkHoursEnabled') updateWorkHoursUI();
    const hint = $('globalBarHint');
    if (hint) hint.innerHTML = '<span class="dirty-indicator">● 全局策略有未保存修改</span>';
  };
  el.addEventListener('input', markGlobalDirty);
  el.addEventListener('change', markGlobalDirty);
});

$('btnSaveGlobal').addEventListener('click', async () => {
  const payload = {
    autoProtectDiscard: $('gProtectDiscard').checked,
    notifyOnSuccess: $('gNotifySuccess').checked,
    notifyOnExpired: $('gNotifyExpired').checked,
    workHoursEnabled: $('gWorkHoursEnabled').checked,
    workStart: $('gWorkStart').value || '08:30',
    workEnd: $('gWorkEnd').value || '20:30',
    workWeekdaysOnly: $('gWorkWeekdaysOnly').checked,
    timeoutSec: Math.max(3, Math.min(60, Number($('gTimeoutSec').value) || 15)),
    retryMin: Math.max(1, Math.min(30, Number($('gRetryMin').value) || 2)),
    maxFailures: Math.max(1, Math.min(20, Number($('gMaxFailures').value) || 3)),
    longRetryMin: Math.max(2, Math.min(60, Number($('gLongRetryMin').value) || 10)),
    logRetentionDays: Math.max(1, Math.min(365, Number($('gLogRetentionDays').value) || 7)),
    expiredKeywords: $('gExpiredKeywords').value.trim()
  };
  const resp = await chrome.runtime.sendMessage({ type: 'SAVE_GLOBAL', payload });
  await loadAll(false);
  const hint = $('globalBarHint');
  if (hint) hint.textContent = `已保存（${new Date().toLocaleTimeString()}）`;
  const prunedNote = resp && resp.removedLogs > 0 ? `（已清理 ${resp.removedLogs} 条过期日志）` : '';
  setToast(`全局策略已保存${prunedNote}`, 'ok');
});

$('exportSiteList').addEventListener('change', (e) => {
  const cb = e.target.closest('input[data-export-site]');
  if (!cb) return;
  const id = cb.dataset.exportSite;
  if (cb.checked) exportSelectedSiteIds.add(id);
  else exportSelectedSiteIds.delete(id);
  const row = cb.closest('.export-site-item');
  if (row) row.classList.toggle('is-checked', cb.checked);
  updateExportPickerSummary();
});

$('btnExportSelectAll').addEventListener('click', () => {
  if (!currentData) return;
  currentData.sites.forEach((s) => exportSelectedSiteIds.add(s.id));
  renderExportSitePicker(currentData);
});

$('btnExportSelectEnabled').addEventListener('click', () => {
  if (!currentData) return;
  exportSelectedSiteIds.clear();
  currentData.sites.filter((s) => s.enabled).forEach((s) => exportSelectedSiteIds.add(s.id));
  renderExportSitePicker(currentData);
});

$('btnExportSelectNone').addEventListener('click', () => {
  if (!currentData) return;
  exportSelectedSiteIds.clear();
  renderExportSitePicker(currentData);
});

$('btnExportAll').addEventListener('click', () => {
  if (!currentData) return;
  const selectedSites = currentData.sites.filter((s) => exportSelectedSiteIds.has(s.id));
  if (selectedSites.length === 0) {
    setToast('请至少勾选 1 个要导出的网站', 'warn');
    return;
  }
  const sanitize = $('chkSanitizeExport') ? $('chkSanitizeExport').checked : true;
  const scrubbedPerSite = [];
  const exportedSites = sanitize
    ? selectedSites.map((s) => {
        const fields = [];
        const cleaned = sanitizeSiteForExport(s, fields);
        if (fields.length > 0) {
          scrubbedPerSite.push(`${s.name}: ${Array.from(new Set(fields)).join(', ')}`);
        }
        return cleaned;
      })
    : selectedSites;
  const manifestVer = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '2.9.0';
  const bundle = {
    version: manifestVer,
    author: 'Juno',
    sanitized: sanitize,
    exportedAt: new Date().toISOString(),
    globalConfig: currentData.globalConfig,
    sites: exportedSites
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const partialTag = selectedSites.length < currentData.sites.length ? `-${selectedSites.length}sites` : '';
  a.download = `keepalive-multisite-config${partialTag}${sanitize ? '-safe' : ''}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  const siteScopeText = `已导出 ${selectedSites.length} / ${currentData.sites.length} 个网站（${selectedSites.map((s) => s.name).join('、')}）`;
  if (sanitize) {
    const detail = scrubbedPerSite.length > 0
      ? `✅ ${siteScopeText}，以下敏感字段值已全部清空（保留字段结构供同事自动同步）：\n• ${scrubbedPerSite.join('\n• ')}`
      : `✅ ${siteScopeText}（已开启脱敏，所选站点无额外敏感字段需清空）。`;
    showTestBox('exportSummaryBox', true, detail);
    setToast(`已导出 ${selectedSites.length} 个网站的脱敏配置 JSON`, 'ok');
  } else {
    showTestBox('exportSummaryBox', false, `⚠️ ${siteScopeText}。本次导出未勾选脱敏，文件包含完整请求体与请求头参数，请仅用于本人备份，切勿直接分享他人。`);
    setToast(`已导出 ${selectedSites.length} 个网站的完整配置 JSON（未脱敏）`, 'warn');
  }
});

let importMode = 'merge'; // 'merge' | 'overwrite'
let importConflictPolicy = 'keep'; // 'keep' | 'update'

function updateImportModeUI() {
  const modeGroup = $('importModeGroup');
  if (modeGroup) {
    modeGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.dataset.importMode === importMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  const conflictWrap = $('importConflictWrap');
  if (conflictWrap) {
    conflictWrap.hidden = importMode !== 'merge';
  }
  const conflictGroup = $('importConflictGroup');
  if (conflictGroup) {
    conflictGroup.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.dataset.conflict === importConflictPolicy;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  const hint = $('importModeHint');
  if (hint) {
    if (importMode === 'overwrite') {
      hint.textContent = '覆盖模式：用导入文件中的站点列表和全局策略完全替换当前配置（导入前会二次确认，现有运行日志保留）。';
      hint.classList.add('is-warn');
    } else if (importConflictPolicy === 'update') {
      hint.textContent = '合并模式：保留未冲突的本地站点与全局策略，新站点自动追加，重复站点按导入内容覆盖更新（保留原站点 ID 与日志关联）。';
      hint.classList.remove('is-warn');
    } else {
      hint.textContent = '合并模式：保留本地已有站点与全局策略，仅追加新站点；按站点 ID 或「域名 + 接口路径」识别重复站点。';
      hint.classList.remove('is-warn');
    }
  }
  const btn = $('btnImportAll');
  if (btn) {
    btn.textContent = importMode === 'merge' ? '导入配置 · 合并 (JSON)' : '导入配置 · 覆盖 (JSON)';
  }
}

const importModeGroupEl = $('importModeGroup');
if (importModeGroupEl) {
  importModeGroupEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-import-mode]');
    if (!btn) return;
    importMode = btn.dataset.importMode === 'overwrite' ? 'overwrite' : 'merge';
    updateImportModeUI();
  });
}

const importConflictGroupEl = $('importConflictGroup');
if (importConflictGroupEl) {
  importConflictGroupEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-conflict]');
    if (!btn) return;
    importConflictPolicy = btn.dataset.conflict === 'update' ? 'update' : 'keep';
    updateImportModeUI();
  });
}

$('btnImportAll').addEventListener('click', () => {
  $('fileImportAll').value = '';
  $('fileImportAll').click();
});

$('fileImportAll').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.sites)) {
      throw new Error('JSON 文件格式不正确（缺少 sites 列表）');
    }
    const existingCount = (currentData && Array.isArray(currentData.sites)) ? currentData.sites.length : 0;
    if (importMode === 'overwrite' && existingCount > 0) {
      const ok = confirm(`当前已有 ${existingCount} 个保活站点。全量覆盖将替换全部站点与全局策略（导入文件含 ${parsed.sites.length} 个站点，现有运行日志保留），确认继续？`);
      if (!ok) return;
    }
    const resp = await chrome.runtime.sendMessage({
      type: 'IMPORT_ALL',
      mode: importMode,
      conflictPolicy: importConflictPolicy,
      globalConfig: parsed.globalConfig || {},
      sites: parsed.sites
    });
    if (!resp || !resp.ok) {
      throw new Error((resp && resp.error) || '后台保存失败');
    }
    editingSiteId = null;
    isNewDraftSite = false;
    siteFormDirty = false;
    await loadAll(true);
    const missingCount = (currentData && currentData.siteSummaries)
      ? currentData.siteSummaries.filter((x) => x.hasPermission === false).length
      : 0;

    if (importMode === 'merge') {
      const stats = resp.stats || { added: 0, updated: 0, skipped: 0, total: parsed.sites.length };
      const parts = [`新增 ${stats.added} 个`, `更新 ${stats.updated} 个`, `跳过 ${stats.skipped} 个`];
      const detailLines = [`✅ 合并导入完成：${parts.join(' · ')}（当前共 ${stats.total} 个站点，全局策略保持不变）。`];
      if (Array.isArray(stats.addedNames) && stats.addedNames.length > 0) {
        detailLines.push(`• 新增：${stats.addedNames.join('、')}`);
      }
      if (Array.isArray(stats.updatedNames) && stats.updatedNames.length > 0) {
        detailLines.push(`• 更新：${stats.updatedNames.join('、')}`);
      }
      if (Array.isArray(stats.skippedNames) && stats.skippedNames.length > 0) {
        detailLines.push(`• 跳过（保留本地）：${stats.skippedNames.join('、')}`);
      }
      const sanitizedWarn = Boolean(parsed.sanitized && stats.updated > 0);
      if (sanitizedWarn) {
        detailLines.push('⚠️ 该文件为脱敏导出，已更新站点的敏感字段可能已被清空，请访问对应页面自动同步新 Token。');
      }
      showTestBox('exportSummaryBox', !sanitizedWarn, detailLines.join('\n'));
      if (missingCount > 0) {
        switchTab('overview', true);
        setToast(`合并导入完成（${parts.join('、')}），请点击「一键全部授权」完成域名授权`, 'warn');
      } else if (stats.added === 0 && stats.updated === 0 && stats.skipped > 0) {
        setToast(`无新增站点，已跳过 ${stats.skipped} 个重复站点`, 'warn');
      } else if (sanitizedWarn) {
        setToast(`合并导入完成（${parts.join('、')}），已更新站点请注意重新同步 Token`, 'warn');
      } else {
        setToast(`合并导入完成：${parts.join('、')}`, 'ok');
      }
    } else {
      showTestBox('exportSummaryBox', true, `✅ 已全量覆盖导入 ${parsed.sites.length} 个站点（全局策略已同步更新，现有运行日志保留）。`);
      if (missingCount > 0) {
        switchTab('overview', true);
        setToast(`成功覆盖导入 ${parsed.sites.length} 个站点，请点击「一键全部授权」完成域名授权`, 'warn');
      } else {
        setToast(`成功覆盖导入 ${parsed.sites.length} 个保活网站配置`, 'ok');
      }
    }
  } catch (err) {
    setToast(`导入失败：${err.message}`, 'err');
  }
});

$('btnResetAll').addEventListener('click', async () => {
  if (!confirm('确认恢复全部默认配置？（保留现有运行日志）')) return;
  await chrome.runtime.sendMessage({ type: 'RESET_ALL' });
  editingSiteId = null;
  isNewDraftSite = false;
  siteFormDirty = false;
  await loadAll(true);
  setToast('已恢复默认配置', 'ok');
});

// ---------- 分站点日志事件 ----------
$('logSitePills').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-log-site]');
  if (!btn || !currentData) return;
  selectedLogSiteId = btn.dataset.logSite;
  renderLogsTab(currentData);
});

$('logFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-level]');
  if (!btn || !currentData) return;
  currentLogFilter = btn.dataset.level;
  $('logFilters').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });
  renderLogsTab(currentData);
});

$('logSearch').addEventListener('input', () => {
  if (currentData) renderLogsTab(currentData);
});

$('btnClearLog').addEventListener('click', async () => {
  if (!selectedLogSiteId) return;
  await chrome.runtime.sendMessage({ type: 'CLEAR_LOGS', siteId: selectedLogSiteId });
  await loadAll(false);
});

$('btnCopyLog').addEventListener('click', async () => {
  if (!currentData) return;
  const text = getSelectedLogs(currentData)
    .map((l) => `[${fmtLogTime(l)}] ${l.host ? `[${l.host}] ` : ''}[${l.level}] ${l.message}`)
    .join('\n');
  await navigator.clipboard.writeText(text);
  $('btnCopyLog').textContent = '已复制';
  setTimeout(() => ($('btnCopyLog').textContent = '复制当前站点日志'), 1200);
});

$('btnExportLog').addEventListener('click', () => {
  if (!currentData) return;
  const site = currentData.sites.find((s) => s.id === selectedLogSiteId);
  const slug = site ? site.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') : 'system';
  const text = getSelectedLogs(currentData)
    .map((l) => `[${fmtLogTime(l)}] ${l.host ? `[${l.host}] ` : ''}[${l.level}] ${l.message}`)
    .join('\n');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `keepalive-${slug}-${new Date().toISOString().slice(0, 10)}.log`;
  a.click();
  URL.revokeObjectURL(url);
});

// 页签打开、跳转和关闭不一定产生存储变更。合并连续事件，返回设置页时同步。
let tabRefreshTimer;
function scheduleTabRefresh() {
  clearTimeout(tabRefreshTimer);
  if (document.hidden) return;
  tabRefreshTimer = setTimeout(() => {
    if (!document.hidden && !isDraggingCard && !isDraggingSidebar) loadAll(false);
  }, 120);
}
chrome.tabs.onCreated.addListener(scheduleTabRefresh);
chrome.tabs.onRemoved.addListener(scheduleTabRefresh);
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (changes.url) scheduleTabRefresh();
});
document.addEventListener('visibilitychange', scheduleTabRefresh);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.uiTheme) {
      applyThemeMode(changes.uiTheme.newValue || 'auto');
    }
    if (!isDraggingCard && !isDraggingSidebar && (changes.state || changes.sniffer || changes.sites || changes.globalConfig)) {
      loadAll(false);
    }
  }
});

// ---------- 3 步新增保活网站向导 ----------
const WIZARD_SNIFF_KEY = '__wizard_draft__';
const WIZARD_PRESETS = [
  {
    id: 'standard',
    name: '标准',
    badge: '推荐',
    idleMin: 20,
    intervalMin: 20,
    desc: '离开 20 分钟后介入，每 20 分钟保活一次。适合常规超时的 ERP / OA 系统。'
  },
  {
    id: 'light',
    name: '轻量低扰',
    badge: '',
    idleMin: 30,
    intervalMin: 30,
    desc: '离开 30 分钟后介入，每 30 分钟保活一次。尽量减少后台请求频率。'
  }
];

const wizState = {
  open: false,
  step: 1, // 1 | 2 | 3 | 4
  inputMode: 'tabs', // 'tabs' | 'manual'
  openTabs: [],
  selectedTabId: null,
  manualUrl: '',
  siteName: '',
  siteNameManual: false,
  envTag: '',
  domain: '',
  siteUrl: '',
  permDenied: false,
  draftSniffStarted: false,
  showRisky: false,
  selectedCandKey: '',
  selectedCand: null,
  candTestResults: {}, // key -> { testing, ok, status, elapsed, expiredReason, error, suggestedWhitelist }
  useAutoWhitelist: true,
  expandedDetails: {},
  fallbackMode: '', // '' | 'manual' | 'page'
  manualMethod: 'GET',
  manualPath: '/api/user/heartbeat',
  manualTestMsg: null, // { ok, text }
  presetId: 'standard',
  customIdleMin: 60,
  customIntervalMin: 60,
  notifyMode: 'inherit',
  saving: false
};

let wizCountdownTimer = null;

function isWizardOpen() {
  const modal = $('addSiteWizardModal');
  return !!(wizState.open && modal && modal.classList.contains('show'));
}

function isAnyModalOpen() {
  return isWizardOpen() || !!document.querySelector('.modal-backdrop.show');
}

function matchSiteDomainLocal(urlObj, siteDomain) {
  const d = normalizeDomain(siteDomain);
  if (!d || !urlObj) return false;
  const host = urlObj.host.toLowerCase();
  const hostname = urlObj.hostname.toLowerCase();
  if (d.startsWith('*.')) {
    const suffix = d.slice(2);
    return hostname === suffix || hostname.endsWith(`.${suffix}`);
  }
  return host === d || hostname === d;
}

function deriveFriendlySiteName(title, domain) {
  const cleanTitle = String(title || '')
    .replace(/\s*[-–—|·]\s*(登录|首页|工作台|主页|Sign\s*in|Login|Home)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanTitle && cleanTitle.length >= 2) {
    return cleanTitle.slice(0, 24);
  }
  const host = String(domain || '').split(':')[0];
  return host || '新网站';
}

function extractSuggestedSuccessKeyword(preview) {
  const text = String(preview || '');
  if (!text || text.length < 4) return '';
  const patterns = [
    /"isSuccess"\s*:\s*true/i,
    /"success"\s*:\s*true/i,
    /"ok"\s*:\s*true/i,
    /"code"\s*:\s*0(?=[,\s}])/i,
    /"code"\s*:\s*"0"/i,
    /"code"\s*:\s*200(?=[,\s}])/i,
    /"errcode"\s*:\s*0(?=[,\s}])/i,
    /"status"\s*:\s*"(?:ok|success)"/i
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[0]) {
      return m[0].replace(/\s+/g, '');
    }
  }
  return '';
}

async function collectWizardOpenTabs(preselectTabId = null, preselectUrl = '') {
  const allTabs = await chrome.tabs.query({}).catch(() => []);
  const existingSites = (currentData && currentData.sites) || [];
  const byHost = new Map();

  for (const tab of allTabs) {
    if (!tab.url || !/^https?:\/\//i.test(tab.url)) continue;
    let u;
    try { u = new URL(tab.url); } catch { continue; }
    const hostKey = u.host.toLowerCase();
    const isPreselected = (preselectTabId && tab.id === preselectTabId) ||
      (preselectUrl && tab.url === preselectUrl);
    const alreadyConfigured = existingSites.some((s) => matchSiteDomainLocal(u, s.domain));
    if (alreadyConfigured && !isPreselected) continue;

    const parsed = parseSiteAddress(tab.url);
    const item = {
      tabId: tab.id,
      windowId: tab.windowId,
      active: !!tab.active,
      title: tab.title || parsed.domain,
      friendlyName: deriveFriendlySiteName(tab.title, parsed.domain),
      url: parsed.siteUrl || tab.url,
      domain: parsed.domain,
      favIconUrl: tab.favIconUrl || '',
      isPreselected
    };
    const prev = byHost.get(hostKey);
    if (!prev || item.isPreselected || (!prev.isPreselected && item.active && !prev.active)) {
      byHost.set(hostKey, item);
    }
  }

  return Array.from(byHost.values()).sort((a, b) => {
    if (a.isPreselected !== b.isPreselected) return a.isPreselected ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.friendlyName.localeCompare(b.friendlyName, 'zh-CN');
  });
}

function syncWizardTargetFromStep1() {
  if (wizState.inputMode === 'tabs') {
    const tab = wizState.openTabs.find((t) => t.tabId === wizState.selectedTabId) || wizState.openTabs[0];
    if (tab) {
      wizState.selectedTabId = tab.tabId;
      wizState.domain = tab.domain;
      wizState.siteUrl = tab.url;
      if (!wizState.siteNameManual) {
        wizState.siteName = tab.friendlyName;
      }
    }
  } else {
    const parsed = parseSiteAddress(wizState.manualUrl);
    wizState.domain = parsed.domain;
    wizState.siteUrl = parsed.siteUrl;
    const permDomEl = $('wizPermDomain');
    if (permDomEl) permDomEl.textContent = parsed.domain || '所选域名';
    if (!wizState.siteNameManual && parsed.domain) {
      wizState.siteName = deriveFriendlySiteName('', parsed.domain);
    }
  }
}

function stopWizardCountdown() {
  if (wizCountdownTimer) {
    clearInterval(wizCountdownTimer);
    wizCountdownTimer = null;
  }
}

function startWizardCountdown() {
  stopWizardCountdown();
  wizCountdownTimer = setInterval(() => {
    if (!isWizardOpen() || wizState.step !== 2) {
      stopWizardCountdown();
      return;
    }
    updateWizardSniffCountdownText();
  }, 1000);
}

function getWizardSnifferRemainingSec() {
  const sniffer = currentData && currentData.sniffer;
  if (!sniffer || sniffer.targetSiteId !== WIZARD_SNIFF_KEY) return 0;
  return Math.max(0, Math.ceil((sniffer.activeUntil - Date.now()) / 1000));
}

function updateWizardSniffCountdownText() {
  const el = $('wizCountdownText');
  const leadEl = $('wizListenLead');
  const dotEl = $('wizListenDot');
  if (!el) return;
  const sec = getWizardSnifferRemainingSec();
  if (sec > 0) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    if (leadEl) leadEl.textContent = '正在监听';
    if (dotEl) {
      dotEl.classList.add('wiz-pulse-dot');
      dotEl.style.background = 'var(--terracotta)';
      dotEl.style.animation = '';
    }
    el.textContent = `剩余 ${m}:${s}`;
    el.style.color = 'var(--terracotta)';
  } else {
    if (leadEl) leadEl.textContent = '监听已停止';
    if (dotEl) {
      dotEl.style.background = 'var(--ink-faint)';
      dotEl.style.animation = 'none';
    }
    el.textContent = '点击右侧「重新计时」可继续监听';
    el.style.color = 'var(--ink-muted)';
  }
}

function getWizardCandidates() {
  const sniffer = currentData && currentData.sniffer;
  if (!sniffer || !sniffer.candidatesBySite) return [];
  return sniffer.candidatesBySite[WIZARD_SNIFF_KEY] || [];
}

function buildWizardCandidateSiteCfg(cand) {
  return {
    id: `wiz_probe_${Date.now()}`,
    name: wizState.siteName || wizState.domain || '新网站',
    domain: wizState.domain,
    siteUrl: wizState.siteUrl,
    enabled: false,
    method: cand.method || 'GET',
    endpointPath: cand.pathWithQuery || '/',
    contentType: cand.contentType || 'application/json; charset=UTF-8',
    postBody: cand.body || '{}',
    customHeaders: cand.capturedHeaders || '',
    expiredKeywords: '',
    successKeywords: ''
  };
}

function getWizardActiveTiming() {
  if (wizState.presetId === 'custom') {
    const idleMin = Math.max(1, Math.min(120, Math.round(Number(wizState.customIdleMin) || 60)));
    const intervalMin = Math.max(1, Math.min(120, Math.round(Number(wizState.customIntervalMin) || 60)));
    return { name: '自定义', idleMin, intervalMin };
  }
  const preset = WIZARD_PRESETS.find((p) => p.id === wizState.presetId) || WIZARD_PRESETS[0];
  return { name: preset.name, idleMin: preset.idleMin, intervalMin: preset.intervalMin };
}

function getWizardChosenEndpointSummary() {
  if (wizState.selectedCand) {
    return {
      method: wizState.selectedCand.method || 'GET',
      endpointPath: wizState.selectedCand.pathWithQuery || '/',
      contentType: wizState.selectedCand.contentType || 'application/json; charset=UTF-8',
      postBody: wizState.selectedCand.body || '{}',
      customHeaders: wizState.selectedCand.capturedHeaders || '',
      successKeywords: (wizState.useAutoWhitelist && wizState.candTestResults[wizState.selectedCandKey] && wizState.candTestResults[wizState.selectedCandKey].suggestedWhitelist) || ''
    };
  }
  if (wizState.fallbackMode === 'manual') {
    const rawPath = (wizState.manualPath || '').trim() || '/';
    return {
      method: wizState.manualMethod || 'GET',
      endpointPath: rawPath.startsWith('/') ? rawPath : `/${rawPath}`,
      contentType: 'application/json; charset=UTF-8',
      postBody: '{}',
      customHeaders: '',
      successKeywords: ''
    };
  }
  let pagePath = '/';
  try {
    if (wizState.siteUrl) {
      const u = new URL(wizState.siteUrl);
      pagePath = (u.pathname || '/') + (u.search || '');
    }
  } catch { /* ignore */ }
  return {
    method: 'GET',
    endpointPath: pagePath,
    contentType: 'application/json; charset=UTF-8',
    postBody: '{}',
    customHeaders: '',
    successKeywords: ''
  };
}

function renderWizardStepper() {
  const steps = [
    { num: 1, label: '选网站并授权' },
    { num: 2, label: '自动找接口' },
    { num: 3, label: '选节奏并开启' }
  ];
  $('wizStepper').innerHTML = steps.map((s) => {
    const cls = wizState.step > s.num ? 'is-done' : (wizState.step === s.num ? 'is-active' : '');
    const badge = wizState.step > s.num ? '✓' : String(s.num);
    return `<div class="wiz-step-pill ${cls}">
      <span class="wiz-step-badge">${badge}</span>
      <span class="wiz-step-label">${escapeHtml(s.label)}</span>
    </div>`;
  }).join('');
}

function renderWizardStep2CandidatesHtml() {
  const allList = getWizardCandidates();
  const visible = allList.filter((c) => wizState.showRisky || c.level !== 'risky');

  if (allList.length === 0) {
    return `<div class="wiz-wait-box">
      <div style="font-size:13px;font-weight:600;color:var(--ink);">正在等待来自 <span style="font-family:var(--font-mono);">${escapeHtml(wizState.domain)}</span> 的只读请求…</div>
      <div style="font-size:12px;color:var(--ink-muted);margin-top:6px;line-height:1.55;">
        请切换到「${escapeHtml(wizState.siteName || wizState.domain)}」网页，随便点一下 <strong>个人头像、消息通知或刷新列表</strong>，这里会实时列出推荐只读接口。
      </div>
      <div style="margin-top:12px;">
        <button type="button" class="sm primary" data-wiz-action="focus-tab">切换到该网页 ↗</button>
      </div>
    </div>`;
  }

  if (visible.length === 0) {
    return `<div class="wiz-warn-note" style="flex-direction:column;gap:8px;">
      <div style="font-weight:600;">仅捕获到 ${allList.length} 条疑似写操作/退出接口，已自动安全隐藏</div>
      <div style="color:var(--ink-secondary);">
        为避免后台定时保活误触发保存、提交或退出登录，常在线默认过滤写操作接口。请切回网页点一下 <strong>纯查看类功能</strong>（如消息铃铛、个人资料、刷新列表）。
      </div>
      <div class="btn-row">
        <button type="button" class="sm" data-wiz-action="focus-tab">切回网页重试 ↗</button>
        <button type="button" class="sm" data-wiz-action="toggle-risky">仍要查看已过滤接口</button>
      </div>
    </div>`;
  }

  return `<div class="wiz-cand-list">${visible.map((c) => {
    const key = c.key;
    const isSelected = wizState.selectedCandKey === key;
    const testRes = wizState.candTestResults[key];
    const isOpen = !!wizState.expandedDetails[key];
    const tagClass = c.level === 'recommended' ? 'tag-recommended' : (c.level === 'risky' ? 'tag-risky' : 'tag-neutral');
    const safePath = sanitizeUrlUnified(c.pathWithQuery, { mode: 'display' }) || c.pathWithQuery;
    const btnText = testRes && testRes.testing
      ? '测试中...'
      : (isSelected ? '✓ 已测通并选用' : '测试并选用');

    let verifyHtml = '';
    if (testRes && !testRes.testing) {
      if (testRes.ok && !testRes.expiredReason) {
        verifyHtml = `<div class="wiz-cand-verify">
          <div style="color:var(--sage);font-weight:600;">
            ✓ 接口连通测试通过（HTTP ${escapeHtml(testRes.status)} · ${escapeHtml(testRes.elapsed)}ms · 未见登录失效提示）
          </div>
          ${testRes.suggestedWhitelist ? `
            <label class="wiz-whitelist-opt">
              <input type="checkbox" data-wiz-whitelist="1" ${wizState.useAutoWhitelist ? 'checked' : ''} />
              <span>自动启用防假 200 校验：要求响应包含 <code style="font-family:var(--font-mono);font-weight:600;color:var(--sage);">${escapeHtml(testRes.suggestedWhitelist)}</code> 才判定有效</span>
            </label>
          ` : ''}
        </div>`;
      } else {
        const errMsg = testRes.expiredReason
          ? `疑似返回登录失效特征（${testRes.expiredReason}），请换一条接口或确认网页已登录。`
          : (testRes.error || `返回异常状态 HTTP ${testRes.status}，建议换一条候选接口。`);
        verifyHtml = `<div class="wiz-cand-verify is-err">⚠️ ${escapeHtml(errMsg)}</div>`;
      }
    }

    const detailHtml = isOpen ? `<div class="wiz-detail-box">
      <div>Method: ${escapeHtml(c.method)}</div>
      ${c.body ? `<div>Body: ${escapeHtml(String(c.body).slice(0, 260))}${String(c.body).length > 260 ? '...' : ''}</div>` : ''}
      ${c.capturedHeaders ? `<div>Headers: ${escapeHtml(String(c.capturedHeaders).slice(0, 220))}${String(c.capturedHeaders).length > 220 ? '...' : ''}</div>` : ''}
    </div>` : '';

    return `<div class="wiz-cand-card ${c.level === 'recommended' ? 'is-rec' : ''} ${isSelected ? 'is-selected' : ''}">
      <div class="wiz-cand-top">
        <div style="min-width:0;flex:1;">
          <div>
            <span class="tag ${tagClass}">${escapeHtml(c.tag || '候选')}</span>
            <span class="tag tag-method">${escapeHtml(c.method)}</span>
            <span class="muted">HTTP ${escapeHtml(c.statusCode)} · 命中 ${escapeHtml(c.hits)} 次</span>
          </div>
          <div class="wiz-cand-path" title="${escapeHtml(safePath)}">${escapeHtml(safePath)}</div>
        </div>
        <button type="button" class="sm ${isSelected ? 'primary' : ''}" data-wiz-test-cand="${escapeHtml(key)}" ${testRes && testRes.testing ? 'disabled' : ''}>${btnText}</button>
      </div>
      ${verifyHtml}
      <button type="button" class="wiz-detail-toggle" data-wiz-detail="${escapeHtml(key)}">${isOpen ? '▾ 收起技术细节' : '▸ 查看技术细节（方法 / 请求体 / 请求头）'}</button>
      ${detailHtml}
    </div>`;
  }).join('')}</div>`;
}

function updateWizardStep2NextBtn() {
  const nextBtn = $('btnWizStep2Next');
  const hintEl = $('wizStep2Hint');
  if (!nextBtn) return;
  const canNext = Boolean(
    wizState.selectedCand ||
    (wizState.fallbackMode === 'manual' && (wizState.manualPath || '').trim().length > 0) ||
    wizState.fallbackMode === 'page'
  );
  nextBtn.disabled = !canNext;
  if (hintEl) {
    hintEl.style.display = canNext ? 'none' : 'inline';
  }
}

function syncWizardLiveSniffer(data) {
  if (!isWizardOpen() || wizState.step !== 2) return;
  updateWizardSniffCountdownText();
  const listWrap = $('wizCandContainer');
  if (listWrap) {
    listWrap.innerHTML = renderWizardStep2CandidatesHtml();
  }
  updateWizardStep2NextBtn();
}

function renderWizard() {
  renderWizardStepper();
  const titleEl = $('wizTitle');
  const subEl = $('wizSub');
  const bodyEl = $('wizBody');
  const footEl = $('wizFooter');

  if (wizState.step === 1) {
    titleEl.textContent = '新增保活网站';
    subEl.textContent = '第 1 步：选择要守护的网站，稍后浏览器将仅对该域名请求访问权限';

    const hasTabs = wizState.openTabs.length > 0;
    const modeTabsHtml = hasTabs
      ? `<div class="wiz-mode-tabs" role="tablist">
          <button type="button" class="wiz-mode-btn ${wizState.inputMode === 'tabs' ? 'active' : ''}" data-wiz-mode="tabs">从已打开的网页选择（推荐）</button>
          <button type="button" class="wiz-mode-btn ${wizState.inputMode === 'manual' ? 'active' : ''}" data-wiz-mode="manual">手动粘贴网址</button>
        </div>`
      : '';

    let sourceHtml = '';
    if (wizState.inputMode === 'tabs' && hasTabs) {
      sourceHtml = `
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;font-size:12px;color:var(--ink-muted);">
            <span>检测到 ${wizState.openTabs.length} 个尚未守护的已打开标签页</span>
            <span>点击即可自动填入</span>
          </div>
          <div class="wiz-tab-list">
            ${wizState.openTabs.map((t) => {
              const sel = wizState.selectedTabId === t.tabId;
              const favHtml = renderFaviconHtml({ name: t.friendlyName, domain: t.domain, siteUrl: t.url }, { sizeClass: 'fav-sm', cachedFavIconUrl: t.favIconUrl });
              const safeUrl = sanitizeUrlUnified(t.url, { mode: 'display' }) || t.url;
              return `<div class="wiz-tab-item ${sel ? 'selected' : ''}" data-wiz-pick-tab="${t.tabId}" role="button" tabindex="0">
                <div class="wiz-tab-left">
                  ${favHtml}
                  <div class="wiz-tab-info">
                    <div class="wiz-tab-title">${escapeHtml(t.friendlyName)}</div>
                    <div class="wiz-tab-url" title="${escapeHtml(safeUrl)}">${escapeHtml(safeUrl)}</div>
                  </div>
                </div>
                <span class="wiz-radio-dot">${sel ? '✓' : ''}</span>
              </div>`;
            }).join('')}
          </div>
        </div>`;
    } else {
      sourceHtml = `
        <div class="field" style="margin-bottom:0;">
          <label for="wizManualUrl">粘贴网站地址或域名</label>
          <input id="wizManualUrl" type="text" value="${escapeHtml(wizState.manualUrl)}" placeholder="例如：https://erp.company.com/home" />
          <div class="muted" style="margin-top:5px;">
            ${hasTabs ? '支持带路径的完整网址，系统会自动识别域名。' : '当前浏览器未打开新的网页标签；请直接粘贴要守护的网址，或先打开该网页后重试。'}
          </div>
        </div>`;
    }

    const permHtml = wizState.permDenied
      ? `<div class="wiz-warn-note">
          <div>
            <strong>尚未获得域名 ${escapeHtml(wizState.domain)} 的访问授权</strong>
            <div style="margin-top:2px;color:var(--ink-secondary);">请点击右下角按钮再次授权并在浏览器弹窗中选择「允许」，扩展仅访问此域名用于只读保活与接口探测。</div>
          </div>
        </div>`
      : `<div class="wiz-info-note">
          <span>🔒</span>
          <span>最小权限说明：下一步仅向 <strong id="wizPermDomain" style="font-family:var(--font-mono);color:var(--ink-secondary);">${escapeHtml(wizState.domain || '所选域名')}</strong> 申请单域名访问权限，不会读取其他网站数据。</span>
        </div>`;

    bodyEl.innerHTML = `<div class="wiz-section-gap">
      ${modeTabsHtml}
      ${sourceHtml}
      <div class="name-tag-grid">
        <div class="field" style="margin-bottom:0;">
          <label for="wizSiteName">显示名称（可修改）</label>
          <input id="wizSiteName" class="text-normal" type="text" value="${escapeHtml(wizState.siteName)}" placeholder="例如：公司 ERP / OA 系统" />
        </div>
        <div class="field" style="margin-bottom:0;">
          <label for="wizEnvTag">标签（可选）</label>
          <input id="wizEnvTag" class="text-normal" type="text" maxlength="10" list="envTagPresets" value="${escapeHtml(wizState.envTag)}" placeholder="生产/测试" />
        </div>
      </div>
      ${permHtml}
    </div>`;

    footEl.innerHTML = `
      <button type="button" class="wiz-link-escape" data-wiz-action="escape-advanced">我熟悉接口参数，直接用高级表单</button>
      <button type="button" id="btnWizStep1Next" class="primary" data-wiz-action="step1-next">下一步：授权并查找接口 →</button>
    `;
  } else if (wizState.step === 2) {
    titleEl.textContent = `为「${wizState.siteName || wizState.domain}」查找保活方式`;
    subEl.textContent = '第 2 步：自动监听并筛出安全只读接口，无需手写路径或请求体';

    bodyEl.innerHTML = `<div class="wiz-section-gap">
      <div class="wiz-sniff-bar">
        <div style="display:flex;align-items:center;gap:8px;">
          <span id="wizListenDot" class="wiz-pulse-dot" aria-hidden="true"></span>
          <span><span id="wizListenLead">正在监听</span> <strong style="font-family:var(--font-mono);">${escapeHtml(wizState.domain)}</strong> · <strong id="wizCountdownText" style="font-family:var(--font-mono);">准备中...</strong></span>
        </div>
        <div class="btn-row">
          <button type="button" class="sm" data-wiz-action="focus-tab">切回该网页 ↗</button>
          <button type="button" class="sm" data-wiz-action="restart-sniff">重新计时</button>
        </div>
      </div>

      <div style="font-size:12.5px;color:var(--ink-secondary);line-height:1.5;">
        操作提示：切到「${escapeHtml(wizState.siteName || wizState.domain)}」网页，随便点一下 <strong>个人头像、消息通知或刷新列表</strong>，下面选一条推荐接口点「测试并选用」即可。
      </div>

      <div id="wizCandContainer">${renderWizardStep2CandidatesHtml()}</div>

      <div class="wiz-fallback-bar">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
          <span class="muted">没找到合适接口？</span>
          <button type="button" class="wiz-link-escape" data-wiz-fallback="manual" style="${wizState.fallbackMode === 'manual' ? 'color:var(--sage);font-weight:600;' : ''}">手动填接口路径</button>
          <span style="color:var(--border-strong);">·</span>
          <button type="button" class="wiz-link-escape" data-wiz-fallback="page" style="${wizState.fallbackMode === 'page' ? 'color:var(--sage);font-weight:600;' : ''}">暂不探测，用页面地址尝试</button>
        </div>

        ${wizState.fallbackMode === 'manual' ? `
          <div class="wiz-fallback-panel">
            <div style="display:grid;grid-template-columns:100px 1fr auto;gap:8px;align-items:center;">
              <select id="wizManualMethod">
                <option value="GET" ${wizState.manualMethod === 'GET' ? 'selected' : ''}>GET</option>
                <option value="POST" ${wizState.manualMethod === 'POST' ? 'selected' : ''}>POST</option>
              </select>
              <input id="wizManualPath" type="text" value="${escapeHtml(wizState.manualPath)}" placeholder="/api/user/heartbeat" />
              <button type="button" class="sm" data-wiz-action="test-manual-path">测试</button>
            </div>
            ${wizState.manualTestMsg ? `
              <div style="margin-top:8px;font-size:12px;color:${wizState.manualTestMsg.ok ? 'var(--sage)' : 'var(--brick)'};">${escapeHtml(wizState.manualTestMsg.text)}</div>
            ` : '<div class="muted" style="margin-top:6px;">填写相对路径（以 / 开头）；若需自定义 POST 请求体或请求头，保存后可在「网站」页补充。</div>'}
          </div>
        ` : ''}

        ${wizState.fallbackMode === 'page' ? `
          <div class="wiz-warn-note" style="margin-top:10px;flex-direction:column;gap:3px;">
            <strong>提示：将直接定时请求页面地址（GET）</strong>
            <span style="color:var(--ink-secondary);">仅适合传统服务端渲染网站。现代单页后台（如 ERP/OA）请求首页常返回静态 HTML 壳（假 200），有条件时仍建议优先自动探测只读接口。</span>
          </div>
        ` : ''}
      </div>
    </div>`;

    footEl.innerHTML = `
      <button type="button" data-wiz-action="goto-step1">← 上一步</button>
      <div class="btn-row" style="align-items:center;">
        <span id="wizStep2Hint" class="muted">请先测试并选用一条接口</span>
        <button type="button" id="btnWizStep2Next" class="primary" data-wiz-action="goto-step3">下一步：设置节奏 →</button>
      </div>
    `;

    updateWizardSniffCountdownText();
    updateWizardStep2NextBtn();
    startWizardCountdown();
  } else if (wizState.step === 3) {
    stopWizardCountdown();
    titleEl.textContent = '选择保活节奏并开启守护';
    subEl.textContent = '第 3 步：选一档适合该系统的频率，其余技术细节已自动为你配好';

    const chosen = getWizardChosenEndpointSummary();
    const safeEndpoint = sanitizeUrlUnified(chosen.endpointPath, { mode: 'display' }) || chosen.endpointPath;
    const isCustom = wizState.presetId === 'custom';
    const customIdleVal = Math.max(1, Math.min(120, Math.round(Number(wizState.customIdleMin) || 60)));
    const customIntervalVal = Math.max(1, Math.min(120, Math.round(Number(wizState.customIntervalMin) || 60)));

    bodyEl.innerHTML = `<div class="wiz-section-gap">
      <div>
        <div style="font-size:12px;font-weight:600;color:var(--ink-secondary);margin-bottom:8px;">保活频率（可选择预设或自定义分钟数）</div>
        <div class="wiz-preset-grid">
          ${WIZARD_PRESETS.map((p) => {
            const active = wizState.presetId === p.id;
            return `<div class="wiz-preset-card ${active ? 'selected' : ''}" data-wiz-preset="${p.id}" role="button" tabindex="0">
              <div class="wiz-preset-head">
                <span>${escapeHtml(p.name)}</span>
                ${p.badge ? `<span class="wiz-preset-badge">${escapeHtml(p.badge)}</span>` : ''}
              </div>
              <div class="wiz-preset-rate">闲置 ${p.idleMin}m · 每 ${p.intervalMin}m</div>
              <div class="wiz-preset-desc">${escapeHtml(p.desc)}</div>
            </div>`;
          }).join('')}
          <div class="wiz-preset-card is-custom-card ${isCustom ? 'selected' : ''}" data-wiz-preset="custom" role="button" tabindex="0">
            <div class="wiz-preset-head">
              <span style="display:inline-flex;align-items:center;gap:5px;">
                <svg class="ic ic-xs" viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2"/></svg>
                <span>自定义</span>
              </span>
              <span class="wiz-custom-pill">自由调节</span>
            </div>
            <div id="wizCustomRatePreview" class="wiz-preset-rate">闲置 ${customIdleVal}m · 每 ${customIntervalVal}m</div>
            <div class="wiz-preset-desc">按系统超时规律自由填写闲置阈值与保活间隔（1–120 分钟）。</div>
          </div>
        </div>

        ${isCustom ? `
          <div class="wiz-custom-timing-panel">
            <div class="grid-2">
              <div class="field" style="margin-bottom:0;">
                <label for="wizCustomIdle">闲置触发阈值（分钟）</label>
                <input id="wizCustomIdle" type="number" min="1" max="120" value="${escapeHtml(wizState.customIdleMin)}" />
              </div>
              <div class="field" style="margin-bottom:0;">
                <label for="wizCustomInterval">保活执行间隔（分钟）</label>
                <input id="wizCustomInterval" type="number" min="1" max="120" value="${escapeHtml(wizState.customIntervalMin)}" />
              </div>
            </div>
            <div id="wizCustomIntervalWarn" class="warn-inline" style="display:${customIntervalVal < 3 ? 'block' : 'none'};margin-top:8px;">⚠️ 小于 3 分钟仅建议短时测试，日常建议 10~15 分钟。</div>
          </div>
        ` : ''}
      </div>

      <div>
        <div style="font-size:12px;font-weight:600;color:var(--ink-secondary);margin-bottom:8px;">该网站的桌面通知</div>
        <div class="wiz-notify-grid">
          ${[
            { id: 'inherit', label: '跟随全局默认' },
            { id: 'expired_only', label: '仅掉线时提醒' },
            { id: 'silent', label: '静默（仅记日志）' }
          ].map((opt) => `<button type="button" class="wiz-notify-btn ${wizState.notifyMode === opt.id ? 'selected' : ''}" data-wiz-notify="${opt.id}">${opt.label}</button>`).join('')}
        </div>
      </div>

      <div class="wiz-summary-card">
        <div style="font-weight:600;color:var(--ink);margin-bottom:4px;">配置摘要（已自动启用最佳实践）</div>
        <div>网站：<strong>${escapeHtml(wizState.siteName)}</strong> · 域名：<span style="font-family:var(--font-mono);">${escapeHtml(wizState.domain)}</span></div>
        <div style="font-family:var(--font-mono);font-size:11.5px;margin-top:2px;word-break:break-all;">接口：${escapeHtml(chosen.method)} ${escapeHtml(safeEndpoint)}</div>
        <div style="margin-top:6px;color:var(--sage);font-size:11.5px;">
          ✓ 已自动开启：重登自动刷新 Token、前端无害活跃信号${chosen.successKeywords ? `、防假 200 校验（${escapeHtml(chosen.successKeywords)}）` : ''}。完成后可随时在「网站」页微调。
        </div>
      </div>
    </div>`;

    footEl.innerHTML = `
      <button type="button" data-wiz-action="goto-step2">← 上一步</button>
      <button type="button" class="primary" data-wiz-action="finish" ${wizState.saving ? 'disabled' : ''}>${wizState.saving ? '保存中...' : '✓ 完成并开始守护'}</button>
    `;
  }
}

async function openAddSiteWizard({ preselectTabId = null, preselectUrl = '' } = {}) {
  stopWizardCountdown();
  const openTabs = await collectWizardOpenTabs(preselectTabId, preselectUrl);

  wizState.open = true;
  wizState.step = 1;
  wizState.openTabs = openTabs;
  wizState.siteNameManual = false;
  wizState.envTag = '';
  wizState.permDenied = false;
  wizState.draftSniffStarted = false;
  wizState.showRisky = false;
  wizState.selectedCandKey = '';
  wizState.selectedCand = null;
  wizState.candTestResults = {};
  wizState.useAutoWhitelist = true;
  wizState.expandedDetails = {};
  wizState.fallbackMode = '';
  wizState.manualMethod = 'GET';
  wizState.manualPath = '/api/user/heartbeat';
  wizState.manualTestMsg = null;
  wizState.presetId = 'standard';
  wizState.customIdleMin = 60;
  wizState.customIntervalMin = 60;
  wizState.notifyMode = 'inherit';
  wizState.saving = false;

  if (openTabs.length > 0 && (!preselectUrl || openTabs.some((t) => t.isPreselected))) {
    wizState.inputMode = 'tabs';
    const pre = openTabs.find((t) => t.isPreselected) || openTabs[0];
    wizState.selectedTabId = pre.tabId;
    wizState.manualUrl = '';
    wizState.siteName = pre.friendlyName;
    wizState.domain = pre.domain;
    wizState.siteUrl = pre.url;
  } else {
    wizState.inputMode = 'manual';
    wizState.selectedTabId = null;
    wizState.manualUrl = preselectUrl || '';
    const parsed = parseSiteAddress(wizState.manualUrl);
    wizState.domain = parsed.domain;
    wizState.siteUrl = parsed.siteUrl;
    wizState.siteName = parsed.domain ? deriveFriendlySiteName('', parsed.domain) : '';
  }

  $('addSiteWizardModal').classList.add('show');
  renderWizard();
}

async function closeAddSiteWizard(stopDraft = true) {
  stopWizardCountdown();
  const shouldStop = stopDraft && wizState.draftSniffStarted;
  wizState.open = false;
  wizState.draftSniffStarted = false;
  $('addSiteWizardModal').classList.remove('show');
  if (shouldStop) {
    await chrome.runtime.sendMessage({ type: 'STOP_SNIFFER', clearDraft: true }).catch(() => {});
    await loadAll(false);
  }
}

async function focusWizardTargetTab() {
  const allTabs = await chrome.tabs.query({}).catch(() => []);
  let target = wizState.selectedTabId ? allTabs.find((t) => t.id === wizState.selectedTabId) : null;
  if (!target && wizState.domain) {
    target = allTabs.find((t) => {
      if (!t.url || !/^https?:\/\//i.test(t.url)) return false;
      try { return matchSiteDomainLocal(new URL(t.url), wizState.domain); } catch { return false; }
    });
  }
  if (target) {
    await chrome.tabs.update(target.id, { active: true }).catch(() => {});
    if (target.windowId) {
      await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
    }
    return;
  }
  if (wizState.siteUrl) {
    await chrome.tabs.create({ url: wizState.siteUrl }).catch(() => {});
  } else {
    setToast('未找到已打开的目标网页，请先在浏览器打开并登录该网站', 'warn');
  }
}

async function handleWizardStep1Next() {
  syncWizardTargetFromStep1();
  const name = (wizState.siteName || '').trim();
  const domain = normalizeDomain(wizState.domain);
  if (!domain) {
    setToast('请先选择一个已打开的网页，或输入有效的网站地址', 'err');
    return;
  }
  if (!name) {
    wizState.siteName = deriveFriendlySiteName('', domain);
  }
  wizState.domain = domain;

  const granted = await requestDomainPermission(domain);
  if (!granted) {
    wizState.permDenied = true;
    renderWizard();
    return;
  }

  wizState.permDenied = false;
  const resp = await chrome.runtime.sendMessage({
    type: 'START_SNIFFER',
    draftDomain: domain,
    durationSec: 120,
    clearPrevious: true
  }).catch(() => null);
  if (!resp || !resp.ok) {
    setToast((resp && resp.error) || '启动探测失败，请重试', 'err');
    return;
  }
  if (!resp.sniffer || resp.sniffer.targetSiteId !== WIZARD_SNIFF_KEY) {
    setToast('后台服务尚未重载到最新版本，请到扩展管理页（edge://extensions）点击「常在线」的刷新按钮后再试', 'err');
    return;
  }
  if (currentData) currentData.sniffer = resp.sniffer;
  wizState.draftSniffStarted = true;
  wizState.step = 2;
  renderWizard();
  loadAll(false);
  setToast(`已获得 ${domain} 授权，已自动开启 2 分钟只读探测`, 'ok');
}

async function handleWizardTestAndSelectCandidate(key) {
  const cand = getWizardCandidates().find((c) => c.key === key);
  if (!cand) return;

  wizState.candTestResults[key] = { testing: true };
  syncWizardLiveSniffer(currentData);

  const siteCfg = buildWizardCandidateSiteCfg(cand);
  const resp = await chrome.runtime.sendMessage({
    type: 'TEST_ENDPOINT',
    siteCfg,
    origin: cand.origin
  }).catch(() => null);

  if (!resp || !resp.ok) {
    wizState.candTestResults[key] = {
      testing: false,
      ok: false,
      error: (resp && resp.error) || '测试请求失败，请确认网页已打开并登录'
    };
    syncWizardLiveSniffer(currentData);
    return;
  }

  const r = resp.result || {};
  const suggestedWhitelist = (r.ok && !r.expiredReason) ? extractSuggestedSuccessKeyword(r.preview) : '';
  wizState.candTestResults[key] = {
    testing: false,
    ok: !!r.ok,
    status: r.status,
    elapsed: r.elapsed,
    expiredReason: r.expiredReason || '',
    suggestedWhitelist
  };

  if (r.ok && !r.expiredReason) {
    wizState.selectedCandKey = key;
    wizState.selectedCand = cand;
    wizState.fallbackMode = '';
    wizState.useAutoWhitelist = !!suggestedWhitelist;
    setToast(`接口测试通过（HTTP ${r.status} · ${r.elapsed}ms）`, 'ok');
  } else if (wizState.selectedCandKey === key) {
    wizState.selectedCandKey = '';
    wizState.selectedCand = null;
  }
  syncWizardLiveSniffer(currentData);
}

async function handleWizardFinish() {
  if (wizState.saving) return;
  wizState.saving = true;
  renderWizard();

  try {
    const timing = getWizardActiveTiming();
    const chosen = getWizardChosenEndpointSummary();
    const site = {
      id: `site_${Date.now()}`,
      name: (wizState.siteName || wizState.domain || '新网站').trim(),
      envTag: (wizState.envTag || '').trim().slice(0, 12),
      domain: wizState.domain,
      siteUrl: wizState.siteUrl,
      enabled: true,
      pokeFrontend: true,
      autoSyncToken: true,
      idleMin: timing.idleMin,
      intervalMin: timing.intervalMin,
      notifyMode: wizState.notifyMode || 'inherit',
      method: chosen.method,
      contentType: chosen.contentType,
      endpointPath: chosen.endpointPath,
      postBody: chosen.postBody,
      customHeaders: chosen.customHeaders,
      expiredKeywords: '',
      successKeywords: chosen.successKeywords || ''
    };

    const resp = await chrome.runtime.sendMessage({ type: 'SAVE_SITE', site });
    await chrome.runtime.sendMessage({ type: 'STOP_SNIFFER', clearDraft: true }).catch(() => {});
    wizState.draftSniffStarted = false;
    wizState.saving = false;
    const saved = (resp && resp.site) || site;
    await closeAddSiteWizard(false);
    await loadAll(false);
    setToast(`已添加并开启「${saved.name}」自动保活`, 'ok');
  } catch (err) {
    wizState.saving = false;
    renderWizard();
    setToast(err.message || '保存失败', 'err');
  }
}

$('btnWizClose').addEventListener('click', () => closeAddSiteWizard(true));

$('wizBody').addEventListener('click', async (e) => {
  const modeBtn = e.target.closest('button[data-wiz-mode]');
  if (modeBtn) {
    wizState.inputMode = modeBtn.dataset.wizMode;
    wizState.permDenied = false;
    syncWizardTargetFromStep1();
    renderWizard();
    return;
  }

  const tabItem = e.target.closest('[data-wiz-pick-tab]');
  if (tabItem) {
    wizState.selectedTabId = Number(tabItem.dataset.wizPickTab);
    wizState.siteNameManual = false;
    wizState.permDenied = false;
    syncWizardTargetFromStep1();
    renderWizard();
    return;
  }

  const testBtn = e.target.closest('button[data-wiz-test-cand]');
  if (testBtn) {
    await handleWizardTestAndSelectCandidate(testBtn.dataset.wizTestCand);
    return;
  }

  const detailBtn = e.target.closest('button[data-wiz-detail]');
  if (detailBtn) {
    const k = detailBtn.dataset.wizDetail;
    wizState.expandedDetails[k] = !wizState.expandedDetails[k];
    syncWizardLiveSniffer(currentData);
    return;
  }

  const fbBtn = e.target.closest('button[data-wiz-fallback]');
  if (fbBtn) {
    const mode = fbBtn.dataset.wizFallback;
    wizState.fallbackMode = wizState.fallbackMode === mode ? '' : mode;
    if (wizState.fallbackMode) {
      wizState.selectedCandKey = '';
      wizState.selectedCand = null;
    }
    wizState.manualTestMsg = null;
    renderWizard();
    return;
  }

  const presetCard = e.target.closest('[data-wiz-preset]');
  if (presetCard) {
    const nextId = presetCard.dataset.wizPreset;
    wizState.presetId = nextId;
    renderWizard();
    if (nextId === 'custom') {
      const idleInput = $('wizCustomIdle');
      if (idleInput) {
        idleInput.focus();
        if (typeof idleInput.select === 'function') idleInput.select();
      }
    }
    return;
  }

  const notifyBtn = e.target.closest('button[data-wiz-notify]');
  if (notifyBtn) {
    wizState.notifyMode = notifyBtn.dataset.wizNotify;
    renderWizard();
    return;
  }

  const actBtn = e.target.closest('button[data-wiz-action]');
  if (!actBtn) return;
  const act = actBtn.dataset.wizAction;
  if (act === 'focus-tab') {
    await focusWizardTargetTab();
  } else if (act === 'restart-sniff') {
    const resp = await chrome.runtime.sendMessage({
      type: 'START_SNIFFER',
      draftDomain: wizState.domain,
      durationSec: 120,
      clearPrevious: false
    }).catch(() => null);
    if (!resp || !resp.ok) {
      setToast((resp && resp.error) || '重新开始探测失败，请重试', 'err');
      return;
    }
    if (!resp.sniffer || resp.sniffer.targetSiteId !== WIZARD_SNIFF_KEY) {
      setToast('后台服务尚未重载到最新版本，请到扩展管理页（edge://extensions）点击「常在线」的刷新按钮后再试', 'err');
      return;
    }
    if (currentData) currentData.sniffer = resp.sniffer;
    wizState.draftSniffStarted = true;
    updateWizardSniffCountdownText();
    startWizardCountdown();
    loadAll(false);
    setToast('已重新开始 2 分钟只读探测', 'ok');
  } else if (act === 'toggle-risky') {
    wizState.showRisky = !wizState.showRisky;
    syncWizardLiveSniffer(currentData);
  } else if (act === 'test-manual-path') {
    const rawPath = (wizState.manualPath || '').trim();
    if (!rawPath) {
      wizState.manualTestMsg = { ok: false, text: '请先输入接口相对路径（如 /api/heartbeat）' };
      renderWizard();
      return;
    }
    wizState.manualTestMsg = { ok: true, text: '正在测试...' };
    renderWizard();
    const siteCfg = {
      id: `wiz_manual_${Date.now()}`,
      name: wizState.siteName || wizState.domain,
      domain: wizState.domain,
      siteUrl: wizState.siteUrl,
      method: wizState.manualMethod || 'GET',
      endpointPath: rawPath.startsWith('/') ? rawPath : `/${rawPath}`,
      contentType: 'application/json; charset=UTF-8',
      postBody: '{}',
      customHeaders: ''
    };
    const resp = await chrome.runtime.sendMessage({ type: 'TEST_ENDPOINT', siteCfg }).catch(() => null);
    if (!resp || !resp.ok) {
      wizState.manualTestMsg = { ok: false, text: `测试失败：${(resp && resp.error) || '请先打开并登录目标网页'}` };
    } else if (resp.result && resp.result.expiredReason) {
      wizState.manualTestMsg = { ok: false, text: `⚠️ 疑似会话失效：${resp.result.expiredReason}` };
    } else if (resp.result && resp.result.ok) {
      wizState.manualTestMsg = { ok: true, text: `✓ 测试通过（HTTP ${resp.result.status} · ${resp.result.elapsed}ms · 未见登录失效提示）` };
    } else {
      wizState.manualTestMsg = { ok: false, text: `⚠️ 返回异常状态 HTTP ${resp.result ? resp.result.status : '未知'}` };
    }
    renderWizard();
  }
});

$('wizBody').addEventListener('input', (e) => {
  if (e.target.id === 'wizManualUrl') {
    wizState.manualUrl = e.target.value;
    wizState.permDenied = false;
    const parsed = parseSiteAddress(wizState.manualUrl);
    wizState.domain = parsed.domain;
    wizState.siteUrl = parsed.siteUrl;
    const permDomEl = $('wizPermDomain');
    if (permDomEl) permDomEl.textContent = parsed.domain || '所选域名';
    if (!wizState.siteNameManual && parsed.domain) {
      wizState.siteName = deriveFriendlySiteName('', parsed.domain);
      const nameInput = $('wizSiteName');
      if (nameInput) nameInput.value = wizState.siteName;
    }
  } else if (e.target.id === 'wizSiteName') {
    wizState.siteName = e.target.value;
    wizState.siteNameManual = e.target.value.trim().length > 0;
  } else if (e.target.id === 'wizEnvTag') {
    wizState.envTag = e.target.value;
  } else if (e.target.id === 'wizManualPath') {
    wizState.manualPath = e.target.value;
    updateWizardStep2NextBtn();
  } else if (e.target.id === 'wizCustomIdle' || e.target.id === 'wizCustomInterval') {
    const rawIdle = Number($('wizCustomIdle') ? $('wizCustomIdle').value : wizState.customIdleMin);
    const rawInterval = Number($('wizCustomInterval') ? $('wizCustomInterval').value : wizState.customIntervalMin);
    if (Number.isFinite(rawIdle) && rawIdle > 0) wizState.customIdleMin = rawIdle;
    if (Number.isFinite(rawInterval) && rawInterval > 0) wizState.customIntervalMin = rawInterval;
    const timing = getWizardActiveTiming();
    const previewEl = $('wizCustomRatePreview');
    if (previewEl) previewEl.textContent = `闲置 ${timing.idleMin}m · 每 ${timing.intervalMin}m`;
    const warnEl = $('wizCustomIntervalWarn');
    if (warnEl) warnEl.style.display = timing.intervalMin < 3 ? 'block' : 'none';
  }
});

$('wizBody').addEventListener('change', (e) => {
  if (e.target.matches('input[data-wiz-whitelist]')) {
    wizState.useAutoWhitelist = e.target.checked;
  } else if (e.target.id === 'wizManualMethod') {
    wizState.manualMethod = e.target.value;
  }
});

$('wizFooter').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-wiz-action]');
  if (!btn) return;
  const act = btn.dataset.wizAction;
  if (act === 'escape-advanced') {
    syncWizardTargetFromStep1();
    const draftName = wizState.siteName;
    const draftAddr = wizState.siteUrl || wizState.domain;
    const draftTag = wizState.envTag;
    await closeAddSiteWizard(true);
    switchTab('sites', true);
    startCreateNewSite(true);
    if (draftName) $('sName').value = draftName;
    if (draftAddr) $('sDomain').value = draftAddr;
    if (draftTag) $('sEnvTag').value = draftTag;
    if (draftAddr) updateEditorFavicon({ name: draftName, domain: normalizeDomain(draftAddr), siteUrl: draftAddr }, '');
  } else if (act === 'step1-next') {
    await handleWizardStep1Next();
  } else if (act === 'goto-step1') {
    stopWizardCountdown();
    if (wizState.draftSniffStarted) {
      await chrome.runtime.sendMessage({ type: 'STOP_SNIFFER', clearDraft: true }).catch(() => {});
      wizState.draftSniffStarted = false;
    }
    wizState.step = 1;
    renderWizard();
  } else if (act === 'goto-step3') {
    wizState.step = 3;
    renderWizard();
  } else if (act === 'goto-step2') {
    wizState.step = 2;
    renderWizard();
  } else if (act === 'finish') {
    await handleWizardFinish();
  }
});

// 弹窗容器内拦截键盘事件冒泡（向导弹窗完全屏蔽快捷键与 Esc，防止误关；删除弹窗保留 Esc 关闭）
const wizModalEl = $('addSiteWizardModal');
if (wizModalEl) {
  ['keydown', 'keypress', 'keyup'].forEach((evtName) => {
    wizModalEl.addEventListener(evtName, (e) => {
      e.stopPropagation();
    });
  });
}
const delModalEl = $('deleteSiteModal');
if (delModalEl) {
  ['keydown', 'keypress', 'keyup'].forEach((evtName) => {
    delModalEl.addEventListener(evtName, (e) => {
      if (e.key !== 'Escape') {
        e.stopPropagation();
      }
    });
  });
}

// #17 键盘快捷键：弹窗打开时屏蔽全部全局快捷键（向导仅允许显式按钮关闭；删除确认框支持 Esc 关闭；拖拽时支持 Esc 取消）
document.addEventListener('keydown', (e) => {
  if (isDraggingCard || cardDrag.phase !== 'idle') {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelActiveCardDrag();
    }
    return;
  }
  if (isAnyModalOpen()) {
    if (e.key === 'Escape' && !isWizardOpen() && $('deleteSiteModal') && $('deleteSiteModal').classList.contains('show')) {
      e.preventDefault();
      closeDeleteSiteModal();
    }
    return;
  }

  if (e.isComposing || e.keyCode === 229) return;

  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
    if ($('panel-sites') && $('panel-sites').classList.contains('active')) {
      e.preventDefault();
      $('btnSaveSite').click();
    } else if ($('panel-strategy') && $('panel-strategy').classList.contains('active')) {
      e.preventDefault();
      $('btnSaveGlobal').click();
    }
    return;
  }

  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  const target = e.target;
  if (target && typeof target.closest === 'function' && target.closest('input, textarea, select, [contenteditable="true"], .modal-backdrop')) {
    return;
  }
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable)) {
    return;
  }
  const tabByKey = { '1': 'overview', '2': 'sites', '3': 'sniffer', '4': 'strategy', '5': 'logs' };
  if (tabByKey[e.key]) {
    e.preventDefault();
    switchTab(tabByKey[e.key]);
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }
});

window.addEventListener('resize', () => updateTabSlider(false));

function initAppVersion() {
  try {
    const ver = chrome.runtime.getManifest && chrome.runtime.getManifest().version;
    if (!ver) return;
    const footEl = $('optionsFooterVersion');
    if (footEl) footEl.textContent = `· v${ver}`;
  } catch { /* ignore */ }
}

async function handleRouteHash(rawHashStr, isInitial = false) {
  const rawHash = (rawHashStr || '#overview').replace(/^#/, '');
  if (rawHash === 'wizard' || rawHash.startsWith('wizard:') || rawHash.startsWith('wizard-url:')) {
    switchTab('overview', true);
    if (isInitial) {
      requestAnimationFrame(() => updateTabSlider(false));
      await loadAll(true);
    }
    if (rawHash.startsWith('wizard:')) {
      const tabId = Number(decodeURIComponent(rawHash.slice('wizard:'.length)));
      await openAddSiteWizard({ preselectTabId: Number.isFinite(tabId) ? tabId : null });
    } else if (rawHash.startsWith('wizard-url:')) {
      const url = decodeURIComponent(rawHash.slice('wizard-url:'.length));
      await openAddSiteWizard({ preselectUrl: url });
    } else {
      await openAddSiteWizard();
    }
    try { history.replaceState(null, '', '#overview'); } catch { /* ignore */ }
    return;
  }

  const [tabPart, targetSiteId] = rawHash.split(':');
  if (targetSiteId) {
    if (tabPart === 'sites') editingSiteId = decodeURIComponent(targetSiteId);
    if (tabPart === 'sniffer') snifferViewSiteId = decodeURIComponent(targetSiteId);
    if (tabPart === 'logs') selectedLogSiteId = decodeURIComponent(targetSiteId);
  }
  switchTab(tabPart || 'overview', true);
  requestAnimationFrame(() => updateTabSlider(false));
  await loadAll(isInitial);
}

// 解析深链接（支持 #sites:<siteId> / #sniffer:<siteId> / #logs:<siteId> / #wizard[:<tabId>]）
async function bootstrap() {
  initAppVersion();
  updateImportModeUI();
  await initTheme();
  await handleRouteHash(location.hash || '#overview', true);
}

window.addEventListener('hashchange', () => {
  handleRouteHash(location.hash || '#overview', false);
});

bootstrap();

// 每秒轻量更新概览页的精确倒计时（几分几秒）
setInterval(tickOverviewCountdowns, 1000);
