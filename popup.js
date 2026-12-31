const $ = (id) => document.getElementById(id);

const POPUP_SENSITIVE_KEY_RE = /(token|csrf|xsrf|auth|ticket|session|sid|signature|sig|sign|nonce|pageid|contextid|kdservice|access_token|id_token|jwt|cookie|secret|apikey|api_key|access_key|secret_key|password|passwd|pwd|credential|user|uid|member|account|openid|unionid|traceid|trace_id|enterprise|tenant|hint)/i;
const POPUP_OPAQUE_SECRET_RE = /^(Bearer\s+\S+|Basic\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[A-Za-z0-9+/=_-]{64,})$/i;

const OPEN_SITE_ICON_SVG = '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M7 17L17 7"/><polyline points="8 7 17 7 17 16"/></svg>';

function sanitizePopupUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  const isAbsolute = /^https?:\/\//i.test(input);
  try {
    const u = isAbsolute ? new URL(input) : new URL(input, 'https://placeholder.local');
    let changed = false;
    if (u.username) { u.username = '***'; changed = true; }
    if (u.password) { u.password = '***'; changed = true; }
    for (const [k, v] of Array.from(u.searchParams.entries())) {
      const tv = String(v || '').trim();
      if (tv && (POPUP_SENSITIVE_KEY_RE.test(k) || POPUP_OPAQUE_SECRET_RE.test(tv))) {
        u.searchParams.set(k, '***');
        changed = true;
      }
    }
    let cleanHash = u.hash;
    if (u.hash && u.hash.length > 1) {
      const body = u.hash.slice(1);
      const qIdx = body.indexOf('?');
      if (qIdx >= 0) {
        const params = new URLSearchParams(body.slice(qIdx + 1));
        let hc = false;
        for (const [k, v] of Array.from(params.entries())) {
          const tv = String(v || '').trim();
          if (tv && (POPUP_SENSITIVE_KEY_RE.test(k) || POPUP_OPAQUE_SECRET_RE.test(tv))) {
            params.set(k, '***');
            hc = true;
          }
        }
        if (hc) { cleanHash = `#${body.slice(0, qIdx)}?${params.toString()}`; changed = true; }
      } else if (body.includes('=')) {
        const params = new URLSearchParams(body);
        let hc = false;
        for (const [k, v] of Array.from(params.entries())) {
          const tv = String(v || '').trim();
          if (tv && (POPUP_SENSITIVE_KEY_RE.test(k) || POPUP_OPAQUE_SECRET_RE.test(tv))) {
            params.set(k, '***');
            hc = true;
          }
        }
        if (hc) { cleanHash = `#${params.toString()}`; changed = true; }
      } else if (POPUP_OPAQUE_SECRET_RE.test(body.trim())) {
        cleanHash = '#***';
        changed = true;
      }
    }
    if (!changed) return input;
    if (isAbsolute) {
      const auth = (u.username || u.password) ? `${u.username}${u.password ? `:${u.password}` : ''}@` : '';
      const pathPart = (u.pathname === '/' && !u.search && !cleanHash) ? '' : `${u.pathname}${u.search}${cleanHash}`;
      return `${u.protocol}//${auth}${u.host}${pathPart}`;
    }
    return `${u.pathname}${u.search}${cleanHash}`;
  } catch {
    return input.replace(/([?&#][^=&#]*?(?:token|csrf|xsrf|auth|ticket|session|sid|sign|nonce|pageid|contextid|kdservice|jwt|cookie|secret|key|pass|pwd|uid|user|account|openid|unionid)[^=&#]*=)[^&#]*/gi, '$1***');
  }
}

let popupToastTimer = null;
function showPopupToast(text, type = 'ok') {
  const el = $('popupToast');
  if (!el) return;
  el.textContent = text;
  el.className = `popup-toast show toast-${type}`;
  if (popupToastTimer) clearTimeout(popupToastTimer);
  popupToastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 4200);
}

function formatPopupManualPingFeedback(resp) {
  const summary = resp && resp.summary;
  if (!summary) {
    return { text: '手动保活未返回执行结果，请展开日志查看', type: 'warn' };
  }
  if (summary.busy) {
    return { text: '后台保活正在执行中，请稍后再试', type: 'warn' };
  }
  if (summary.total === 0) {
    if (summary.noOpenTabs) {
      return { text: `未检测到已打开的保活站点页签（跳过 ${summary.skipped} 个）`, type: 'warn' };
    }
    return { text: `没有可执行的已启用站点（跳过 ${summary.skipped} 个）`, type: 'warn' };
  }
  const parts = [];
  if (summary.success > 0) parts.push(`成功 ${summary.success}`);
  if (summary.expired > 0) parts.push(`失效 ${summary.expired}`);
  if (summary.failed > 0) parts.push(`失败 ${summary.failed}`);
  if (summary.skipped > 0) parts.push(`跳过 ${summary.skipped}`);
  if (summary.failed === 0 && summary.expired === 0) {
    return { text: `手动保活完成：${parts.join(' · ')}`, type: 'ok' };
  }
  if (summary.success > 0) {
    return { text: `手动保活部分异常：${parts.join(' · ')}`, type: 'warn' };
  }
  return { text: `手动保活未成功：${parts.join(' · ')}`, type: 'err' };
}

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

function fmtAgoCompact(ts) {
  if (!ts) return '';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return '刚刚';
  if (sec < 3600) return `${Math.floor(sec / 60)}分钟前`;
  return `${Math.floor(sec / 3600)}小时前`;
}

let lastData = null;
let selectedLogSiteId = null; // site.id 或 '__system__'
let lastViewedSiteId = null;  // 记住切换系统日志前正在看的站点，再点可切回
let currentLevelFilter = 'ALL';
let isLogDrawerOpen = false;
let popupThemeMode = 'auto';
let quickGuardTab = null; // { tabId, title, domain, url, favIconUrl }
let isDraggingPopupRow = false;
let popupDragBlocked = false;
let draggedPopupRowEl = null;
let lastPopupSwapAt = 0;

const POPUP_THEME_ICONS = {
  auto: '<svg class="ic" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  light: '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  dark: '<svg class="ic" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
};
const POPUP_THEME_TITLES = {
  auto: '主题：跟随系统（点击切换暖纸浅色）',
  light: '主题：暖纸浅色（点击切换暖曜石深色）',
  dark: '主题：暖曜石深色（点击恢复跟随系统）'
};
const popupDarkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function applyPopupTheme(mode) {
  popupThemeMode = ['auto', 'light', 'dark'].includes(mode) ? mode : 'auto';
  const resolved = popupThemeMode === 'auto'
    ? (popupDarkMQ && popupDarkMQ.matches ? 'dark' : 'light')
    : popupThemeMode;
  document.documentElement.dataset.theme = resolved;
  const btn = $('btnPopupTheme');
  if (btn) {
    btn.innerHTML = POPUP_THEME_ICONS[popupThemeMode];
    btn.title = POPUP_THEME_TITLES[popupThemeMode];
  }
}

async function initPopupTheme() {
  try {
    const cached = localStorage.getItem('kd_uiTheme');
    if (cached) applyPopupTheme(cached);
  } catch { /* ignore */ }
  try {
    const res = await chrome.storage.local.get(['uiTheme']);
    applyPopupTheme((res && res.uiTheme) || 'auto');
  } catch {
    applyPopupTheme('auto');
  }
}

function setLogDrawerOpen(open) {
  isLogDrawerOpen = !!open;
  const card = $('popupDrawerCard');
  const toggleBtn = $('btnToggleLogDrawer');
  if (card) card.classList.toggle('is-open', isLogDrawerOpen);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isLogDrawerOpen ? 'true' : 'false');
}

