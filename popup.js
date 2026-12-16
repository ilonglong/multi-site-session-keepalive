const $ = (id) => document.getElementById(id);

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

let lastData = null;
let selectedLogSiteId = null; // site.id 或 '__system__'
let currentLevelFilter = 'ALL';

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
    ? '<div class="muted">该网站在当前筛选条件下暂无日志。</div>'
    : logs.map((l) => {
        const hostPart = l.host ? `[${escapeHtml(l.host)}] ` : '';
        return `<div class="log-${escapeHtml(l.level)}">[${escapeHtml(fmtLogTime(l))}] ${hostPart}[${escapeHtml(l.level)}] ${escapeHtml(l.message)}</div>`;
      }).join('');
}

function renderSiteTabsAndList() {
  const { siteSummaries, systemLogs } = lastData;

  // 若未选定日志站点，优先选第一个已打开标签页的站点，其次第一个站点，最后系统日志
  const validIds = new Set(siteSummaries.map((s) => s.site.id));
  validIds.add('__system__');
  if (!selectedLogSiteId || !validIds.has(selectedLogSiteId)) {
    const firstOpen = siteSummaries.find((s) => s.tabCount > 0);
    selectedLogSiteId = firstOpen ? firstOpen.site.id : (siteSummaries[0] ? siteSummaries[0].site.id : '__system__');
  }

  if (siteSummaries.length === 0) {
    $('sitesBox').innerHTML = '<div class="muted" style="padding:6px;">尚未配置保活网站，请点击右上角「设置页」添加。</div>';
  } else {
    $('sitesBox').innerHTML = siteSummaries.map((item) => {
      const s = item.site;
      let dotClass = 'dot-idle';
      let statusText = '未打开';
      if (!s.enabled) {
        statusText = '已暂停';
      } else if (item.tabCount > 0) {
        if (item.expired) {
          dotClass = 'dot-err';
          statusText = '会话失效';
        } else if (item.failures > 0) {
          dotClass = 'dot-warn';
          statusText = `重试中(${item.failures})`;
        } else {
          dotClass = 'dot-ok';
          statusText = `${item.tabCount}页签运行中`;
        }
      }
      const isSelected = selectedLogSiteId === s.id;
      return `<div class="site-row ${isSelected ? 'selected' : ''}" data-select-site="${escapeHtml(s.id)}">
        <div class="site-main">
          <div class="site-name-line">
            <span class="dot ${dotClass}"></span>
            <span class="site-name">${escapeHtml(s.name)}</span>
            <span class="site-domain">${escapeHtml(s.domain)}</span>
          </div>
          <div class="site-meta">${statusText} · 操作：${fmtAgo(item.lastActivity)} · 续期：${fmtAgo(item.lastSuccess)}</div>
        </div>
        <div class="site-row-btns">
          <button class="xs" data-ping-site="${escapeHtml(s.id)}" ${item.tabCount === 0 ? 'disabled title="请先打开该网站"' : ''}>手动保活</button>
          <button class="xs" data-edit-site="${escapeHtml(s.id)}" title="直达该网站设置页">编辑</button>
        </div>
      </div>`;
    }).join('');
  }

  const tabsHtml = siteSummaries.map((item) => {
    const active = selectedLogSiteId === item.site.id;
    return `<button class="log-site-tab ${active ? 'active' : ''}" data-log-tab="${escapeHtml(item.site.id)}">${escapeHtml(item.site.name)} (${item.logCount})</button>`;
  }).join('');

  const sysActive = selectedLogSiteId === '__system__';
  const sysCount = (systemLogs || []).length;
  $('logSiteTabs').innerHTML = tabsHtml +
    `<button class="log-site-tab ${sysActive ? 'active' : ''}" data-log-tab="__system__">系统 (${sysCount})</button>`;

  renderLogs();
}

async function refreshUI() {
  const data = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  lastData = data;
  const { sites, sniffer } = data;
  const enabledCount = (sites || []).filter((s) => s.enabled).length;

  const sniffing = sniffer && sniffer.activeUntil > Date.now();
  const badge = $('statusBadge');
  if (sniffing) {
    badge.textContent = '探测中';
    badge.className = 'badge badge-scan';
  } else if (!sites || sites.length === 0 || enabledCount === 0) {
    badge.textContent = '全部暂停';
    badge.className = 'badge badge-off';
  } else if (enabledCount === sites.length) {
    badge.textContent = '全部守护';
    badge.className = 'badge badge-on';
  } else {
    badge.textContent = `守护 ${enabledCount}/${sites.length}`;
    badge.className = 'badge badge-on';
  }
  $('btnEnableAll').disabled = !sites || sites.length === 0 || enabledCount === sites.length;
  $('btnDisableAll').disabled = !sites || sites.length === 0 || enabledCount === 0;

  renderSiteTabsAndList();
}

// 点击站点行切换日志，点击「保活」触发单站保活，点击「编辑」直达该站配置页
$('sitesBox').addEventListener('click', async (e) => {
  const editBtn = e.target.closest('button[data-edit-site]');
  if (editBtn) {
    e.stopPropagation();
    const siteId = editBtn.dataset.editSite;
    chrome.tabs.create({
      url: chrome.runtime.getURL(`options.html#sites:${encodeURIComponent(siteId)}`)
    });
    return;
  }
  const pingBtn = e.target.closest('button[data-ping-site]');
  if (pingBtn) {
    e.stopPropagation();
    const siteId = pingBtn.dataset.pingSite;
    selectedLogSiteId = siteId;
    pingBtn.disabled = true;
    pingBtn.textContent = '执行中';
    await chrome.runtime.sendMessage({ type: 'MANUAL_PING', siteId });
    await refreshUI();
    return;
  }
  const row = e.target.closest('.site-row[data-select-site]');
  if (row) {
    selectedLogSiteId = row.dataset.selectSite;
    renderSiteTabsAndList();
  }
});

$('logSiteTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-log-tab]');
  if (!btn) return;
  selectedLogSiteId = btn.dataset.logTab;
  renderSiteTabsAndList();
});

$('btnManualAll').addEventListener('click', async () => {
  $('btnManualAll').disabled = true;
  $('btnManualAll').textContent = '执行中...';
  await chrome.runtime.sendMessage({ type: 'MANUAL_PING' });
  $('btnManualAll').disabled = false;
  $('btnManualAll').textContent = '全部手动保活';
  await refreshUI();
});

$('btnEnableAll').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'SET_ALL_SITES_ENABLED', enabled: true });
  await refreshUI();
});

$('btnDisableAll').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'SET_ALL_SITES_ENABLED', enabled: false });
  await refreshUI();
});

$('btnOpenOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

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
  $('btnCopyLog').textContent = '已复制';
  setTimeout(() => ($('btnCopyLog').textContent = '复制当前'), 1200);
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

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.state || changes.sites || changes.globalConfig || changes.sniffer)) {
    refreshUI();
  }
});

refreshUI();