function getActiveLogs() {
  if (!lastData) return [];
  if (selectedLogSiteId === '__system__') {
    return lastData.systemLogs || [];
  }
  return (lastData.logsBySite && lastData.logsBySite[selectedLogSiteId]) || [];
}

function renderLogs() {
  const logs = getActiveLogs()
    .filter((l) => currentLevelFilter === 'ALL' || l.level === currentLevelFilter)
    .slice(0, 80);

  $('logsBox').innerHTML = logs.length === 0
    ? '<div class="muted">当前筛选条件下暂无日志。</div>'
    : logs.map((l) => {
        const hostPart = l.host ? `[${escapeHtml(l.host)}] ` : '';
        return `<div class="log-${escapeHtml(l.level)}">[${escapeHtml(fmtLogTime(l))}] ${hostPart}[${escapeHtml(l.level)}] ${escapeHtml(l.message)}</div>`;
      }).join('');
}

function renderPopupFaviconHtml(site, cachedFavIconUrl, dotClass) {
  const cached = String(cachedFavIconUrl || '').trim();
  const pageUrl = (site && site.siteUrl) || (site && site.domain && !site.domain.startsWith('*.') ? `https://${site.domain}` : '');
  const chromeFav = pageUrl
    ? chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`)
    : '';
  const primary = cached || chromeFav;
  const fallback = cached ? chromeFav : '';
  const initial = String((site && (site.name || site.domain)) || '站').trim().charAt(0).toUpperCase() || '站';

  if (!primary) {
    return `<span class="site-fav is-fallback" aria-hidden="true">
      <span class="site-fav-fb">${escapeHtml(initial)}</span>
      <span class="dot ${dotClass}"></span>
    </span>`;
  }
  const fbAttr = fallback ? ` data-fallback-src="${escapeHtml(fallback)}"` : '';
  return `<span class="site-fav" aria-hidden="true">
    <img class="popup-fav-img" src="${escapeHtml(primary)}"${fbAttr} alt="" />
    <span class="site-fav-fb">${escapeHtml(initial)}</span>
    <span class="dot ${dotClass}"></span>
  </span>`;
}

document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.classList.contains('popup-fav-img')) return;
  if (img.dataset.fallbackSrc) {
    const next = img.dataset.fallbackSrc;
    delete img.dataset.fallbackSrc;
    img.src = next;
    return;
  }
  const wrap = img.closest('.site-fav');
  if (wrap) wrap.classList.add('is-fallback');
}, true);

const PULSE_DISPLAY_COUNT = 10;

function renderPopupPulseBars(activeItem, sysCount) {
  const barsEl = $('popupPulseBars');
  const statEl = $('popupPulseStat');
  if (!barsEl) return;

  if (!activeItem) {
    barsEl.classList.add('hidden');
    barsEl.innerHTML = '';
    clearPopupPulseWave();
    if (statEl) {
      statEl.textContent = `共 ${sysCount || 0} 条记录`;
    }
    return;
  }

  barsEl.classList.remove('hidden');
  const list = Array.isArray(activeItem.recentPulses) ? activeItem.recentPulses.slice(-PULSE_DISPLAY_COUNT) : [];
  const padCount = Math.max(0, PULSE_DISPLAY_COUNT - list.length);
  const maxMs = Math.max(400, ...list.map((p) => (p && p.ok && p.ms > 0 ? p.ms : 0)));
  const bars = [];

  for (let i = 0; i < padCount; i++) {
    bars.push('<span class="pbar" style="--bar-h:24%;" data-spark-kind="empty" data-spark-tip="暂无记录"></span>');
  }
  for (const p of list) {
    const cls = p.ok ? 'pbar-ok' : (p.expired ? 'pbar-exp' : 'pbar-warn');
    const kind = p.ok ? 'ok' : (p.expired ? 'exp' : 'warn');
    const stText = p.ok ? '保活成功' : (p.expired ? '会话失效' : '请求异常');
    const msText = p.ms > 0 ? ` · ${p.ms}ms` : '';
    const tip = `${fmtLogTime({ ts: p.ts })} · ${stText}${msText}`;
    let pct = 50;
    if (!p.ok) {
      pct = 92;
    } else if (p.ms > 0) {
      pct = Math.round(32 + Math.min(1, Math.pow(p.ms / maxMs, 0.35)) * 68);
    }
    bars.push(`<span class="pbar ${cls}" style="--bar-h:${pct}%;" data-spark-kind="${kind}" data-spark-tip="${escapeHtml(tip)}"></span>`);
  }
  barsEl.innerHTML = bars.join('');

  if (statEl) {
    const ok = activeItem.dailySuccess || 0;
    const total = ok + (activeItem.dailyFail || 0);
    const rate = total > 0 ? `${Math.round((ok / total) * 100)}%` : '--';
    statEl.textContent = `今日 ${ok} 次 · ${rate}`;
  }
}

function clearPopupPulseWave() {
  const barsEl = $('popupPulseBars');
  if (barsEl) {
    barsEl.classList.remove('is-hovering');
    barsEl.querySelectorAll('.pbar[data-dist]').forEach((b) => delete b.dataset.dist);
  }
  const tip = $('popupSparkTooltip');
  if (tip) tip.classList.remove('show');
}

function renderEnvPillHtml(tag) {
  const t = String(tag || '').trim();
  if (!t) return '';
  let cls = 'env-pill-default';
  if (/生产|正式|prod/i.test(t)) cls = 'env-pill-prod';
  else if (/测试|沙箱|预发|test|uat|dev/i.test(t)) cls = 'env-pill-test';
  return `<span class="env-pill ${cls}">${escapeHtml(t)}</span>`;
}

function renderSitesAndLogContext() {
  const { siteSummaries, systemLogs, inQuietHours } = lastData;

  const validIds = new Set(siteSummaries.map((s) => s.site.id));
  validIds.add('__system__');
  if (!selectedLogSiteId || !validIds.has(selectedLogSiteId)) {
    const firstOpen = siteSummaries.find((s) => s.tabCount > 0);
    selectedLogSiteId = firstOpen ? firstOpen.site.id : (siteSummaries[0] ? siteSummaries[0].site.id : '__system__');
  }
  if (selectedLogSiteId !== '__system__') {
    lastViewedSiteId = selectedLogSiteId;
  }

  if (siteSummaries.length === 0) {
    $('sitesBox').innerHTML = `<div class="empty-popup-box">
      <span>尚未配置保活网站，30 秒向导即可开启守护。</span>
      <button type="button" class="primary xs" data-popup-open-wizard="1">+ 向导添加</button>
    </div>`;
  } else {
    $('sitesBox').innerHTML = siteSummaries.map((item) => {
      const s = item.site;
      let dotClass = 'dot-idle';
      let rowStateClass = 'row-unopened';
      let metaClass = '';
      let metaText = '未打开';
      const renewCompact = fmtAgoCompact(item.lastSuccess);
      const renewSuffix = renewCompact ? (renewCompact === '刚刚' ? '刚刚续期' : `${renewCompact}续期`) : '等待首次续期';

      if (!s.enabled) {
        rowStateClass = 'row-paused';
        metaText = item.tabCount > 0 ? `已暂停守护 · ${item.tabCount} 页签` : '已暂停守护';
      } else if (item.tabCount === 0) {
        rowStateClass = 'row-unopened';
        metaText = renewCompact ? `未打开 · 上次续期 ${renewCompact}` : '未打开';
      } else if (item.expired) {
        dotClass = 'dot-err';
        rowStateClass = 'row-expired';
        metaClass = 'is-err';
        metaText = '登录态已失效，请切换页签检查';
      } else if (item.failures > 0) {
        dotClass = 'dot-warn';
        rowStateClass = 'row-warning';
        metaClass = 'is-warn';
        metaText = `重试中(${item.failures}) · ${renewSuffix}`;
      } else if (inQuietHours) {
        dotClass = 'dot-idle';
        rowStateClass = '';
        metaText = renewCompact ? `静默中 · 上次续期 ${renewCompact}` : '静默中';
      } else {
        dotClass = 'dot-ok';
        rowStateClass = '';
        metaText = `运行中 · ${renewSuffix}`;
      }

      const isSelected = selectedLogSiteId === s.id;
      const canOpen = !!(s.siteUrl || item.tabCount > 0);
      const safeSiteDisplay = sanitizePopupUrl(s.siteUrl || s.domain) || s.domain;
      const openTitle = !canOpen
        ? '通配符域名无固定入口地址'
        : (item.tabCount > 0 ? '切换到已打开的页签' : `打开 ${safeSiteDisplay}`);
      const rowTooltip = `${s.domain} · 操作：${fmtAgo(item.lastActivity)} · 续期：${fmtAgo(item.lastSuccess)}（点击选中，拖动排序）`;
      const tabChipHtml = item.tabCount > 1 ? `<span class="tab-chip">${item.tabCount} 页签</span>` : '';

      return `<div class="site-row ${rowStateClass} ${isSelected ? 'selected' : ''}" draggable="true" data-select-site="${escapeHtml(s.id)}" title="${escapeHtml(rowTooltip)}">
        ${renderPopupFaviconHtml(s, item.favIconUrl, dotClass)}
        <div class="site-main">
          <div class="site-name-line">
            <span class="site-name">${escapeHtml(s.name)}</span>
            ${renderEnvPillHtml(s.envTag)}
            ${tabChipHtml}
          </div>
          <div class="site-meta ${metaClass}">${escapeHtml(metaText)}</div>
        </div>
        <div class="site-row-btns">
          <button class="open-mini" type="button" data-open-site="${escapeHtml(s.id)}" ${!canOpen ? 'disabled' : ''} title="${escapeHtml(openTitle)}" aria-label="${escapeHtml(openTitle)}">${OPEN_SITE_ICON_SVG}</button>
          <label class="popup-switch" title="${s.enabled ? '保活已开启（点击暂停）' : '保活已暂停（点击开启）'}">
            <input type="checkbox" data-toggle-site="${escapeHtml(s.id)}" ${s.enabled ? 'checked' : ''} aria-label="${escapeHtml(s.name)}保活开关" />
            <span class="popup-switch-track"></span>
          </label>
        </div>
      </div>`;
    }).join('');
  }

  const sysCount = (systemLogs || []).length;
  const isSys = selectedLogSiteId === '__system__';
  const sysBtn = $('btnSysLogs');
  if (sysBtn) {
    sysBtn.textContent = isSys && lastViewedSiteId ? '回站点日志' : '系统日志';
    sysBtn.title = isSys && lastViewedSiteId
      ? '切回当前选中站点日志'
      : `查看系统调度日志 (${sysCount} 条)`;
    sysBtn.classList.toggle('active', isSys);
  }

  if (isSys) {
    $('logCtxDot').className = 'dot dot-idle';
    $('logCtxName').textContent = '系统日志';
    $('logCtxName').title = `系统调度日志 (${sysCount})`;
    renderPopupPulseBars(null, sysCount);
  } else {
    const activeItem = siteSummaries.find((x) => x.site.id === selectedLogSiteId);
    $('logCtxDot').className = activeItem && activeItem.tabCount > 0 && activeItem.site.enabled
      ? (activeItem.expired ? 'dot dot-err' : (activeItem.failures > 0 ? 'dot dot-warn' : 'dot dot-ok'))
      : 'dot dot-idle';
    const siteName = activeItem ? activeItem.site.name : '未选择';
    $('logCtxName').textContent = siteName;
    $('logCtxName').title = activeItem ? `${siteName}（共 ${activeItem.logCount} 条日志）` : '';
    renderPopupPulseBars(activeItem || null, sysCount);
  }

  renderLogs();
}

function matchPopupSiteDomain(urlObj, siteDomain) {
  const d = String(siteDomain || '').trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase();
  if (!d || !urlObj) return false;
  const host = urlObj.host.toLowerCase();
  const hostname = urlObj.hostname.toLowerCase();
  if (d.startsWith('*.')) {
    const suffix = d.slice(2);
    return hostname === suffix || hostname.endsWith(`.${suffix}`);
  }
  return host === d || hostname === d;
}

async function openOptionsHash(hashStr) {
  const targetUrl = chrome.runtime.getURL(`options.html${hashStr || ''}`);
  const baseUrl = chrome.runtime.getURL('options.html');
  const existing = await chrome.tabs.query({ url: `${baseUrl}*` }).catch(() => []);
  if (existing && existing.length > 0) {
    const t = existing[0];
    await chrome.tabs.update(t.id, { url: targetUrl, active: true }).catch(() => {});
    if (t.windowId) {
      await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    }
    return;
  }
  await chrome.tabs.create({ url: targetUrl });
}

async function refreshQuickGuardBar(sites) {
  const bar = $('popupQuickGuardBar');
  if (!bar) return;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const tab = tabs && tabs[0];
  if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    quickGuardTab = null;
    bar.classList.remove('show');
    return;
  }
  let u;
  try { u = new URL(tab.url); } catch {
    quickGuardTab = null;
    bar.classList.remove('show');
    return;
  }
  const alreadyGuarded = (sites || []).some((s) => matchPopupSiteDomain(u, s.domain));
  if (alreadyGuarded) {
    quickGuardTab = null;
    bar.classList.remove('show');
    return;
  }

  const cleanTitle = String(tab.title || u.host)
    .replace(/\s*[-–—|·]\s*(登录|首页|工作台|主页|Sign\s*in|Login|Home)\s*$/i, '')
    .trim()
    .slice(0, 26) || u.host;
  const safeDisplay = sanitizePopupUrl(tab.url) || u.host;
  quickGuardTab = {
    tabId: tab.id,
    title: cleanTitle,
    domain: u.host,
    url: tab.url,
    favIconUrl: tab.favIconUrl || ''
  };

  $('quickGuardTitle').textContent = cleanTitle;
  $('quickGuardTitle').title = cleanTitle;
  $('quickGuardDomain').textContent = `当前页面尚未加入守护 · ${u.host}`;
  $('quickGuardDomain').title = safeDisplay;

  const favWrap = $('quickGuardFav');
  const favImg = favWrap.querySelector('img');
  const favFb = favWrap.querySelector('.site-fav-fb');
  favFb.textContent = (cleanTitle[0] || u.hostname[0] || '网').toUpperCase();
  if (tab.favIconUrl && /^https?:|^data:image\//i.test(tab.favIconUrl)) {
    favWrap.classList.remove('is-fallback');
    favImg.onerror = () => favWrap.classList.add('is-fallback');
    favImg.src = tab.favIconUrl;
  } else {
    favWrap.classList.add('is-fallback');
    favImg.removeAttribute('src');
  }
  bar.classList.add('show');
}

async function refreshUI() {
  const data = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  lastData = data;
  const { sites, siteSummaries, sniffer, inQuietHours } = data;
  refreshQuickGuardBar(sites);
  const enabledCount = (sites || []).filter((s) => s.enabled).length;
  const openEnabledItems = (siteSummaries || []).filter((x) => x.site && x.site.enabled && x.tabCount > 0);
  const guardedCount = openEnabledItems.filter((x) => !x.expired && x.failures === 0 && x.hasPermission !== false).length;
  const expiredItems = openEnabledItems.filter((x) => x.expired);

  const sniffing = sniffer && sniffer.activeUntil > Date.now();
  const badge = $('statusBadge');
  badge.title = '';
  if (sniffing) {
    badge.textContent = '探测中';
    badge.className = 'badge badge-scan';
  } else if (!sites || sites.length === 0 || enabledCount === 0) {
    badge.textContent = '全部暂停';
    badge.className = 'badge badge-off';
  } else if (expiredItems.length > 0) {
    badge.textContent = `${expiredItems.length} 个失效`;
    badge.title = `以下站点登录态失效：${expiredItems.map((x) => x.site.name).join('、')}`;
    badge.className = 'badge badge-warn';
  } else if (inQuietHours) {
    badge.textContent = '静默中';
    badge.className = 'badge badge-quiet';
  } else if (guardedCount === sites.length) {
    badge.textContent = '全部守护';
    badge.className = 'badge badge-on';
  } else if (guardedCount > 0) {
    badge.textContent = `守护 ${guardedCount}/${sites.length}`;
    badge.title = `已启用 ${enabledCount}/${sites.length}，其中 ${guardedCount} 个已打开站点正在正常守护`;
    badge.className = 'badge badge-on';
  } else if (openEnabledItems.length === 0) {
    badge.textContent = '待命中';
    badge.title = `已启用 ${enabledCount}/${sites.length}，当前无已打开的启用站点`;
    badge.className = 'badge badge-quiet';
  } else {
    badge.textContent = `需关注 ${openEnabledItems.length}`;
    badge.title = `已打开的 ${openEnabledItems.length} 个启用站点存在重试或待授权状态`;
    badge.className = 'badge badge-warn';
  }

  // 会话失效提醒条（仅统计已开启保活且当前已打开网页的站点）
  const expBar = $('popupExpiredBanner');
  if (expBar) {
    if (expiredItems.length > 0) {
      const names = expiredItems.map((x) => x.site.name).join('、');
      $('popupExpiredText').textContent = `${names} 会话已失效`;
      $('popupExpiredText').title = `${expiredItems.length} 个站点会话失效：${names}`;
      expBar.classList.add('show');
    } else {
      expBar.classList.remove('show');
    }
  }

  renderSitesAndLogContext();
}

// 站点行交互：打开 / 保活开关 / 点击整行切换下方脉搏与日志 / 空态向导
$('sitesBox').addEventListener('click', async (e) => {
  if (e.target.closest('label.popup-switch, input[data-toggle-site]')) {
    e.stopPropagation();
    return;
  }
  const wizBtn = e.target.closest('button[data-popup-open-wizard]');
  if (wizBtn) {
    e.stopPropagation();
    openOptionsHash('#wizard');
    return;
  }
  const openBtn = e.target.closest('button[data-open-site]');
  if (openBtn) {
    e.stopPropagation();
    const siteId = openBtn.dataset.openSite;
    await chrome.runtime.sendMessage({ type: 'OPEN_SITE', siteId });
    return;
  }
  const row = e.target.closest('.site-row[data-select-site]');
  if (row) {
    selectedLogSiteId = row.dataset.selectSite;
    renderSitesAndLogContext();
  }
});

// 单站点保活开关切换
$('sitesBox').addEventListener('change', async (e) => {
  const sw = e.target.closest('input[data-toggle-site]');
  if (!sw) return;
  const siteId = sw.dataset.toggleSite;
  await chrome.runtime.sendMessage({ type: 'TOGGLE_SITE', siteId, enabled: sw.checked });
  await refreshUI();
});

// 弹窗站点列表上下拖拽排序（与设置页实时同步）
$('sitesBox').addEventListener('mousedown', (e) => {
  popupDragBlocked = !!e.target.closest('button, input, label.popup-switch');
});

$('sitesBox').addEventListener('dragstart', (e) => {
  const row = e.target.closest('.site-row[data-select-site]');
  if (!row || popupDragBlocked) {
    e.preventDefault();
    return;
  }
  isDraggingPopupRow = true;
  draggedPopupRowEl = row;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', row.dataset.selectSite || '');
  }
  requestAnimationFrame(() => {
    if (draggedPopupRowEl) draggedPopupRowEl.classList.add('is-dragging');
  });
});

$('sitesBox').addEventListener('dragover', (e) => {
  if (!isDraggingPopupRow || !draggedPopupRowEl) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

  const target = e.target.closest('.site-row[data-select-site]');
  if (!target || target === draggedPopupRowEl) return;

  const now = Date.now();
  if (now - lastPopupSwapAt < 70) return;

  const rect = target.getBoundingClientRect();
  const insertAfter = e.clientY > rect.top + rect.height / 2;
  lastPopupSwapAt = now;
  if (insertAfter) {
    target.after(draggedPopupRowEl);
  } else {
    target.before(draggedPopupRowEl);
  }
});

$('sitesBox').addEventListener('drop', (e) => {
  if (isDraggingPopupRow) e.preventDefault();
});

$('sitesBox').addEventListener('dragend', async () => {
  if (!isDraggingPopupRow) return;
  if (draggedPopupRowEl) draggedPopupRowEl.classList.remove('is-dragging');
  const orderedIds = Array.from($('sitesBox').querySelectorAll('.site-row[data-select-site]'))
    .map((el) => el.dataset.selectSite)
    .filter(Boolean);
  isDraggingPopupRow = false;
  draggedPopupRowEl = null;
  popupDragBlocked = false;

  const prevIds = (lastData && lastData.sites ? lastData.sites : []).map((s) => s.id);
  const changed = orderedIds.length === prevIds.length && orderedIds.some((id, i) => id !== prevIds[i]);
  if (changed) {
    await chrome.runtime.sendMessage({ type: 'REORDER_SITES_ORDER', orderedIds });
    await refreshUI();
  }
});

// 日志抽屉折叠切换
$('btnToggleLogDrawer').addEventListener('click', () => {
  setLogDrawerOpen(!isLogDrawerOpen);
});

// 系统日志切换：点击切到系统日志，再点一次切回上次查看的网站日志
$('btnSysLogs').addEventListener('click', () => {
  if (selectedLogSiteId === '__system__' && lastViewedSiteId) {
    selectedLogSiteId = lastViewedSiteId;
  } else {
    selectedLogSiteId = '__system__';
  }
  renderSitesAndLogContext();
});

$('btnPopupOpenExpired').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_EXPIRED_SITES' });
});

$('btnManualAll').addEventListener('click', async () => {
  const btn = $('btnManualAll');
  btn.disabled = true;
  btn.classList.add('is-spinning');
  const resp = await chrome.runtime.sendMessage({ type: 'MANUAL_PING' }).catch(() => null);
  btn.disabled = false;
  btn.classList.remove('is-spinning');
  await refreshUI();
  const fb = formatPopupManualPingFeedback(resp);
  showPopupToast(fb.text, fb.type);
});

$('btnQuickGuardCurrent').addEventListener('click', async () => {
  if (!quickGuardTab) return;
  await openOptionsHash(`#wizard:${encodeURIComponent(String(quickGuardTab.tabId))}`);
});

$('btnOpenOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

$('btnFooterOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

$('btnMoreLogs').addEventListener('click', () => {
  const targetId = selectedLogSiteId || '__system__';
  chrome.tabs.create({
    url: chrome.runtime.getURL(`options.html#logs:${encodeURIComponent(targetId)}`)
  });
});

// 弹窗脉搏条滑过聚光波浪 + 边界防裁切 Tooltip
$('popupPulseBars').addEventListener('mousemove', (e) => {
  const container = $('popupPulseBars');
  const bars = Array.from(container.querySelectorAll('.pbar'));
  if (bars.length === 0) return;

  container.classList.add('is-hovering');
  const cRect = container.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(0.9999, (e.clientX - cRect.left) / Math.max(1, cRect.width)));
  const focusIdx = Math.min(bars.length - 1, Math.floor(ratio * bars.length));

  bars.forEach((b, i) => {
    const d = Math.abs(i - focusIdx);
    b.dataset.dist = d <= 3 ? String(d) : 'far';
  });

  const bar = bars[focusIdx];
  const tip = $('popupSparkTooltip');
  if (bar && tip) {
    const rect = bar.getBoundingClientRect();
    $('popupSparkText').textContent = bar.dataset.sparkTip || '';
    $('popupSparkDot').className = `st-dot st-${bar.dataset.sparkKind || 'empty'}`;
    tip.classList.add('show');
    const halfW = (tip.offsetWidth || 140) / 2;
    const clampedX = Math.max(halfW + 8, Math.min(window.innerWidth - halfW - 8, rect.left + rect.width / 2));
    tip.style.left = `${clampedX}px`;
    tip.style.top = `${rect.top}px`;
  }
});

$('popupPulseBars').addEventListener('mouseleave', clearPopupPulseWave);

$('btnClearLog').addEventListener('click', async () => {
  if (!selectedLogSiteId) return;
  await chrome.runtime.sendMessage({ type: 'CLEAR_LOGS', siteId: selectedLogSiteId });
  await refreshUI();
});

$('btnCopyLog').addEventListener('click', async () => {
  const text = getActiveLogs()
    .map((l) => `[${fmtLogTime(l)}] ${l.host ? `[${l.host}] ` : ''}[${l.level}] ${l.message}`)
    .join('\n');
  await navigator.clipboard.writeText(text);
  const btn = $('btnCopyLog');
  btn.textContent = '已复制';
  setTimeout(() => (btn.textContent = '复制'), 1200);
});

$('popupFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-level]');
  if (!btn) return;
  currentLevelFilter = btn.dataset.level;
  $('popupFilters').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });
  renderLogs();
});

$('btnPopupTheme').addEventListener('click', async () => {
  const order = ['auto', 'light', 'dark'];
  const next = order[(order.indexOf(popupThemeMode) + 1) % order.length];
  applyPopupTheme(next);
  try { localStorage.setItem('kd_uiTheme', next); } catch { /* ignore */ }
  await chrome.storage.local.set({ uiTheme: next }).catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.uiTheme) {
      applyPopupTheme(changes.uiTheme.newValue || 'auto');
    }
    if (!isDraggingPopupRow && (changes.state || changes.sites || changes.globalConfig || changes.sniffer)) {
      refreshUI();
    }
  }
});

function initPopupVersion() {
  const el = $('popupVersion');
  if (!el) return;
  try {
    const ver = chrome.runtime.getManifest && chrome.runtime.getManifest().version;
    if (ver) el.textContent = `v${ver}`;
  } catch { /* ignore */ }
}

initPopupVersion();
initPopupTheme();
refreshUI();
