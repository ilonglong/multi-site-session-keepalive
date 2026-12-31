const ALARM_NAME = 'kd_keepalive_tick';
const DYNAMIC_CS_ID = 'kd-extra-domains-cs';
const MAX_LOGS_PER_SITE = 500;
const MAX_SYSTEM_LOGS = 200;
const MAX_CANDIDATES_PER_SITE = 35;
const WIZARD_SNIFF_KEY = '__wizard_draft__';

const DEFAULT_GLOBAL = {
  autoProtectDiscard: true,
  notifyOnSuccess: true,
  notifyOnExpired: true,
  logRetentionDays: 7,
  workHoursEnabled: false,
  workStart: '08:00',
  workEnd: '21:00',
  workWeekdaysOnly: false,
  retryMin: 2,
  maxFailures: 3,
  longRetryMin: 10,
  timeoutSec: 15,
  expiredKeywords: '会话已超时,会话超时,登录已失效,请重新登录,账号已在其他地方登录,KdSessionExpired,SessionTimeout,NotLogin'
};

const DEFAULT_SITES = [];

const STATIC_EXT_RE = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map|mp3|mp4|pdf|zip)(\?|$)/i;
const RISKY_RE = /(save|submit|audit|unaudit|unsubmit|delete|remove|update|insert|cancel|logout|logoff|signout|exit|commit|approve|reject|push|draft|write|create|modify|forbid|enable|disable|batch|execute|import|export)/i;
const READONLY_HINT_RE = /(get|query|list|check|heartbeat|ping|keepalive|message|notice|unread|user|info|status|context|poll|count|menu|org|session|time|version|profile|avatar|remind|notify|online)/i;
const TOKEN_KEY_RE = /(token|session|kdservice|ticket|csrf|xsrf|auth|pageid|contextid|sid|jwt|access_?key|secret|sign|nonce)/i;
const SENSITIVE_KEY_RE = /(token|csrf|xsrf|auth|ticket|session|sid|signature|sig|sign|nonce|pageid|contextid|kdservice|access_token|id_token|jwt|cookie|secret|apikey|api_key|access_key|secret_key|password|passwd|pwd|credential|user|uid|member|account|openid|unionid|traceid|trace_id|enterprise|tenant|hint)/i;
const OPAQUE_SECRET_RE = /^(Bearer\s+\S+|Basic\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[A-Za-z0-9+/=_-]{64,})$/i;
const VOLATILE_PARAM_KEY_RE = /^(_|_t|t|ts|timestamp|time|rnd|rand|random|r|nocache|cachebust|cb|v|reqid|requestid|traceid|trace_id)$/i;

const IGNORED_HEADERS = new Set([
  'accept', 'accept-encoding', 'accept-language', 'cache-control', 'connection',
  'content-length', 'content-type', 'cookie', 'dnt', 'host', 'origin', 'pragma',
  'priority', 'referer', 'user-agent', 'x-requested-with'
]);

let runningLock = false;
let cacheHydrated = false;
let cachedSnifferUntil = 0;
let cachedSnifferSiteId = '';
let cachedSnifferDraftDomain = '';
let cachedSites = [...DEFAULT_SITES];
let cachedNeedSyncUntilBySite = {};
const pendingRequests = new Map();
const lastStorageSyncCheckBySite = new Map();
let snifferWriteQueue = Promise.resolve();

function enqueueSnifferUpdate(task) {
  const run = snifferWriteQueue.then(task, task);
  snifferWriteQueue = run.catch(() => {});
  return run;
}

// ---------- 规范化与匹配工具 ----------
function normalizeDomain(raw) {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .toLowerCase();
}

function parseSiteAddress(raw) {
  const input = String(raw || '').trim();
  if (!input) return { domain: '', siteUrl: '' };

  // 通配符域名（如 *.example.com）仅用于匹配，不构造固定打开地址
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
    // 保留完整路径、查询串和 hash；仅根路径 '/' 时省去末尾多余斜杠
    const cleanUrl = (u.pathname === '/' && !u.search && !u.hash)
      ? u.origin
      : `${u.origin}${u.pathname}${u.search}${u.hash}`;
    return { domain, siteUrl: cleanUrl };
  } catch {
    const domain = normalizeDomain(input);
    return { domain, siteUrl: domain ? `https://${domain}` : '' };
  }
}

function normalizeSite(raw, fallbackIdx = 0) {
  const parsed = parseSiteAddress(raw.siteUrl || raw.domain || '');
  const domain = normalizeDomain(raw.domain || parsed.domain || '');
  const siteUrl = parsed.siteUrl || (domain && !domain.startsWith('*.') ? `https://${domain}` : '');
  const validNotifyModes = new Set(['inherit', 'all', 'expired_only', 'silent']);
  const notifyMode = validNotifyModes.has(raw.notifyMode) ? raw.notifyMode : 'inherit';
  return {
    id: String(raw.id || `site_${Date.now()}_${fallbackIdx}`),
    name: String(raw.name || domain || `网站 ${fallbackIdx + 1}`).trim(),
    envTag: String(raw.envTag || '').trim().slice(0, 12),
    enabled: raw.enabled !== false,
    domain,
    siteUrl,
    endpointPath: String(raw.endpointPath || '/').trim() || '/',
    method: String(raw.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET',
    contentType: String(raw.contentType || 'application/json; charset=UTF-8').trim() || 'application/json; charset=UTF-8',
    postBody: raw.postBody !== undefined ? String(raw.postBody) : '{}',
    customHeaders: String(raw.customHeaders || '').trim(),
    idleMin: Math.max(1, Math.min(120, Number(raw.idleMin) || 8)),
    intervalMin: Math.max(1, Math.min(120, Number(raw.intervalMin) || 10)),
    pokeFrontend: raw.pokeFrontend !== false,
    autoSyncToken: raw.autoSyncToken !== false,
    notifyMode,
    expiredKeywords: String(raw.expiredKeywords || '').trim(),
    successKeywords: String(raw.successKeywords || '').trim()
  };
}

function getSiteMatchKey(site) {
  const domain = normalizeDomain(site && site.domain);
  const endpoint = String((site && site.endpointPath) || '/').trim() || '/';
  return domain ? `${domain}::${endpoint}` : '';
}

function mergeImportedSites(existingSites, importedSites, conflictPolicy = 'keep') {
  const nextSites = existingSites.map((s) => ({ ...s }));
  const idIndex = new Map();
  const keyIndex = new Map();
  const usedIds = new Set();

  nextSites.forEach((s, idx) => {
    idIndex.set(s.id, idx);
    usedIds.add(s.id);
    const key = getSiteMatchKey(s);
    if (key && !keyIndex.has(key)) keyIndex.set(key, idx);
  });

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const addedNames = [];
  const updatedNames = [];
  const skippedNames = [];

  for (let i = 0; i < importedSites.length; i++) {
    const candidate = normalizeSite(importedSites[i] || {}, nextSites.length + i);
    const key = getSiteMatchKey(candidate);
    let matchIdx = -1;
    if (idIndex.has(candidate.id)) {
      matchIdx = idIndex.get(candidate.id);
    } else if (key && keyIndex.has(key)) {
      matchIdx = keyIndex.get(key);
    }

    if (matchIdx >= 0) {
      if (conflictPolicy === 'update') {
        const existing = nextSites[matchIdx];
        const oldKey = getSiteMatchKey(existing);
        const merged = { ...candidate, id: existing.id };
        nextSites[matchIdx] = merged;
        if (oldKey && keyIndex.get(oldKey) === matchIdx && oldKey !== key) {
          keyIndex.delete(oldKey);
        }
        if (key) keyIndex.set(key, matchIdx);
        updated++;
        updatedNames.push(merged.name);
      } else {
        skipped++;
        skippedNames.push(nextSites[matchIdx].name);
      }
    } else {
      let finalId = candidate.id;
      let suffix = 1;
      while (usedIds.has(finalId)) {
        finalId = `${candidate.id}_${suffix++}`;
      }
      const toAdd = finalId === candidate.id ? candidate : { ...candidate, id: finalId };
      const newIdx = nextSites.length;
      nextSites.push(toAdd);
      usedIds.add(toAdd.id);
      idIndex.set(toAdd.id, newIdx);
      if (key && !keyIndex.has(key)) keyIndex.set(key, newIdx);
      added++;
      addedNames.push(toAdd.name);
    }
  }

  return {
    sites: nextSites,
    stats: {
      added,
      updated,
      skipped,
      total: nextSites.length,
      importedCount: importedSites.length,
      addedNames,
      updatedNames,
      skippedNames
    }
  };
}

function isWithinWorkHours(globalConfig, nowDate = new Date()) {
  if (!globalConfig || !globalConfig.workHoursEnabled) return true;
  if (globalConfig.workWeekdaysOnly) {
    const day = nowDate.getDay();
    if (day === 0 || day === 6) return false;
  }
  const parseHM = (str, fallbackMin) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
    if (!m) return fallbackMin;
    return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
  };
  const startMin = parseHM(globalConfig.workStart, 8 * 60);
  const endMin = parseHM(globalConfig.workEnd, 21 * 60);
  const curMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (startMin === endMin) return true;
  if (startMin < endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // 跨夜窗口（如 22:00 - 06:00）
  return curMin >= startMin || curMin < endMin;
}

function shouldNotifySuccess(site, globalConfig) {
  const mode = site && site.notifyMode ? site.notifyMode : 'inherit';
  if (mode === 'all') return true;
  if (mode === 'expired_only' || mode === 'silent') return false;
  return globalConfig.notifyOnSuccess !== false;
}

function shouldNotifyExpired(site, globalConfig) {
  const mode = site && site.notifyMode ? site.notifyMode : 'inherit';
  if (mode === 'all' || mode === 'expired_only') return true;
  if (mode === 'silent') return false;
  return globalConfig.notifyOnExpired !== false;
}

function mergeExpiredKeywords(globalKw, siteKw) {
  const parts = [];
  if (globalKw) parts.push(String(globalKw));
  if (siteKw) parts.push(String(siteKw));
  return parts.join(',');
}

function getSitePathname(endpointPath) {
  try {
    return new URL(endpointPath || '/', 'https://placeholder.local').pathname;
  } catch {
    return String(endpointPath || '/').split('?')[0];
  }
}

function matchSiteDomain(urlObj, patternRaw) {
  const p = normalizeDomain(patternRaw);
  if (!p || !urlObj) return false;
  if (p.includes(':')) {
    return urlObj.host.toLowerCase() === p;
  }
  const h = urlObj.hostname.toLowerCase();
  if (p.startsWith('*.')) {
    const base = p.slice(2);
    return h === base || h.endsWith('.' + base);
  }
  return h === p;
}

function findMatchingSite(urlObj, sites) {
  if (!urlObj || !Array.isArray(sites)) return null;
  let wildcardMatch = null;
  for (const site of sites) {
    if (!site.domain) continue;
    if (!matchSiteDomain(urlObj, site.domain)) continue;
    if (!site.domain.startsWith('*.')) {
      return site;
    }
    if (!wildcardMatch) wildcardMatch = site;
  }
  return wildcardMatch;
}

function domainToOriginPatterns(domain) {
  const hostOnly = normalizeDomain(domain).replace(/:\d+$/, '');
  if (!hostOnly) return [];
  return [`https://${hostOnly}/*`, `http://${hostOnly}/*`];
}

function getRemovableOriginPatterns(deletedSite, remainingSites) {
  const targetDomain = normalizeDomain(deletedSite && deletedSite.domain);
  const targetHostOnly = targetDomain.replace(/:\d+$/, '');
  if (!targetHostOnly) return [];

  const remaining = Array.isArray(remainingSites) ? remainingSites : [];
  for (const s of remaining) {
    const otherDomain = normalizeDomain(s && s.domain);
    const otherHostOnly = otherDomain.replace(/:\d+$/, '');
    if (!otherHostOnly) continue;
    // 其他站点仍使用完全相同的域名
    if (otherHostOnly === targetHostOnly) {
      return [];
    }
    // 被删的是通配符域名（*.example.com），若剩余站点仍有其子域名或根域名，保留通配符权限避免误断
    if (targetHostOnly.startsWith('*.')) {
      const base = targetHostOnly.slice(2);
      const otherBase = otherHostOnly.startsWith('*.') ? otherHostOnly.slice(2) : otherHostOnly;
      if (otherBase === base || otherBase.endsWith('.' + base)) {
        return [];
      }
    }
  }
  return domainToOriginPatterns(targetHostOnly);
}

function isSensitiveParamValue(key, val) {
  if (SENSITIVE_KEY_RE.test(String(key || ''))) return true;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed && OPAQUE_SECRET_RE.test(trimmed)) return true;
  }
  return false;
}

function sanitizeJsonForLog(obj, mask = '***') {
  if (Array.isArray(obj)) return obj.map((item) => sanitizeJsonForLog(item, mask));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (isSensitiveParamValue(k, trimmed)) {
          out[k] = trimmed ? mask : '';
        } else if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
          try {
            out[k] = JSON.stringify(sanitizeJsonForLog(JSON.parse(trimmed), mask));
          } catch {
            out[k] = v;
          }
        } else {
          out[k] = v;
        }
      } else if (typeof v === 'number' && SENSITIVE_KEY_RE.test(k)) {
        out[k] = mask;
      } else {
        out[k] = sanitizeJsonForLog(v, mask);
      }
    }
    return out;
  }
  return obj;
}

function sanitizeSearchParams(params, mask = '***') {
  let changed = false;
  for (const [k, v] of Array.from(params.entries())) {
    const trimmed = String(v || '').trim();
    if (isSensitiveParamValue(k, trimmed)) {
      if (trimmed) {
        params.set(k, mask);
        changed = true;
      }
    } else if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const nextStr = JSON.stringify(sanitizeJsonForLog(JSON.parse(trimmed), mask));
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

function sanitizeHashString(rawHash, mask = '***') {
  if (!rawHash || rawHash === '#') return rawHash || '';
  const body = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!body) return '';
  const qIdx = body.indexOf('?');
  if (qIdx >= 0) {
    const prefix = body.slice(0, qIdx);
    const queryStr = body.slice(qIdx + 1);
    try {
      const params = new URLSearchParams(queryStr);
      if (sanitizeSearchParams(params, mask)) {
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
      if (sanitizeSearchParams(params, mask)) {
        return `#${params.toString()}`;
      }
    } catch {
      // ignore
    }
  }
  if (OPAQUE_SECRET_RE.test(body.trim())) {
    return mask ? `#${mask}` : '#';
  }
  return rawHash;
}

function sanitizeUrlForLog(rawUrl, mask = '***') {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  const isAbsolute = /^https?:\/\//i.test(input);
  try {
    const u = isAbsolute ? new URL(input) : new URL(input, 'https://placeholder.local');
    if (u.username) u.username = mask;
    if (u.password) u.password = mask;
    sanitizeSearchParams(u.searchParams, mask);
    const cleanHash = sanitizeHashString(u.hash, mask);
    if (isAbsolute) {
      const auth = (u.username || u.password) ? `${u.username}${u.password ? `:${u.password}` : ''}@` : '';
      return `${u.protocol}//${auth}${u.host}${u.pathname}${u.search}${cleanHash}`;
    }
    return `${u.pathname}${u.search}${cleanHash}`;
  } catch {
    return input.replace(/([?&#][^=&#]*?(?:token|csrf|xsrf|auth|ticket|session|sid|sign|nonce|pageid|contextid|kdservice|jwt|cookie|secret|key|pass|pwd|uid|user|account|openid|unionid)[^=&#]*=)[^&#]*/gi, `$1${mask}`);
  }
}

async function hasSiteHostPermission(site) {
  const patterns = domainToOriginPatterns(site && site.domain);
  if (patterns.length === 0) return false;
  for (const pat of patterns) {
    const ok = await chrome.permissions.contains({ origins: [pat] }).catch(() => false);
    if (ok) return true;
  }
  return false;
}

// ---------- 日志按天过期自动清理 ----------
function pruneExpiredLogs(state, retentionDays) {
  const days = Math.max(1, Math.min(365, Number(retentionDays) || 7));
  const cutoff = Date.now() - days * 86_400_000;
  let removed = 0;

  if (state.logsBySite && typeof state.logsBySite === 'object') {
    for (const siteId of Object.keys(state.logsBySite)) {
      const list = state.logsBySite[siteId];
      if (!Array.isArray(list)) continue;
      const kept = list.filter((item) => (Number(item && item.ts) || 0) >= cutoff);
      removed += list.length - kept.length;
      state.logsBySite[siteId] = kept;
    }
  }

  if (Array.isArray(state.systemLogs)) {
    const keptSys = state.systemLogs.filter((item) => (Number(item && item.ts) || 0) >= cutoff);
    removed += state.systemLogs.length - keptSys.length;
    state.systemLogs = keptSys;
  }
  return removed;
}

// ---------- 存储读写与迁移 ----------
async function loadData() {
  const res = await chrome.storage.local.get(['globalConfig', 'sites', 'state', 'sniffer', 'config']);

  let globalConfig;
  let sites;
  let needPersistMigration = false;

  if (Array.isArray(res.sites) && res.globalConfig) {
    globalConfig = { ...DEFAULT_GLOBAL, ...res.globalConfig };
    sites = res.sites.map((s, i) => normalizeSite(s, i));
  } else if (res.config) {
    const old = res.config;
    globalConfig = {
      ...DEFAULT_GLOBAL,
      enabled: old.enabled !== false,
      autoProtectDiscard: old.autoProtectDiscard !== false,
      notifyOnSuccess: true,
      notifyOnExpired: old.notifyOnExpired !== false,
      logRetentionDays: 7,
      retryMin: Number(old.retryMin) || 2,
      maxFailures: Number(old.maxFailures) || 3,
      longRetryMin: Number(old.longRetryMin) || 10,
      timeoutSec: Number(old.timeoutSec) || 15,
      expiredKeywords: old.expiredKeywords || DEFAULT_GLOBAL.expiredKeywords
    };
    const oldDomains = Array.isArray(old.domains) ? old.domains : [];
    sites = oldDomains.map((d, i) => normalizeSite({
      id: `site_migrated_${i}`,
      name: d,
      enabled: true,
      domain: d,
      endpointPath: old.endpointPath || '/',
      method: old.method || 'GET',
      contentType: old.contentType || 'application/json; charset=UTF-8',
      postBody: old.postBody ?? '{}',
      customHeaders: old.customHeaders || '',
      idleMin: Number(old.idleMin) || 8,
      intervalMin: Number(old.intervalMin) || 10,
      pokeFrontend: old.pokeFrontend !== false,
      autoSyncToken: true
    }, i));
    needPersistMigration = true;
  } else {
    globalConfig = { ...DEFAULT_GLOBAL };
    sites = DEFAULT_SITES.map((s, i) => normalizeSite(s, i));
    needPersistMigration = true;
  }

  const rawState = res.state || {};
  const todayStr = (() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();
  const rawDaily = rawState.dailyStats || {};
  const dailyStats = rawDaily.date === todayStr
    ? { date: todayStr, success: Number(rawDaily.success) || 0, fail: Number(rawDaily.fail) || 0 }
    : { date: todayStr, success: 0, fail: 0 };

  const rawDailyBySite = rawState.dailyStatsBySite || {};
  const dailyStatsBySite = {};
  for (const [sid, val] of Object.entries(rawDailyBySite)) {
    if (val && val.date === todayStr) {
      dailyStatsBySite[sid] = {
        date: todayStr,
        success: Number(val.success) || 0,
        fail: Number(val.fail) || 0,
        lastLatencyMs: Number(val.lastLatencyMs) || 0
      };
    }
  }

  const state = {
    lastActivityBySite: rawState.lastActivityBySite || {},
    lastSuccessBySite: rawState.lastSuccessBySite || {},
    lastAttemptBySite: rawState.lastAttemptBySite || {},
    failuresBySite: rawState.failuresBySite || {},
    expiredBySite: rawState.expiredBySite || {},
    lastSkipKeyBySite: rawState.lastSkipKeyBySite || {},
    needTokenSyncBySite: rawState.needTokenSyncBySite || {},
    lastTokenSyncAtBySite: rawState.lastTokenSyncAtBySite || {},
    logsBySite: rawState.logsBySite || {},
    systemLogs: Array.isArray(rawState.systemLogs) ? rawState.systemLogs : [],
    dailyStats,
    dailyStatsBySite,
    recentPulsesBySite: rawState.recentPulsesBySite || {},
    favIconBySite: rawState.favIconBySite || {},
    lastTickAt: Number(rawState.lastTickAt) || 0,
    wakeCooldownUntil: Number(rawState.wakeCooldownUntil) || 0,
    inQuietHoursLogged: !!rawState.inQuietHoursLogged
  };

  const rawSniffer = res.sniffer || {};
  const sniffer = {
    activeUntil: Number(rawSniffer.activeUntil) || 0,
    targetSiteId: String(rawSniffer.targetSiteId || (sites[0] ? sites[0].id : '')),
    draftDomain: normalizeDomain(rawSniffer.draftDomain || ''),
    candidatesBySite: rawSniffer.candidatesBySite || {}
  };

  if (needPersistMigration) {
    await chrome.storage.local.set({ globalConfig, sites, state, sniffer });
  }

  cachedSites = sites;
  cachedSnifferUntil = sniffer.activeUntil;
  cachedSnifferSiteId = sniffer.targetSiteId;
  cachedSnifferDraftDomain = sniffer.draftDomain;
  cachedNeedSyncUntilBySite = state.needTokenSyncBySite;
  cacheHydrated = true;

  return { globalConfig, sites, state, sniffer };
}

const initPromise = loadData();

async function saveState(state) {
  cachedNeedSyncUntilBySite = state.needTokenSyncBySite || {};
  await chrome.storage.local.set({ state });
}

async function saveGlobalConfig(globalConfig) {
  await chrome.storage.local.set({ globalConfig });
}

async function saveSites(sites) {
  cachedSites = sites;
  await chrome.storage.local.set({ sites });
}

async function saveSniffer(sniffer) {
  cachedSnifferUntil = Number(sniffer.activeUntil) || 0;
  cachedSnifferSiteId = String(sniffer.targetSiteId || '');
  cachedSnifferDraftDomain = normalizeDomain(sniffer.draftDomain || '');
  await chrome.storage.local.set({ sniffer });
}

// ---------- 通用工具 ----------
function formatTime(ts = Date.now()) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function safeHost(urlStr) {
  try {
    return new URL(urlStr).host;
  } catch {
    return urlStr || 'SYSTEM';
  }
}

function appendSiteLog(state, siteId, level, hostOrOrigin, message) {
  if (!state.logsBySite[siteId]) {
    state.logsBySite[siteId] = [];
  }
  state.logsBySite[siteId].unshift({
    ts: Date.now(),
    time: formatTime(),
    level,
    host: hostOrOrigin ? safeHost(hostOrOrigin) : '',
    message
  });
  if (state.logsBySite[siteId].length > MAX_LOGS_PER_SITE) {
    state.logsBySite[siteId].length = MAX_LOGS_PER_SITE;
  }
}

function appendSystemLog(state, level, message) {
  state.systemLogs.unshift({
    ts: Date.now(),
    time: formatTime(),
    level,
    host: 'SYSTEM',
    message
  });
  if (state.systemLogs.length > MAX_SYSTEM_LOGS) {
    state.systemLogs.length = MAX_SYSTEM_LOGS;
  }
}

function parseCustomHeaders(rawText) {
  if (!rawText || !rawText.trim()) return {};
  try {
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (k && v !== undefined && v !== null) {
          out[String(k)] = String(v);
        }
      }
      return out;
    }
  } catch {
    // 忽略非法 JSON
  }
  return {};
}

async function updateBadge(text, color) {
  try {
    await chrome.action.setBadgeText({ text });
    if (color) {
      await chrome.action.setBadgeBackgroundColor({ color });
    }
  } catch {
    // ignore
  }
}

function fmtShortAgo(ts) {
  if (!ts) return '未续期';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)}分前`;
  return `${Math.floor(sec / 3600)}小时前`;
}

// 动态更新浏览器工具栏图标悬停摘要（setTitle）与精准角标
async function refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig) {
  const inQuiet = !isWithinWorkHours(globalConfig);
  let enabledCount = 0;
  let openProtectedCount = 0;
  let expiredOpenCount = 0;
  let errorOpenCount = 0;

  const lines = ['常在线'];
  if (sniffing) lines.push('状态：正在自动探测接口...');
  else if (inQuiet) {
    const ws = globalConfig.workStart || '08:30';
    const we = globalConfig.workEnd || '20:30';
    const day = new Date().getDay();
    const isWeekendQuiet = !!globalConfig.workWeekdaysOnly && (day === 0 || day === 6);
    lines.push(
      isWeekendQuiet
        ? `状态：非工作日静默中（守护时段：周一至周五 ${ws}-${we}）`
        : `状态：静默时段 ${we}-${ws}（守护时段：${ws}-${we}）`
    );
  }

  for (const s of sites || []) {
    if (s.enabled) enabledCount += 1;
    const entry = bySiteId ? bySiteId.get(s.id) : null;
    const tabCount = entry ? entry.tabs.length : 0;
    const isExp = !!state.expiredBySite[s.id];
    const fails = state.failuresBySite[s.id] || 0;
    const lastOk = state.lastSuccessBySite[s.id] || 0;

    let st = '未打开';
    if (!s.enabled) {
      st = '已暂停';
    } else if (tabCount > 0) {
      if (isExp) {
        expiredOpenCount += 1;
        st = '⚠️ 会话失效';
      } else if (fails > 0) {
        errorOpenCount += 1;
        st = `重试中(${fails})`;
      } else {
        openProtectedCount += 1;
        st = `守护中 (${fmtShortAgo(lastOk)})`;
      }
    }
    lines.push(`• ${s.name}：${st}`);
  }

  try {
    await chrome.action.setTitle({ title: lines.join('\n') });
  } catch {
    // ignore
  }

  if (sniffing) {
    await updateBadge('SCAN', '#2563eb');
  } else if (expiredOpenCount > 0) {
    await updateBadge(expiredOpenCount > 1 ? `!${expiredOpenCount}` : '!', '#dc2626');
  } else if (errorOpenCount > 0) {
    await updateBadge('ERR', '#d97706');
  } else if (inQuiet) {
    await updateBadge('ZZZ', '#64748b');
  } else if (enabledCount === 0) {
    await updateBadge('OFF', '#6b7280');
  } else if (openProtectedCount > 0) {
    await updateBadge(String(openProtectedCount), '#1F5C4B');
  } else {
    await updateBadge('', '#6b7280');
  }
}

async function syncActionUI(sites, state, sniffer, globalConfig) {
  const bySiteId = await findTabsBySite(sites, globalConfig.autoProtectDiscard);
  const sniffing = !!(sniffer && sniffer.activeUntil > Date.now());
  await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
  return bySiteId;
}

function isTokenOrVolatileKey(key) {
  const k = String(key || '').trim();
  if (!k) return false;
  return TOKEN_KEY_RE.test(k) || VOLATILE_PARAM_KEY_RE.test(k);
}

function extractTokenMapFromSearchParams(pathOrQuery) {
  const map = {};
  try {
    const u = new URL(pathOrQuery || '/', 'https://placeholder.local');
    for (const [k, v] of u.searchParams.entries()) {
      const trimmed = String(v || '').trim();
      if (TOKEN_KEY_RE.test(k) && trimmed.length >= 4) {
        map[k.toLowerCase()] = trimmed;
      }
    }
  } catch {
    // ignore
  }
  return map;
}

function buildBusinessQuerySignature(pathWithQuery) {
  try {
    const u = new URL(pathWithQuery || '/', 'https://placeholder.local');
    const pairs = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (isTokenOrVolatileKey(k)) continue;
      pairs.push(`${k.toLowerCase()}=${String(v || '').trim()}`);
    }
    pairs.sort();
    return pairs.join('&');
  } catch {
    return String(pathWithQuery || '');
  }
}

function stripDynamicFieldsFromJson(node) {
  if (Array.isArray(node)) {
    return node.map((item) => stripDynamicFieldsFromJson(item));
  }
  if (node && typeof node === 'object') {
    const out = {};
    for (const k of Object.keys(node).sort()) {
      const v = node[k];
      if (isTokenOrVolatileKey(k)) {
        out[k] = '__TOKEN__';
      } else if (typeof v === 'string') {
        const trimmed = v.trim();
        if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
          try {
            out[k] = stripDynamicFieldsFromJson(JSON.parse(trimmed));
          } catch {
            out[k] = v;
          }
        } else {
          out[k] = v;
        }
      } else {
        out[k] = stripDynamicFieldsFromJson(v);
      }
    }
    return out;
  }
  return node;
}

function buildBusinessBodySignature(bodyStr) {
  const trimmed = String(bodyStr || '').trim();
  if (!trimmed) return { kind: 'empty', sig: '' };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return { kind: 'json', sig: JSON.stringify(stripDynamicFieldsFromJson(parsed)) };
    } catch {
      return { kind: 'raw', sig: trimmed };
    }
  }

  if (trimmed.includes('=')) {
    try {
      const params = new URLSearchParams(trimmed);
      const pairs = [];
      for (const [k, v] of params.entries()) {
        if (isTokenOrVolatileKey(k)) continue;
        pairs.push(`${k.toLowerCase()}=${String(v || '').trim()}`);
      }
      pairs.sort();
      return { kind: 'form', sig: pairs.join('&') };
    } catch {
      return { kind: 'raw', sig: trimmed };
    }
  }

  return { kind: 'raw', sig: trimmed };
}

function isSameBusinessOperation(siteCfg, capturedItem) {
  if (!siteCfg || !capturedItem) return false;
  if (capturedItem.method !== siteCfg.method) return false;
  if (capturedItem.pathname !== getSitePathname(siteCfg.endpointPath)) return false;

  // 禁止把疑似写操作/退出请求视作保活业务操作
  const combined = `${capturedItem.pathWithQuery || ''} ${(capturedItem.body || '').slice(0, 500)}`;
  if (RISKY_RE.test(combined)) return false;

  // 1) 锁定查询参数中的非鉴权业务参数
  const siteQuerySig = buildBusinessQuerySignature(siteCfg.endpointPath);
  const itemQuerySig = buildBusinessQuerySignature(capturedItem.pathWithQuery);
  if (siteQuerySig !== itemQuerySig) return false;

  // 2) POST 请求锁定请求体中的非鉴权业务参数
  if (siteCfg.method === 'POST') {
    const siteBodySig = buildBusinessBodySignature(siteCfg.postBody);
    const itemBodySig = buildBusinessBodySignature(capturedItem.body);
    if (siteBodySig.kind !== itemBodySig.kind) return false;
    if (siteBodySig.sig !== itemBodySig.sig) return false;
  }

  return true;
}

// ---------- Token 自动解析与替换引擎 ----------
function extractTokenMapFromBody(bodyStr) {
  const map = {};
  const trimmed = String(bodyStr || '').trim();
  if (!trimmed) return map;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const item of node) walk(item);
          return;
        }
        for (const [k, v] of Object.entries(node)) {
          if (typeof v === 'string') {
            const tv = v.trim();
            if (TOKEN_KEY_RE.test(k) && tv.length >= 4) {
              map[k.toLowerCase()] = tv;
            } else if ((tv.startsWith('{') && tv.endsWith('}')) || (tv.startsWith('[') && tv.endsWith(']'))) {
              try {
                walk(JSON.parse(tv));
              } catch {
                // ignore
              }
            }
          } else if (v && typeof v === 'object') {
            walk(v);
          }
        }
      };
      walk(parsed);
      return map;
    } catch {
      // fallback below
    }
  }

  if (trimmed.includes('=')) {
    try {
      const params = new URLSearchParams(trimmed);
      for (const [k, v] of params.entries()) {
        if (TOKEN_KEY_RE.test(k) && v.trim().length >= 4) {
          map[k.toLowerCase()] = v.trim();
        }
      }
    } catch {
      // ignore
    }
  }
  return map;
}

function replaceTokenValuesInBody(bodyStr, updatesByLowerKey) {
  const trimmed = String(bodyStr || '').trim();
  if (!trimmed || !updatesByLowerKey || Object.keys(updatesByLowerKey).length === 0) {
    return { changed: false, newBody: bodyStr, updatedKeys: [] };
  }

  const updatedKeys = [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const item of node) walk(item);
          return;
        }
        for (const [k, v] of Object.entries(node)) {
          const lk = k.toLowerCase();
          if (typeof v === 'string') {
            if (TOKEN_KEY_RE.test(k) && updatesByLowerKey[lk] && updatesByLowerKey[lk] !== v) {
              node[k] = updatesByLowerKey[lk];
              updatedKeys.push(k);
            } else {
              const tv = v.trim();
              if ((tv.startsWith('{') && tv.endsWith('}')) || (tv.startsWith('[') && tv.endsWith(']'))) {
                try {
                  const subParsed = JSON.parse(tv);
                  const beforeLen = updatedKeys.length;
                  walk(subParsed);
                  if (updatedKeys.length > beforeLen) {
                    node[k] = JSON.stringify(subParsed);
                  }
                } catch {
                  // ignore
                }
              }
            }
          } else if (v && typeof v === 'object') {
            walk(v);
          }
        }
      };
      walk(parsed);
      if (updatedKeys.length > 0) {
        return { changed: true, newBody: JSON.stringify(parsed), updatedKeys };
      }
      return { changed: false, newBody: bodyStr, updatedKeys: [] };
    } catch {
      // fall through
    }
  }

  if (trimmed.includes('=')) {
    try {
      const params = new URLSearchParams(trimmed);
      for (const [k, v] of Array.from(params.entries())) {
        const lk = k.toLowerCase();
        if (TOKEN_KEY_RE.test(k) && updatesByLowerKey[lk] && updatesByLowerKey[lk] !== v) {
          params.set(k, updatesByLowerKey[lk]);
          updatedKeys.push(k);
        }
      }
      if (updatedKeys.length > 0) {
        return { changed: true, newBody: params.toString(), updatedKeys };
      }
    } catch {
      // ignore
    }
  }

  return { changed: false, newBody: bodyStr, updatedKeys: [] };
}

function replaceTokenValuesInHeaders(customHeadersStr, updatesByLowerKey, allowAddNewTokenHeaders = false) {
  const current = parseCustomHeaders(customHeadersStr);
  const updatedKeys = [];
  const existingLowerMap = new Map(Object.keys(current).map((k) => [k.toLowerCase(), k]));

  for (const [k, oldVal] of Object.entries(current)) {
    const lk = k.toLowerCase();
    if (!TOKEN_KEY_RE.test(k) && !OPAQUE_SECRET_RE.test(String(oldVal || '').trim())) {
      continue;
    }
    let nextVal = updatesByLowerKey[lk];
    if (!nextVal) continue;
    // 如果原头带 Bearer 前缀而新提取值不带，自动保留 Bearer 前缀
    if (/^bearer\s+/i.test(oldVal) && !/^bearer\s+/i.test(nextVal)) {
      nextVal = `Bearer ${nextVal}`;
    }
    if (nextVal !== oldVal) {
      current[k] = nextVal;
      updatedKeys.push(k);
    }
  }

  if (allowAddNewTokenHeaders && updatesByLowerKey) {
    for (const [rawKey, rawVal] of Object.entries(updatesByLowerKey)) {
      if (!rawVal) continue;
      const lk = rawKey.toLowerCase();
      if (existingLowerMap.has(lk)) continue;
      if (!TOKEN_KEY_RE.test(rawKey)) continue;
      const headerName = lk === 'authorization' ? 'Authorization' : rawKey;
      current[headerName] = rawVal;
      updatedKeys.push(headerName);
    }
  }

  if (updatedKeys.length > 0) {
    return { changed: true, newHeaders: JSON.stringify(current), updatedKeys };
  }
  return { changed: false, newHeaders: customHeadersStr, updatedKeys: [] };
}

function collectSiteTrackedTokenKeys(site) {
  const keySet = new Set();
  const bodyTokens = extractTokenMapFromBody(site.postBody);
  for (const k of Object.keys(bodyTokens)) keySet.add(k);

  const hdrs = parseCustomHeaders(site.customHeaders);
  for (const k of Object.keys(hdrs)) {
    if (TOKEN_KEY_RE.test(k)) keySet.add(k.toLowerCase());
  }

  try {
    const u = new URL(site.endpointPath || '/', 'https://placeholder.local');
    for (const [k] of u.searchParams.entries()) {
      if (TOKEN_KEY_RE.test(k)) keySet.add(k.toLowerCase());
    }
  } catch {
    // ignore
  }
  return Array.from(keySet);
}

function replaceTokenValuesInPath(endpointPath, updatesByLowerKey) {
  try {
    const u = new URL(endpointPath || '/', 'https://placeholder.local');
    const updatedKeys = [];
    for (const [k, v] of Array.from(u.searchParams.entries())) {
      const lk = k.toLowerCase();
      if (TOKEN_KEY_RE.test(k) && updatesByLowerKey[lk] && updatesByLowerKey[lk] !== v) {
        u.searchParams.set(k, updatesByLowerKey[lk]);
        updatedKeys.push(k);
      }
    }
    if (updatedKeys.length > 0) {
      return { changed: true, newPath: u.pathname + u.search, updatedKeys };
    }
  } catch {
    // ignore
  }
  return { changed: false, newPath: endpointPath, updatedKeys: [] };
}

// 校验新提取的 Token：实测保活接口返回 200 且未失效后才自动覆盖保存
async function applyVerifiedTokenUpdates(siteId, origin, updatesByLowerKey, sourceLabel, headerUpdates = null) {
  const { globalConfig, sites, state } = await loadData();
  const idx = sites.findIndex((s) => s.id === siteId);
  if (idx < 0) return false;
  const site = sites[idx];
  if (!site.enabled || !site.autoSyncToken) return false;

  const bodyRes = replaceTokenValuesInBody(site.postBody, updatesByLowerKey);
  const hdrRes = replaceTokenValuesInHeaders(
    site.customHeaders,
    headerUpdates || updatesByLowerKey,
    Boolean(headerUpdates)
  );
  const pathRes = replaceTokenValuesInPath(site.endpointPath, updatesByLowerKey);

  if (!bodyRes.changed && !hdrRes.changed && !pathRes.changed) {
    return false;
  }

  const candidateSite = {
    ...site,
    endpointPath: pathRes.newPath,
    postBody: bodyRes.newBody,
    customHeaders: hdrRes.newHeaders
  };

  try {
    const mergedKw = mergeExpiredKeywords(globalConfig.expiredKeywords, candidateSite.expiredKeywords);
    const testRes = await executeRequest(origin, candidateSite, globalConfig.timeoutSec, mergedKw);
    if (!testRes.ok || testRes.expiredReason) {
      return false;
    }

    sites[idx] = candidateSite;
    state.expiredBySite[siteId] = false;
    state.failuresBySite[siteId] = 0;
    state.needTokenSyncBySite[siteId] = 0;
    state.lastTokenSyncAtBySite[siteId] = Date.now();
    state.lastSuccessBySite[siteId] = Date.now();
    state.dailyStats.success += 1;
    recordSitePulse(state, siteId, { ok: true, expired: false, ms: testRes.elapsed || 0 });
    if (shouldNotifySuccess(candidateSite, globalConfig)) {
      await notifyKeepAliveSuccess(candidateSite, origin, testRes, state);
    }

    const allKeys = [...bodyRes.updatedKeys, ...hdrRes.updatedKeys, ...pathRes.updatedKeys];
    appendSiteLog(
      state,
      siteId,
      'SUCCESS',
      origin,
      `已自动抓取最新 Token 并刷新配置（来源：${sourceLabel}，更新字段：${allKeys.join(', ')}，HTTP ${testRes.status} 校验通过）`
    );

    await saveSites(sites);
    await saveState(state);
    const { sniffer: curSniffer } = await loadData();
    await syncActionUI(sites, state, curSniffer, globalConfig);
    return true;
  } catch {
    return false;
  }
}

async function trySyncFromTabStorage(site, tabId, origin, sourceLabel) {
  if (!site || !site.enabled || !site.autoSyncToken || !tabId) return false;
  const trackedKeys = collectSiteTrackedTokenKeys(site);
  if (trackedKeys.length === 0) return false;

  try {
    const resp = await chrome.tabs.sendMessage(tabId, {
      type: 'EXTRACT_STORAGE_TOKENS',
      keys: trackedKeys
    });
    if (!resp || !resp.ok || !resp.found || Object.keys(resp.found).length === 0) {
      return false;
    }
    return await applyVerifiedTokenUpdates(site.id, origin, resp.found, sourceLabel);
  } catch {
    return false;
  }
}

// ---------- 站点脉搏与今日统计记录 ----------
function recordSitePulse(state, siteId, { ok, expired = false, ms = 0 }) {
  const todayStr = (() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();
  if (!state.dailyStatsBySite[siteId] || state.dailyStatsBySite[siteId].date !== todayStr) {
    state.dailyStatsBySite[siteId] = { date: todayStr, success: 0, fail: 0, lastLatencyMs: 0 };
  }
  const s = state.dailyStatsBySite[siteId];
  if (ok) {
    s.success += 1;
    if (ms > 0) s.lastLatencyMs = ms;
  } else {
    s.fail += 1;
  }

  if (!Array.isArray(state.recentPulsesBySite[siteId])) {
    state.recentPulsesBySite[siteId] = [];
  }
  state.recentPulsesBySite[siteId].push({
    ts: Date.now(),
    ok: !!ok,
    expired: !!expired,
    ms: Number(ms) || 0
  });
  if (state.recentPulsesBySite[siteId].length > 16) {
    state.recentPulsesBySite[siteId] = state.recentPulsesBySite[siteId].slice(-16);
  }
}

// ---------- 桌面通知（带权限诊断与错误回报） ----------
function getNotificationPermissionLevel() {
  return new Promise((resolve) => {
    try {
      if (!chrome.notifications || !chrome.notifications.getPermissionLevel) {
        resolve('unknown');
        return;
      }
      chrome.notifications.getPermissionLevel((level) => {
        resolve(level || 'unknown');
      });
    } catch {
      resolve('unknown');
    }
  });
}

function createDesktopNotification(nid, options) {
  return new Promise((resolve) => {
    try {
      chrome.notifications.create(nid, options, (createdId) => {
        const err = chrome.runtime.lastError;
        if (err) {
          resolve({ ok: false, error: err.message || String(err) });
        } else {
          resolve({ ok: true, id: createdId || nid });
        }
      });
    } catch (e) {
      resolve({ ok: false, error: e && e.message ? e.message : String(e) });
    }
  });
}

async function notifyKeepAliveSuccess(site, origin, result, state) {
  const host = safeHost(origin);
  const nid = `kd--ok--${site.id}--${Date.now()}`;
  const isVerified = result && result.verificationMode === 'whitelist';
  const res = await createDesktopNotification(nid, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: isVerified ? `✅ ${site.name} 保活校验有效` : `✅ ${site.name} 保活请求成功`,
    message: isVerified
      ? `${host} 已通过成功白名单校验（${result.method} HTTP ${result.status}，耗时 ${result.elapsed}ms，${formatTime()}）`
      : `${host} 请求成功且未命中失效特征（${result.method} HTTP ${result.status}，耗时 ${result.elapsed}ms，${formatTime()}）`,
    priority: 1,
    silent: false
  });
  if (!res.ok && state) {
    appendSystemLog(state, 'WARN', `桌面通知发送失败（${site.name}）：${res.error}`);
  }
  return res;
}

async function notifySessionExpired(site, origin, reason, state) {
  const host = safeHost(origin);
  const nid = `kd--exp--${site.id}--${Date.now()}`;
  const res = await createDesktopNotification(nid, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: `⚠️ ${site.name} 会话已失效`,
    message: `${host}：${reason}。重新登录后将自动抓取新 Token 并恢复保活。`,
    priority: 2,
    silent: false
  });
  if (!res.ok && state) {
    appendSystemLog(state, 'WARN', `失效桌面通知发送失败（${site.name}）：${res.error}`);
  }
  return res;
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
  try {
    const parts = String(notificationId || '').split('--');
    if (parts.length < 3 || parts[0] !== 'kd') return;
    const siteId = parts[2];
    const { sites } = await loadData();
    const site = sites.find((s) => s.id === siteId);
    if (!site) return;

    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.url || !/^https?:\/\//i.test(tab.url)) continue;
      let u;
      try { u = new URL(tab.url); } catch { continue; }
      if (matchSiteDomain(u, site.domain) && tab.id) {
        if (tab.windowId !== undefined) {
          await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
        break;
      }
    }
    chrome.notifications.clear(notificationId).catch(() => {});
  } catch {
    // ignore
  }
});

async function injectContentScriptToMatchingTabs(site) {
  if (!site || !site.domain) return;
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id || !tab.url || !/^https?:\/\//i.test(tab.url)) continue;
      let u;
      try { u = new URL(tab.url); } catch { continue; }
      if (!matchSiteDomain(u, site.domain)) continue;
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  }
}

async function syncDynamicContentScripts(sites) {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_CS_ID] }).catch(() => {});
    const patternSet = new Set();
    for (const site of sites || []) {
      if (!site.domain) continue;
      for (const pat of domainToOriginPatterns(site.domain)) {
        const granted = await chrome.permissions.contains({ origins: [pat] }).catch(() => false);
        if (granted) patternSet.add(pat);
      }
    }
    const matches = Array.from(patternSet);
    if (matches.length > 0) {
      await chrome.scripting.registerContentScripts([
        {
          id: DYNAMIC_CS_ID,
          matches,
          js: ['content.js'],
          runAt: 'document_idle'
        }
      ]);
    }
  } catch {
    // ignore
  }
}

async function findTabsBySite(sites, autoProtectDiscard = true) {
  const allTabs = await chrome.tabs.query({});
  const bySiteId = new Map();

  for (const tab of allTabs) {
    if (!tab.url || !/^https?:\/\//i.test(tab.url)) continue;
    let u;
    try {
      u = new URL(tab.url);
    } catch {
      continue;
    }
    const site = findMatchingSite(u, sites);
    if (!site) continue;

    if (autoProtectDiscard && site.enabled && tab.id && tab.autoDiscardable !== false) {
      chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
    }

    if (!bySiteId.has(site.id)) {
      bySiteId.set(site.id, { site, tabs: [], origins: new Set(), favIconUrl: '' });
    }
    const entry = bySiteId.get(site.id);
    entry.tabs.push(tab);
    entry.origins.add(u.origin);
    if (!entry.favIconUrl && tab.favIconUrl && /^(https?:|data:image\/)/i.test(tab.favIconUrl)) {
      entry.favIconUrl = tab.favIconUrl;
    }
  }
  return bySiteId;
}

function syncFavIconsFromTabs(state, bySiteId) {
  let changed = false;
  if (!state.favIconBySite) state.favIconBySite = {};
  for (const [siteId, entry] of bySiteId.entries()) {
    if (entry.favIconUrl && state.favIconBySite[siteId] !== entry.favIconUrl) {
      state.favIconBySite[siteId] = entry.favIconUrl;
      changed = true;
    }
  }
  return changed;
}

// ---------- 判定响应是否已失效（黑名单 + 结构化 JSON / HTML 假 200 检测 + 可选成功白名单） ----------
const JSON_EXPIRED_CODE_RE = /^(401|403|unauth(?:orized|enticated)?|not[_-]?login|session[_-]?(?:expired|timeout|invalid)|token[_-]?(?:expired|invalid))$/i;
const JSON_EXPIRED_MSG_RE = /(login|signin|sign\s*in|unauth|not\s*login|session\s*(expired|timeout|invalid)|token\s*(expired|invalid)|登录|未授权|会话.{0,4}(超时|过期|失效)|令牌.{0,4}(过期|失效))/i;

function detectJsonBusinessExpired(snippet) {
  const trimmed = String(snippet || '').trim();
  if (!trimmed.startsWith('{')) return null;
  let obj;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  for (const flagKey of ['authenticated', 'isAuthenticated', 'isLogin', 'loggedIn', 'login']) {
    if (obj[flagKey] === false) {
      return `JSON 响应表明未登录 (${flagKey}: false)`;
    }
  }

  for (const codeKey of ['code', 'status', 'statusCode', 'errcode', 'errCode', 'errorCode']) {
    const val = obj[codeKey];
    if (val === 401 || val === 403 || (typeof val === 'string' && JSON_EXPIRED_CODE_RE.test(val.trim()))) {
      return `JSON 业务状态码表明鉴权失效 (${codeKey}: ${val})`;
    }
  }

  const explicitlyFailed = obj.ok === false || obj.success === false || obj.Success === false || obj.IsSuccess === false;
  if (explicitlyFailed) {
    const msgText = [obj.message, obj.msg, obj.error, obj.Message, obj.ErrorMessage]
      .filter((x) => typeof x === 'string' && x.trim())
      .join(' ');
    if (msgText && JSON_EXPIRED_MSG_RE.test(msgText)) {
      return `JSON 响应返回业务失败且含失效提示`;
    }
  }
  return null;
}

function isLikelyApiEndpoint(siteCfg) {
  if (!siteCfg) return false;
  if (String(siteCfg.method || 'GET').toUpperCase() === 'POST') return true;
  const pathOnly = getSitePathname(siteCfg.endpointPath || '/').toLowerCase();
  if (/\.(html?|jsp|aspx|php)$/.test(pathOnly)) return false;
  return /(\/api\/|\.kdsvc|\.json|\.do|\.ashx|\/graphql|\/rpc|\/rest\/|\/v\d+\/)/i.test(pathOnly);
}

function detectSessionExpired(res, bodyText, requestedUrl, expiredKeywordsStr, successKeywordsStr = '', siteCfg = null) {
  if (res.status === 401 || res.status === 403) {
    return `HTTP ${res.status} 未授权`;
  }
  if (res.redirected && /login|signin|sso|passport|auth/i.test(res.url) && res.url !== requestedUrl) {
    return `已重定向至登录页 (${safeHost(res.url)})`;
  }
  const snippet = (bodyText || '').slice(0, 6144);
  const snippetLower = snippet.toLowerCase();
  const respContentType = (res.headers && typeof res.headers.get === 'function')
    ? String(res.headers.get('content-type') || '').toLowerCase()
    : '';

  if (/<title>[^<]*(登录|登陆|Login|Sign\s*in)[^<]*<\/title>/i.test(snippet)) {
    return '响应页面为登录页';
  }

  // API 接口意外返回含密码框的 HTML 登录页（防标题不含“登录”的假 200）
  const looksLikeHtml = respContentType.includes('text/html') || /^\s*<(?:!doctype\s+html|html[\s>])/i.test(snippet);
  if (looksLikeHtml && isLikelyApiEndpoint(siteCfg)) {
    if (/<input[^>]+type\s*=\s*["']?password["']?/i.test(snippet) || /<form[^>]+(login|signin|sso|auth)/i.test(snippet)) {
      return 'API 接口意外返回登录表单 HTML（疑似假 200 失效）';
    }
  }

  // JSON 结构化业务失效检测（防 HTTP 200 + {"code":401} / {"authenticated":false}）
  if (respContentType.includes('json') || snippet.trim().startsWith('{')) {
    const jsonReason = detectJsonBusinessExpired(snippet);
    if (jsonReason) return jsonReason;
  }

  const keywords = String(expiredKeywordsStr || DEFAULT_GLOBAL.expiredKeywords)
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const kw of keywords) {
    if (snippetLower.includes(kw.toLowerCase())) {
      return `响应命中失效关键字「${kw}」`;
    }
  }

  // 可选成功特征白名单：若配置了则必须至少命中其中一条，彻底防“假 200”
  const successKws = String(successKeywordsStr || '')
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (res.ok && successKws.length > 0) {
    const matchedSuccess = successKws.some((kw) => snippetLower.includes(kw.toLowerCase()));
    if (!matchedSuccess) {
      return `响应未命中成功白名单特征（疑似假 200 失效）`;
    }
  }
  return null;
}

// ---------- 执行单次只读请求 ----------
async function executeRequest(origin, siteCfg, timeoutSec, expiredKeywordsStr) {
  let targetUrl;
  try {
    targetUrl = new URL(siteCfg.endpointPath || '/', origin).toString();
  } catch {
    throw new Error(`保活路径格式无效: ${sanitizeUrlForLog(siteCfg.endpointPath)}`);
  }

  const method = (siteCfg.method || 'GET').toUpperCase();
  const headers = {
    'X-Requested-With': 'XMLHttpRequest',
    ...parseCustomHeaders(siteCfg.customHeaders)
  };
  const fetchOpts = {
    method,
    credentials: 'include',
    cache: 'no-store',
    redirect: 'follow',
    headers
  };

  if (method === 'POST') {
    if (!headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = siteCfg.contentType || 'application/json; charset=UTF-8';
    }
    fetchOpts.body = siteCfg.postBody ?? '{}';
  }

  const effectiveTimeoutSec = timeoutSec || 15;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutSec * 1000);
  fetchOpts.signal = controller.signal;

  const started = Date.now();
  try {
    const res = await fetch(targetUrl, fetchOpts);
    const rawElapsed = Date.now() - started;
    const text = await res.text();
    clearTimeout(timer);

    // 防止 macOS 休眠导致 wall-clock 耗时异常飙升（如 5802226ms）污染指标
    const skewedBySleep = rawElapsed > effectiveTimeoutSec * 1000 + 3000;
    const elapsed = skewedBySleep ? 0 : rawElapsed;

    const successKws = String(siteCfg.successKeywords || '')
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const expiredReason = detectSessionExpired(
      res,
      text,
      targetUrl,
      expiredKeywordsStr,
      siteCfg.successKeywords || '',
      siteCfg
    );
    const verificationMode = (res.ok && !expiredReason && successKws.length > 0) ? 'whitelist' : 'heuristic';
    return {
      targetUrl: sanitizeUrlForLog(targetUrl),
      method,
      status: res.status,
      ok: res.ok,
      redirected: res.redirected,
      finalUrl: sanitizeUrlForLog(res.url),
      elapsed,
      rawElapsed,
      skewedBySleep,
      expiredReason,
      verificationMode,
      preview: text.replace(/\s+/g, ' ').trim().slice(0, 320)
    };
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new Error(`请求超时 (>${effectiveTimeoutSec}s)`);
    }
    throw err;
  }
}

// ---------- 执行单站点保活 ----------
async function pingSite(site, tabs, originsSet, globalConfig, state, isManual) {
  const siteId = site.id;
  const primaryOrigin = Array.from(originsSet)[0];
  const now = Date.now();
  const lastAct = state.lastActivityBySite[siteId] || 0;
  const lastOk = state.lastSuccessBySite[siteId] || 0;
  const lastAttempt = state.lastAttemptBySite[siteId] || 0;
  const failures = state.failuresBySite[siteId] || 0;
  const wasExpired = !!state.expiredBySite[siteId];

  if (!isManual) {
    if (!site.enabled) return 'DISABLED';

    if (wasExpired) {
      if (lastAct > lastAttempt) {
        state.expiredBySite[siteId] = false;
      } else {
        const key = 'EXPIRED_HOLD';
        if (state.lastSkipKeyBySite[siteId] !== key) {
          appendSiteLog(state, siteId, 'WARN', primaryOrigin, '会话已标记失效，等待重新登录后自动同步新 Token 并恢复。');
          state.lastSkipKeyBySite[siteId] = key;
        }
        return 'EXPIRED';
      }
    }

    if (lastAct > 0 && now - lastAct < site.idleMin * 60_000) {
      const key = 'USER_ACTIVE';
      if (state.lastSkipKeyBySite[siteId] !== key) {
        appendSiteLog(state, siteId, 'INFO', primaryOrigin, `近期有真实操作（闲置 < ${site.idleMin} 分钟），跳过本次保活。`);
        state.lastSkipKeyBySite[siteId] = key;
      }
      return 'SKIP';
    }

    if (failures === 0 && lastOk > 0 && now - lastOk < site.intervalMin * 60_000) {
      return 'WAIT';
    }

    if (failures > 0) {
      const waitMin = failures >= globalConfig.maxFailures ? globalConfig.longRetryMin : globalConfig.retryMin;
      if (now - lastAttempt < waitMin * 60_000) {
        return 'BACKOFF';
      }
    }
  }

  state.lastSkipKeyBySite[siteId] = '';
  state.lastAttemptBySite[siteId] = now;

  let allOk = true;
  let anyExpired = false;
  let lastSuccessResult = null;
  let lastSuccessOrigin = primaryOrigin;

  for (const origin of originsSet) {
    try {
      const mergedKw = mergeExpiredKeywords(globalConfig.expiredKeywords, site.expiredKeywords);
      const result = await executeRequest(origin, site, globalConfig.timeoutSec, mergedKw);

      if (result.expiredReason) {
        // 鉴权失败：若开启自动同步 Token，先尝试立刻从打开页签的本地存储自愈一次
        if (site.autoSyncToken) {
          state.needTokenSyncBySite[siteId] = Date.now() + 30 * 60_000;
          const activeTab = tabs.find((t) => t.id && !t.discarded);
          if (activeTab && activeTab.id) {
            const healed = await trySyncFromTabStorage(site, activeTab.id, origin, '鉴权失败自动自愈');
            if (healed) {
              return 'SUCCESS';
            }
          }
        }

        anyExpired = true;
        allOk = false;
        state.expiredBySite[siteId] = true;
        state.failuresBySite[siteId] = failures + 1;
        appendSiteLog(
          state,
          siteId,
          'ERROR',
          origin,
          `疑似会话/Token 已失效：${result.expiredReason}（耗时 ${result.elapsed}ms）${site.autoSyncToken ? '，已开启自动抓取新 Token 监听。' : ''}`
        );
        if (shouldNotifyExpired(site, globalConfig) && !wasExpired) {
          await notifySessionExpired(site, origin, result.expiredReason, state);
        }
        continue;
      }

      if (!result.ok) {
        allOk = false;
        state.failuresBySite[siteId] = failures + 1;
        appendSiteLog(state, siteId, 'WARN', origin, `服务端异常响应 HTTP ${result.status}（耗时 ${result.elapsed}ms），将按退避策略重试。`);
        continue;
      }

      lastSuccessResult = result;
      lastSuccessOrigin = origin;
      const hiddenCount = tabs.filter((t) => !t.active).length;
      const modeTag = hiddenCount === tabs.length ? '全部在后台' : '含前台页签';
      const latencyLabel = result.skewedBySleep ? '跨休眠(已忽略耗时)' : `${result.elapsed}ms`;
      const verifyTag = result.verificationMode === 'whitelist' ? '白名单已校验' : '未命中失效特征';
      appendSiteLog(
        state,
        siteId,
        'SUCCESS',
        origin,
        `${isManual ? '[手动] ' : ''}保活请求成功 (${result.method} HTTP ${result.status}, ${verifyTag}, ${latencyLabel}, ${tabs.length}页签/${modeTag})`
      );
    } catch (err) {
      allOk = false;
      state.failuresBySite[siteId] = failures + 1;
      appendSiteLog(state, siteId, 'WARN', origin, `保活请求失败：${err.message || String(err)}（连续第 ${state.failuresBySite[siteId]} 次）`);
    }
  }

  if (anyExpired) {
    state.dailyStats.fail += 1;
    recordSitePulse(state, siteId, { ok: false, expired: true, ms: 0 });
    return 'EXPIRED';
  }
  if (!allOk) {
    state.dailyStats.fail += 1;
    recordSitePulse(state, siteId, { ok: false, expired: false, ms: 0 });
    return 'ERROR';
  }

  state.dailyStats.success += 1;
  recordSitePulse(state, siteId, { ok: true, expired: false, ms: lastSuccessResult ? lastSuccessResult.elapsed : 0 });
  state.failuresBySite[siteId] = 0;
  state.expiredBySite[siteId] = false;
  state.needTokenSyncBySite[siteId] = 0;
  state.lastSuccessBySite[siteId] = Date.now();

  if (shouldNotifySuccess(site, globalConfig) && lastSuccessResult) {
    await notifyKeepAliveSuccess(site, lastSuccessOrigin, lastSuccessResult, state);
  }

  if (site.pokeFrontend) {
    for (const tab of tabs) {
      if (tab.id && !tab.discarded) {
        chrome.tabs.sendMessage(tab.id, { type: 'POKE_FRONTEND' }).catch(() => {});
      }
    }
  }
  return 'SUCCESS';
}

// ---------- 主调度循环 ----------
async function runCycle(isManual = false, onlySiteId = null) {
  const summary = {
    busy: false,
    total: 0,
    success: 0,
    failed: 0,
    expired: 0,
    skipped: 0,
    noOpenTabs: false,
    results: []
  };
  if (runningLock) {
    summary.busy = true;
    return summary;
  }
  runningLock = true;

  const recordOutcome = (site, status) => {
    summary.results.push({ siteId: site.id, name: site.name, status });
    if (status === 'SUCCESS') {
      summary.total += 1;
      summary.success += 1;
    } else if (status === 'EXPIRED') {
      summary.total += 1;
      summary.expired += 1;
    } else if (status === 'ERROR') {
      summary.total += 1;
      summary.failed += 1;
    } else {
      summary.skipped += 1;
    }
  };

  try {
    const { globalConfig, sites, state, sniffer } = await loadData();
    const now = Date.now();

    // 自动按保留天数清理过期日志
    pruneExpiredLogs(state, globalConfig.logRetentionDays);

    const sniffing = sniffer.activeUntil > now;
    const bySiteId = await findTabsBySite(sites, globalConfig.autoProtectDiscard);
    syncFavIconsFromTabs(state, bySiteId);

    if (!isManual) {
      // 检测系统休眠恢复：设置 15 秒网络稳定缓冲期，避免 Power Nap 瞬间假报错
      if (state.lastTickAt > 0) {
        const gapSec = Math.round((now - state.lastTickAt) / 1000);
        if (gapSec > 180) {
          appendSystemLog(state, 'INFO', `检测到系统从休眠恢复（间隔 ${gapSec} 秒），等待网络稳定 15 秒后恢复保活。`);
          state.wakeCooldownUntil = now + 15_000;
          state.lastTickAt = now;
          await saveState(state);
          await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
          return summary;
        }
      }
      state.lastTickAt = now;

      if ((state.wakeCooldownUntil || 0) > now) {
        await saveState(state);
        return summary;
      }

      // 若本机网络离线，跳过本次定时检查，不累计失败与报错日志
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await saveState(state);
        return summary;
      }

      // 工作时段静默检查（夜间自动静默，手动保活不受限）
      if (!isWithinWorkHours(globalConfig)) {
        if (!state.inQuietHoursLogged) {
          appendSystemLog(state, 'INFO', `当前处于非工作静默时段（工作时段：${globalConfig.workStart}–${globalConfig.workEnd}），自动保活暂停。`);
          state.inQuietHoursLogged = true;
        }
        await saveState(state);
        await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
        return summary;
      } else if (state.inQuietHoursLogged) {
        appendSystemLog(state, 'INFO', '已进入工作时段，恢复自动保活。');
        state.inQuietHoursLogged = false;
      }
    }

    const anySiteEnabled = sites.some((s) => s.enabled);

    if (!anySiteEnabled && !isManual) {
      await saveState(state);
      await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
      return summary;
    }

    if (onlySiteId) {
      const targetSite = sites.find((s) => s.id === onlySiteId);
      const entry = bySiteId.get(onlySiteId);
      if (!targetSite) {
        appendSystemLog(state, 'WARN', '未找到指定的保活网站配置。');
        summary.skipped += 1;
      } else if (!isManual && !targetSite.enabled) {
        recordOutcome(targetSite, 'DISABLED');
      } else if (!entry) {
        if (isManual) {
          appendSiteLog(state, targetSite.id, 'INFO', targetSite.domain, '当前未在浏览器中打开该网站标签页，无法执行手动保活。');
        }
        summary.noOpenTabs = true;
        recordOutcome(targetSite, 'NO_TAB');
      } else {
        const status = await pingSite(entry.site, entry.tabs, entry.origins, globalConfig, state, isManual);
        recordOutcome(entry.site, status);
      }
      await saveState(state);
      await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
      return summary;
    }

    if (bySiteId.size === 0) {
      summary.noOpenTabs = true;
      summary.skipped = sites.length;
      if (isManual) {
        appendSystemLog(state, 'INFO', '当前未检测到任何已打开的配置网站标签页。');
      }
      await saveState(state);
      await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
      return summary;
    }

    for (const site of sites) {
      const entry = bySiteId.get(site.id);
      if (!entry) {
        summary.skipped += 1;
        continue;
      }
      if (!site.enabled) {
        recordOutcome(site, 'DISABLED');
        continue;
      }
      const status = await pingSite(entry.site, entry.tabs, entry.origins, globalConfig, state, isManual);
      recordOutcome(entry.site, status);
    }

    if (summary.total === 0 && isManual) {
      appendSystemLog(state, 'INFO', '全部手动保活已跳过：当前已打开站点均处于暂停状态。');
    }

    await saveState(state);
    await refreshActionIconUI(sites, state, bySiteId, sniffing, globalConfig);
    return summary;
  } finally {
    runningLock = false;
  }
}

// ==========================================================
// 按站点接口探测器 + 同接口/跨接口自动 Token 同步监听
// ==========================================================
function extractRequestBody(reqBody) {
  if (!reqBody) return { body: '', contentTypeHint: '' };
  if (Array.isArray(reqBody.raw) && reqBody.raw.length > 0) {
    try {
      const decoder = new TextDecoder('utf-8');
      let text = '';
      for (const chunk of reqBody.raw) {
        if (chunk.bytes) {
          text += decoder.decode(chunk.bytes, { stream: true });
        }
        if (text.length > 8192) break;
      }
      text += decoder.decode();
      return { body: text.slice(0, 8192), contentTypeHint: 'application/json; charset=UTF-8' };
    } catch {
      return { body: '', contentTypeHint: '' };
    }
  }
  if (reqBody.formData) {
    const params = new URLSearchParams();
    for (const [k, arr] of Object.entries(reqBody.formData)) {
      if (Array.isArray(arr)) {
        for (const v of arr) params.append(k, String(v));
      }
    }
    return {
      body: params.toString().slice(0, 8192),
      contentTypeHint: 'application/x-www-form-urlencoded; charset=UTF-8'
    };
  }
  return { body: '', contentTypeHint: '' };
}

function classifyCandidate(pathWithQuery, method, body, statusCode) {
  const combined = `${pathWithQuery} ${(body || '').slice(0, 500)}`;
  if (RISKY_RE.test(combined)) {
    return { level: 'risky', rank: 3, tag: '疑似写操作/退出，不推荐' };
  }
  if (statusCode === 200 && READONLY_HINT_RE.test(pathWithQuery)) {
    return { level: 'recommended', rank: 1, tag: '推荐只读候选' };
  }
  if (statusCode === 200 && method === 'GET') {
    return { level: 'recommended', rank: 1, tag: '推荐 GET 只读' };
  }
  if (statusCode === 200) {
    return { level: 'neutral', rank: 2, tag: '普通 200 接口（请确认只读）' };
  }
  return { level: 'neutral', rank: 4, tag: `HTTP ${statusCode}` };
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (STATIC_EXT_RE.test(details.url)) return;

    let u;
    try {
      u = new URL(details.url);
    } catch {
      return;
    }

    const now = Date.now();
    // 快路径：仅拦截已配置站点或向导草稿域名的请求（对其他所有网页零开销）
    if (cacheHydrated) {
      const isWizardSniffing = cachedSnifferUntil > now &&
        cachedSnifferSiteId === WIZARD_SNIFF_KEY &&
        !!cachedSnifferDraftDomain &&
        matchSiteDomain(u, cachedSnifferDraftDomain);
      const matched = findMatchingSite(u, cachedSites);
      if (!matched && !isWizardSniffing) return;

      const isSniffingThis = isWizardSniffing ||
        (matched && cachedSnifferUntil > now && cachedSnifferSiteId === matched.id);
      const isSamePath = matched && matched.enabled && matched.autoSyncToken &&
        String(details.method || 'GET').toUpperCase() === matched.method &&
        u.pathname === getSitePathname(matched.endpointPath);
      const isNeedSync = matched && matched.enabled && matched.autoSyncToken && ((cachedNeedSyncUntilBySite[matched.id] || 0) > now);

      if (!isSniffingThis && !isSamePath && !isNeedSync) return;
    }

    const extracted = extractRequestBody(details.requestBody);
    const snapshot = {
      requestId: details.requestId,
      url: details.url,
      origin: u.origin,
      pathname: u.pathname,
      pathWithQuery: u.pathname + u.search,
      method: (details.method || 'GET').toUpperCase(),
      body: extracted.body,
      contentType: extracted.contentTypeHint,
      capturedHeaders: {},
      authHeader: '',
      ts: now
    };

    pendingRequests.set(snapshot.requestId, snapshot);
    if (pendingRequests.size > 150) {
      const cutoff = now - 30_000;
      for (const [k, v] of pendingRequests.entries()) {
        if (v.ts < cutoff) pendingRequests.delete(k);
      }
    }
  },
  { urls: ['<all_urls>'], types: ['xmlhttprequest', 'other'] },
  ['requestBody']
);

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    const item = pendingRequests.get(details.requestId);
    if (!item || !Array.isArray(details.requestHeaders)) return;

    for (const h of details.requestHeaders) {
      if (!h.name || !h.value) continue;
      const lower = h.name.toLowerCase();
      if (lower === 'content-type') {
        item.contentType = h.value;
        continue;
      }
      if (lower === 'authorization') {
        item.authHeader = h.value;
        continue;
      }
      if (IGNORED_HEADERS.has(lower) || lower.startsWith('sec-')) {
        continue;
      }
      item.capturedHeaders[h.name] = h.value;
    }
  },
  { urls: ['<all_urls>'], types: ['xmlhttprequest', 'other'] },
  ['requestHeaders']
);

chrome.webRequest.onCompleted.addListener(
  (details) => {
    const item = pendingRequests.get(details.requestId);
    if (!item) return;
    pendingRequests.delete(details.requestId);

    (async () => {
      if (!cacheHydrated) await initPromise;
      const { globalConfig, sites, state, sniffer } = await loadData();
      let u;
      try { u = new URL(item.url); } catch { return; }

      const now = Date.now();
      const matchedSite = findMatchingSite(u, sites);
      const isWizardSniffing = sniffer.activeUntil > now &&
        sniffer.targetSiteId === WIZARD_SNIFF_KEY &&
        !!sniffer.draftDomain &&
        matchSiteDomain(u, sniffer.draftDomain);
      if (!matchedSite && !isWizardSniffing) return;

      const statusOk = details.statusCode >= 200 && details.statusCode < 300;
      const sniffBucketId = isWizardSniffing
        ? WIZARD_SNIFF_KEY
        : (sniffer.activeUntil > now && matchedSite && sniffer.targetSiteId === matchedSite.id ? matchedSite.id : '');

      // 1) 若正在探测该站点（含向导草稿域名），串行写入候选接口避免并发请求互相覆盖
      if (sniffBucketId) {
        const cls = classifyCandidate(item.pathWithQuery, item.method, item.body, details.statusCode);
        const key = `${item.method} ${item.pathWithQuery}`;
        const mergedHeaders = { ...item.capturedHeaders };
        if (item.authHeader) mergedHeaders.Authorization = item.authHeader;
        const headersJson = Object.keys(mergedHeaders).length > 0 ? JSON.stringify(mergedHeaders) : '';

        await enqueueSnifferUpdate(async () => {
          const latest = await loadData();
          const curSniffer = latest.sniffer;
          const curNow = Date.now();
          const stillMatching = sniffBucketId === WIZARD_SNIFF_KEY
            ? (curSniffer.activeUntil > curNow && curSniffer.targetSiteId === WIZARD_SNIFF_KEY && !!curSniffer.draftDomain && matchSiteDomain(u, curSniffer.draftDomain))
            : (curSniffer.activeUntil > curNow && curSniffer.targetSiteId === sniffBucketId);
          if (!stillMatching) return;

          if (!curSniffer.candidatesBySite[sniffBucketId]) {
            curSniffer.candidatesBySite[sniffBucketId] = [];
          }
          const list = curSniffer.candidatesBySite[sniffBucketId];
          const existing = list.find((c) => c.key === key);

          if (existing) {
            existing.hits = (existing.hits || 1) + 1;
            existing.lastSeen = curNow;
            existing.statusCode = details.statusCode;
            if (item.body) existing.body = item.body;
            if (item.contentType) existing.contentType = item.contentType;
            if (headersJson) existing.capturedHeaders = headersJson;
            existing.level = cls.level;
            existing.rank = cls.rank;
            existing.tag = cls.tag;
          } else {
            list.push({
              key,
              siteId: sniffBucketId,
              origin: item.origin,
              pathWithQuery: item.pathWithQuery,
              method: item.method,
              contentType: item.contentType || 'application/json; charset=UTF-8',
              body: item.body || '',
              capturedHeaders: headersJson,
              statusCode: details.statusCode,
              hits: 1,
              lastSeen: curNow,
              level: cls.level,
              rank: cls.rank,
              tag: cls.tag
            });
          }
          list.sort((a, b) => (a.rank - b.rank) || (b.hits - a.hits) || (b.lastSeen - a.lastSeen));
          if (list.length > MAX_CANDIDATES_PER_SITE) list.length = MAX_CANDIDATES_PER_SITE;
          await saveSniffer(curSniffer);
        });
      }

      // 2) 自动同步最新 Token（仅对已启用站点且采信 HTTP 2xx 成功请求，锁定原业务操作，仅更新鉴权字段）
      if (!matchedSite || !matchedSite.enabled || !matchedSite.autoSyncToken || !statusOk) return;

      const freshHeaderTokens = {};
      if (item.authHeader) freshHeaderTokens.authorization = item.authHeader;
      for (const [hk, hv] of Object.entries(item.capturedHeaders || {})) {
        if (hv) freshHeaderTokens[hk.toLowerCase()] = hv;
      }

      const freshTokenMap = {
        ...extractTokenMapFromSearchParams(item.pathWithQuery),
        ...extractTokenMapFromBody(item.body),
        ...freshHeaderTokens
      };

      const isSameOp = isSameBusinessOperation(matchedSite, item);

      if (isSameOp) {
        const bodyRes = replaceTokenValuesInBody(matchedSite.postBody, freshTokenMap);
        const pathRes = replaceTokenValuesInPath(matchedSite.endpointPath, freshTokenMap);
        const hdrRes = replaceTokenValuesInHeaders(matchedSite.customHeaders, freshHeaderTokens, true);

        const changes = [];
        const updated = { ...matchedSite };
        if (bodyRes.changed) {
          updated.postBody = bodyRes.newBody;
          changes.push(`请求体鉴权(${bodyRes.updatedKeys.join(', ')})`);
        }
        if (pathRes.changed) {
          updated.endpointPath = pathRes.newPath;
          changes.push(`查询鉴权(${pathRes.updatedKeys.join(', ')})`);
        }
        if (hdrRes.changed) {
          updated.customHeaders = hdrRes.newHeaders;
          changes.push(`请求头鉴权(${hdrRes.updatedKeys.join(', ')})`);
        }

        if (changes.length > 0) {
          const idx = sites.findIndex((s) => s.id === matchedSite.id);
          if (idx >= 0) {
            sites[idx] = updated;
            state.expiredBySite[matchedSite.id] = false;
            state.failuresBySite[matchedSite.id] = 0;
            state.needTokenSyncBySite[matchedSite.id] = 0;
            state.lastTokenSyncAtBySite[matchedSite.id] = Date.now();
            appendSiteLog(
              state,
              matchedSite.id,
              'SUCCESS',
              item.origin,
              `捕获到同业务接口的最新鉴权信息，已安全更新${changes.join('与')}（已锁定原业务参数）。`
            );
            await saveSites(sites);
            await saveState(state);
            await syncActionUI(sites, state, sniffer, globalConfig);
          }
        }
        return;
      }

      // 3) 处于「待同步新 Token」窗口内时，尝试从同站其他 200 接口提取同名 Token 字段并实测校验（绝不覆盖原业务参数）
      const needSyncUntil = state.needTokenSyncBySite[matchedSite.id] || 0;
      if (needSyncUntil > now) {
        const extractedTokens = {
          ...extractTokenMapFromSearchParams(item.pathWithQuery),
          ...extractTokenMapFromBody(item.body)
        };
        if (item.authHeader) extractedTokens.authorization = item.authHeader;
        for (const [hk, hv] of Object.entries(item.capturedHeaders || {})) {
          if (TOKEN_KEY_RE.test(hk) && hv) {
            extractedTokens[hk.toLowerCase()] = hv;
          }
        }
        if (Object.keys(extractedTokens).length > 0) {
          await applyVerifiedTokenUpdates(
            matchedSite.id,
            item.origin,
            extractedTokens,
            `同站接口 ${item.pathname}`
          );
        }
      }
    })();
  },
  { urls: ['<all_urls>'], types: ['xmlhttprequest', 'other'] }
);

// ---------- 生命周期与消息处理 ----------
chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  const { globalConfig, sites, state } = await loadData();
  pruneExpiredLogs(state, globalConfig.logRetentionDays);
  await syncDynamicContentScripts(sites);
  appendSystemLog(state, 'INFO', `常在线已就绪（已配置 ${sites.length} 个网站，日志保留 ${globalConfig.logRetentionDays} 天）。`);
  await saveState(state);
  await runCycle(false);
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  const { globalConfig, sites, state } = await loadData();
  pruneExpiredLogs(state, globalConfig.logRetentionDays);
  await saveState(state);
  await syncDynamicContentScripts(sites);
  await runCycle(false);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    runCycle(false);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    await ensureAlarm();
    const { globalConfig, sites, state, sniffer } = await loadData();

    if (msg.type === 'USER_ACTIVITY' && msg.origin) {
      let u;
      try { u = new URL(msg.origin); } catch { sendResponse({ ok: false }); return; }
      const site = findMatchingSite(u, sites);
      if (site) {
        state.lastActivityBySite[site.id] = msg.ts || Date.now();
        if (state.expiredBySite[site.id]) {
          state.expiredBySite[site.id] = false;
        }
        await saveState(state);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'PAGE_LOADED' && msg.origin) {
      let u;
      try { u = new URL(msg.origin); } catch { sendResponse({ ok: false }); return; }
      const site = findMatchingSite(u, sites);
      if (site && site.enabled && site.autoSyncToken) {
        // 打开/重新登录刷新页面时，开启 30 分钟动态 Token 同步窗口，并尝试从页面存储中立即同步
        const now = Date.now();
        state.needTokenSyncBySite[site.id] = now + 30 * 60_000;
        await saveState(state);

        const lastCheck = lastStorageSyncCheckBySite.get(site.id) || 0;
        if (now - lastCheck > 20_000 && sender && sender.tab && sender.tab.id) {
          lastStorageSyncCheckBySite.set(site.id, now);
          await trySyncFromTabStorage(site, sender.tab.id, msg.origin, '页面重载/重登自动检查');
        }
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'LIFECYCLE_EVENT' && msg.origin) {
      let u;
      try { u = new URL(msg.origin); } catch { sendResponse({ ok: false }); return; }
      const site = findMatchingSite(u, sites);
      if (site) {
        appendSiteLog(state, site.id, 'INFO', msg.origin, `标签页生命周期：${msg.event}${msg.hidden ? ' (后台)' : ' (前台)'}`);
        await saveState(state);
        if (site.enabled && String(msg.event || '').startsWith('resume')) {
          runCycle(false, site.id);
        }
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'GET_STATUS') {
      const removed = pruneExpiredLogs(state, globalConfig.logRetentionDays);
      if (removed > 0) {
        await saveState(state);
      }
      const bySiteId = await findTabsBySite(sites, globalConfig.autoProtectDiscard);
      const favChanged = syncFavIconsFromTabs(state, bySiteId);
      if (favChanged) {
        await saveState(state);
      }
      const inQuietHours = !isWithinWorkHours(globalConfig);
      await refreshActionIconUI(sites, state, bySiteId, sniffer.activeUntil > Date.now(), globalConfig);
      const notificationPermission = await getNotificationPermissionLevel();
      const alarmObj = await chrome.alarms.get(ALARM_NAME);
      const nextAlarmAt = alarmObj && alarmObj.scheduledTime ? alarmObj.scheduledTime : 0;
      const siteSummaries = await Promise.all(sites.map(async (site) => {
        const entry = bySiteId.get(site.id);
        const tabs = entry ? entry.tabs : [];
        const ds = state.dailyStatsBySite[site.id] || { success: 0, fail: 0, lastLatencyMs: 0 };
        const hasPermission = await hasSiteHostPermission(site);
        return {
          site,
          hasPermission,
          tabCount: tabs.length,
          protectedCount: tabs.filter((t) => t.autoDiscardable === false).length,
          origins: entry ? Array.from(entry.origins) : [],
          lastActivity: state.lastActivityBySite[site.id] || 0,
          lastSuccess: state.lastSuccessBySite[site.id] || 0,
          lastAttempt: state.lastAttemptBySite[site.id] || 0,
          failures: state.failuresBySite[site.id] || 0,
          expired: !!state.expiredBySite[site.id],
          logCount: (state.logsBySite[site.id] || []).length,
          dailySuccess: ds.success || 0,
          dailyFail: ds.fail || 0,
          lastLatencyMs: ds.lastLatencyMs || 0,
          lastTokenSyncAt: state.lastTokenSyncAtBySite[site.id] || 0,
          recentPulses: state.recentPulsesBySite[site.id] || [],
          favIconUrl: (entry && entry.favIconUrl) || (state.favIconBySite && state.favIconBySite[site.id]) || ''
        };
      }));
      sendResponse({
        globalConfig,
        sites,
        siteSummaries,
        logsBySite: state.logsBySite,
        systemLogs: state.systemLogs,
        dailyStats: state.dailyStats,
        lastTickAt: state.lastTickAt,
        nextAlarmAt,
        inQuietHours,
        notificationPermission,
        sniffer
      });
      return;
    }

    if (msg.type === 'PERMISSIONS_UPDATED') {
      await syncDynamicContentScripts(sites);
      for (const site of sites) {
        if (await hasSiteHostPermission(site)) {
          await injectContentScriptToMatchingTabs(site);
        }
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'TEST_NOTIFICATION') {
      const perm = await getNotificationPermissionLevel();
      const nid = `kd--test--system--${Date.now()}`;
      const res = await createDesktopNotification(nid, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title: '✅ 保活桌面通知测试成功',
        message: `如果你在 macOS 右上角看到这条横幅，说明桌面通知链路完全正常（${formatTime()}）。`,
        priority: 2,
        silent: false
      });
      sendResponse({ ok: res.ok, permission: perm, error: res.error || '' });
      return;
    }

    if (msg.type === 'MANUAL_PING') {
      const summary = await runCycle(true, msg.siteId || null);
      sendResponse({
        ok: !summary.busy && summary.total > 0 && summary.failed === 0 && summary.expired === 0,
        summary
      });
      return;
    }

    if (msg.type === 'OPEN_SITE') {
      const target = sites.find((s) => s.id === msg.siteId);
      if (!target) {
        sendResponse({ ok: false, error: '未找到该站点配置' });
        return;
      }
      // 如果已有打开的同站点页签，直接激活切换；否则按完整 siteUrl 打开新页签
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (!tab.id || !tab.url || !/^https?:\/\//i.test(tab.url)) continue;
        let u;
        try { u = new URL(tab.url); } catch { continue; }
        if (matchSiteDomain(u, target.domain)) {
          if (tab.windowId !== undefined) {
            await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
          }
          await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
          sendResponse({ ok: true, action: 'focused', tabId: tab.id });
          return;
        }
      }

      const launchUrl = target.siteUrl || (target.domain && !target.domain.startsWith('*.') ? `https://${target.domain}` : '');
      if (!launchUrl) {
        sendResponse({ ok: false, error: '通配符域名无固定入口地址，请填写具体网址后再打开。' });
        return;
      }
      const created = await chrome.tabs.create({ url: launchUrl, active: true });
      sendResponse({ ok: true, action: 'created', tabId: created && created.id });
      return;
    }

    if (msg.type === 'OPEN_EXPIRED_SITES') {
      const expiredSites = sites.filter((s) => s.enabled && !!state.expiredBySite[s.id]);
      if (expiredSites.length === 0) {
        sendResponse({ ok: true, focused: 0, total: 0 });
        return;
      }
      const tabs = await chrome.tabs.query({});
      const matchedEntries = [];

      for (const target of expiredSites) {
        for (const tab of tabs) {
          if (!tab.id || !tab.url || !/^https?:\/\//i.test(tab.url)) continue;
          let u;
          try { u = new URL(tab.url); } catch { continue; }
          if (matchSiteDomain(u, target.domain)) {
            matchedEntries.push({ site: target, tab });
            break;
          }
        }
      }

      if (matchedEntries.length === 0) {
        sendResponse({ ok: true, focused: 0, total: 0 });
        return;
      }

      // 仅切换到已打开的对应标签页检查登录态（绝不新开重复页面）；
      // 若当前正停留在某个失效标签页且还有其他失效站点，自动切换到下一个
      const activeIdx = matchedEntries.findIndex((e) => e.tab.active);
      const pick = (activeIdx >= 0 && matchedEntries.length > 1)
        ? matchedEntries[(activeIdx + 1) % matchedEntries.length]
        : matchedEntries[0];

      if (pick.tab.windowId !== undefined) {
        await chrome.windows.update(pick.tab.windowId, { focused: true }).catch(() => {});
      }
      await chrome.tabs.update(pick.tab.id, { active: true }).catch(() => {});
      sendResponse({ ok: true, focused: 1, total: matchedEntries.length, siteName: pick.site.name });
      return;
    }

    if (msg.type === 'REORDER_SITE') {
      const idx = sites.findIndex((s) => s.id === msg.siteId);
      if (idx < 0) {
        sendResponse({ ok: false });
        return;
      }
      const dir = msg.direction;
      let targetIdx = idx;
      if (dir === 'up' && idx > 0) targetIdx = idx - 1;
      else if (dir === 'down' && idx < sites.length - 1) targetIdx = idx + 1;
      else if (dir === 'top' && idx > 0) targetIdx = 0;

      if (targetIdx !== idx) {
        const [moved] = sites.splice(idx, 1);
        sites.splice(targetIdx, 0, moved);
        await saveSites(sites);
        await syncActionUI(sites, state, sniffer, globalConfig);
      }
      sendResponse({ ok: true, sites });
      return;
    }

    if (msg.type === 'REORDER_SITES_ORDER') {
      const orderedIds = Array.isArray(msg.orderedIds) ? msg.orderedIds : [];
      if (orderedIds.length === 0) {
        sendResponse({ ok: false });
        return;
      }
      const byId = new Map(sites.map((s) => [s.id, s]));
      const nextSites = [];
      const seen = new Set();
      for (const id of orderedIds) {
        if (byId.has(id) && !seen.has(id)) {
          nextSites.push(byId.get(id));
          seen.add(id);
        }
      }
      for (const s of sites) {
        if (!seen.has(s.id)) nextSites.push(s);
      }
      const changed = nextSites.some((s, i) => !sites[i] || sites[i].id !== s.id);
      if (changed) {
        await saveSites(nextSites);
        await syncActionUI(nextSites, state, sniffer, globalConfig);
      }
      sendResponse({ ok: true, sites: nextSites });
      return;
    }

    if (msg.type === 'SET_ALL_SITES_ENABLED') {
      const nextEnabled = !!msg.enabled;
      for (const s of sites) {
        s.enabled = nextEnabled;
      }
      await saveSites(sites);
      appendSystemLog(state, 'INFO', nextEnabled ? `已全部开启保活（共 ${sites.length} 个网站）。` : `已全部暂停保活（共 ${sites.length} 个网站）。`);
      await saveState(state);
      await syncActionUI(sites, state, sniffer, globalConfig);
      sendResponse({ ok: true, enabled: nextEnabled });
      return;
    }

    if (msg.type === 'TOGGLE_SITE') {
      const target = sites.find((s) => s.id === msg.siteId);
      if (target) {
        target.enabled = typeof msg.enabled === 'boolean' ? msg.enabled : !target.enabled;
        await saveSites(sites);
        appendSiteLog(state, target.id, 'INFO', target.domain, target.enabled ? '已启用该站点自动保活。' : '已暂停该站点自动保活。');
        await saveState(state);
        await syncActionUI(sites, state, sniffer, globalConfig);
        sendResponse({ ok: true, enabled: target.enabled });
        return;
      }
      sendResponse({ ok: false });
      return;
    }

    if (msg.type === 'SAVE_SITE') {
      const normalized = normalizeSite(msg.site || {}, sites.length);
      const idx = sites.findIndex((s) => s.id === normalized.id);
      if (idx >= 0) {
        sites[idx] = normalized;
      } else {
        sites.push(normalized);
      }
      await saveSites(sites);
      await syncDynamicContentScripts(sites);
      await injectContentScriptToMatchingTabs(normalized);
      appendSiteLog(state, normalized.id, 'INFO', normalized.domain, `配置已保存：${normalized.method} ${sanitizeUrlForLog(normalized.endpointPath)}（闲置 ${normalized.idleMin} 分钟 / 间隔 ${normalized.intervalMin} 分钟）。`);
      await saveState(state);
      await syncActionUI(sites, state, sniffer, globalConfig);
      sendResponse({ ok: true, site: normalized, sites });
      return;
    }

    if (msg.type === 'DELETE_SITE') {
      const deletedIndex = sites.findIndex((s) => s.id === msg.siteId);
      const deletedSite = deletedIndex >= 0 ? sites[deletedIndex] : null;
      const deletedSnapshot = (msg.includeUndoSnapshot && deletedSite)
        ? {
            site: deletedSite,
            index: deletedIndex,
            state: {
              lastActivity: state.lastActivityBySite[msg.siteId],
              lastSuccess: state.lastSuccessBySite[msg.siteId],
              lastAttempt: state.lastAttemptBySite[msg.siteId],
              failures: state.failuresBySite[msg.siteId],
              expired: state.expiredBySite[msg.siteId],
              lastSkipKey: state.lastSkipKeyBySite[msg.siteId],
              needTokenSync: state.needTokenSyncBySite[msg.siteId],
              lastTokenSyncAt: state.lastTokenSyncAtBySite[msg.siteId],
              dailyStats: state.dailyStatsBySite[msg.siteId],
              recentPulses: state.recentPulsesBySite[msg.siteId],
              favIcon: state.favIconBySite ? state.favIconBySite[msg.siteId] : undefined,
              logs: state.logsBySite[msg.siteId]
            },
            snifferCandidates: sniffer.candidatesBySite ? sniffer.candidatesBySite[msg.siteId] : undefined
          }
        : null;
      const nextSites = sites.filter((s) => s.id !== msg.siteId);
      await saveSites(nextSites);
      delete state.lastActivityBySite[msg.siteId];
      delete state.lastSuccessBySite[msg.siteId];
      delete state.lastAttemptBySite[msg.siteId];
      delete state.failuresBySite[msg.siteId];
      delete state.expiredBySite[msg.siteId];
      delete state.lastSkipKeyBySite[msg.siteId];
      delete state.needTokenSyncBySite[msg.siteId];
      delete state.lastTokenSyncAtBySite[msg.siteId];
      delete state.dailyStatsBySite[msg.siteId];
      delete state.recentPulsesBySite[msg.siteId];
      if (state.favIconBySite) delete state.favIconBySite[msg.siteId];
      delete state.logsBySite[msg.siteId];
      if (sniffer.candidatesBySite) delete sniffer.candidatesBySite[msg.siteId];
      if (sniffer.targetSiteId === msg.siteId) {
        sniffer.activeUntil = 0;
        sniffer.targetSiteId = nextSites[0] ? nextSites[0].id : '';
      }

      const shouldRevoke = msg.revokePermission === true;
      let permissionRevoked = false;
      let permissionKeptReason = '';
      if (shouldRevoke && deletedSite) {
        const removableOrigins = getRemovableOriginPatterns(deletedSite, nextSites);
        if (removableOrigins.length === 0) {
          permissionKeptReason = 'shared';
        } else {
          const grantedOrigins = [];
          for (const pat of removableOrigins) {
            const has = await chrome.permissions.contains({ origins: [pat] }).catch(() => false);
            if (has) grantedOrigins.push(pat);
          }
          if (grantedOrigins.length > 0) {
            permissionRevoked = await chrome.permissions.remove({ origins: grantedOrigins }).catch(() => false);
            if (permissionRevoked) {
              appendSystemLog(state, 'INFO', `已删除站点「${deletedSite.name}」并撤销域名权限（${deletedSite.domain}）。`);
            } else {
              permissionKeptReason = 'failed';
            }
          } else {
            permissionKeptReason = 'not_granted';
          }
        }
      }

      await saveState(state);
      await saveSniffer(sniffer);
      await syncDynamicContentScripts(nextSites);
      await syncActionUI(nextSites, state, sniffer, globalConfig);
      sendResponse({
        ok: true,
        sites: nextSites,
        permissionRevoked,
        permissionKeptReason,
        deletedSnapshot
      });
      return;
    }

    if (msg.type === 'RESTORE_SITE') {
      const snap = msg.snapshot;
      if (!snap || !snap.site || !snap.site.id) {
        sendResponse({ ok: false, error: '无效的站点恢复快照' });
        return;
      }
      const restored = normalizeSite(snap.site, sites.length);
      const nextSites = sites.filter((s) => s.id !== restored.id);
      const insertIdx = Number.isFinite(Number(snap.index))
        ? Math.max(0, Math.min(nextSites.length, Number(snap.index)))
        : nextSites.length;
      nextSites.splice(insertIdx, 0, restored);

      const st = snap.state || {};
      const id = restored.id;
      if (st.lastActivity !== undefined) state.lastActivityBySite[id] = st.lastActivity;
      if (st.lastSuccess !== undefined) state.lastSuccessBySite[id] = st.lastSuccess;
      if (st.lastAttempt !== undefined) state.lastAttemptBySite[id] = st.lastAttempt;
      if (st.failures !== undefined) state.failuresBySite[id] = st.failures;
      if (st.expired !== undefined) state.expiredBySite[id] = st.expired;
      if (st.lastSkipKey !== undefined) state.lastSkipKeyBySite[id] = st.lastSkipKey;
      if (st.needTokenSync !== undefined) state.needTokenSyncBySite[id] = st.needTokenSync;
      if (st.lastTokenSyncAt !== undefined) state.lastTokenSyncAtBySite[id] = st.lastTokenSyncAt;
      if (st.dailyStats !== undefined) state.dailyStatsBySite[id] = st.dailyStats;
      if (st.recentPulses !== undefined) state.recentPulsesBySite[id] = st.recentPulses;
      if (st.favIcon !== undefined) {
        if (!state.favIconBySite) state.favIconBySite = {};
        state.favIconBySite[id] = st.favIcon;
      }
      if (Array.isArray(st.logs)) state.logsBySite[id] = st.logs;
      if (Array.isArray(snap.snifferCandidates)) {
        if (!sniffer.candidatesBySite) sniffer.candidatesBySite = {};
        sniffer.candidatesBySite[id] = snap.snifferCandidates;
      }

      await saveSites(nextSites);
      await saveState(state);
      await saveSniffer(sniffer);
      await syncDynamicContentScripts(nextSites);
      await injectContentScriptToMatchingTabs(restored);
      await syncActionUI(nextSites, state, sniffer, globalConfig);
      sendResponse({ ok: true, site: restored, sites: nextSites });
      return;
    }

    if (msg.type === 'REVOKE_DELETED_SITE_PERMISSION') {
      const targetSite = msg.site;
      if (!targetSite || !targetSite.domain) {
        sendResponse({ ok: true, permissionRevoked: false, permissionKeptReason: 'invalid' });
        return;
      }
      const removableOrigins = getRemovableOriginPatterns(targetSite, sites);
      let permissionRevoked = false;
      let permissionKeptReason = '';
      if (removableOrigins.length === 0) {
        permissionKeptReason = 'shared';
      } else {
        const grantedOrigins = [];
        for (const pat of removableOrigins) {
          const has = await chrome.permissions.contains({ origins: [pat] }).catch(() => false);
          if (has) grantedOrigins.push(pat);
        }
        if (grantedOrigins.length > 0) {
          permissionRevoked = await chrome.permissions.remove({ origins: grantedOrigins }).catch(() => false);
          if (permissionRevoked) {
            appendSystemLog(state, 'INFO', `已撤销已删除站点「${targetSite.name || targetSite.domain}」的域名权限（${targetSite.domain}）。`);
            await saveState(state);
          } else {
            permissionKeptReason = 'failed';
          }
        } else {
          permissionKeptReason = 'not_granted';
        }
      }
      sendResponse({ ok: true, permissionRevoked, permissionKeptReason });
      return;
    }

    if (msg.type === 'SAVE_GLOBAL') {
      const next = {
        ...globalConfig,
        ...(msg.payload || {}),
        logRetentionDays: Math.max(1, Math.min(365, Number((msg.payload && msg.payload.logRetentionDays) ?? globalConfig.logRetentionDays) || 7))
      };
      await saveGlobalConfig(next);
      const removed = pruneExpiredLogs(state, next.logRetentionDays);
      appendSystemLog(
        state,
        'INFO',
        `全局策略已保存（日志保留 ${next.logRetentionDays} 天${removed > 0 ? `，已清理 ${removed} 条过期日志` : ''}）。`
      );
      await saveState(state);
      await syncActionUI(sites, state, sniffer, next);
      sendResponse({ ok: true, globalConfig: next, removedLogs: removed });
      return;
    }

    if (msg.type === 'IMPORT_ALL') {
      const mode = msg.mode === 'merge' ? 'merge' : 'overwrite';
      const conflictPolicy = msg.conflictPolicy === 'update' ? 'update' : 'keep';
      const rawSites = Array.isArray(msg.sites) ? msg.sites : [];

      if (mode === 'merge') {
        const nextGlobal = { ...DEFAULT_GLOBAL, ...globalConfig };
        const { sites: nextSites, stats } = mergeImportedSites(sites, rawSites, conflictPolicy);
        await saveGlobalConfig(nextGlobal);
        await saveSites(nextSites);
        await syncDynamicContentScripts(nextSites);
        appendSystemLog(
          state,
          'INFO',
          `已合并导入配置（策略：${conflictPolicy === 'update' ? '更新已有' : '保留本地'}）：新增 ${stats.added} 个、更新 ${stats.updated} 个、跳过 ${stats.skipped} 个，当前共 ${stats.total} 个保活站点（全局策略保持不变）。`
        );
        await saveState(state);
        await syncActionUI(nextSites, state, sniffer, nextGlobal);
        sendResponse({
          ok: true,
          mode,
          conflictPolicy,
          globalConfig: nextGlobal,
          sites: nextSites,
          stats
        });
        return;
      }

      const importedGlobal = { ...DEFAULT_GLOBAL, ...(msg.globalConfig || {}) };
      const importedSites = rawSites.length > 0
        ? rawSites.map((s, i) => normalizeSite(s, i))
        : DEFAULT_SITES.map((s, i) => normalizeSite(s, i));
      await saveGlobalConfig(importedGlobal);
      await saveSites(importedSites);
      await syncDynamicContentScripts(importedSites);
      appendSystemLog(state, 'INFO', `已覆盖导入全部配置（共 ${importedSites.length} 个保活站点）。`);
      await saveState(state);
      await syncActionUI(importedSites, state, sniffer, importedGlobal);
      sendResponse({
        ok: true,
        mode,
        globalConfig: importedGlobal,
        sites: importedSites,
        stats: {
          added: importedSites.length,
          updated: 0,
          skipped: 0,
          total: importedSites.length,
          importedCount: importedSites.length
        }
      });
      return;
    }

    if (msg.type === 'RESET_ALL') {
      const nextGlobal = { ...DEFAULT_GLOBAL };
      const nextSites = DEFAULT_SITES.map((s, i) => normalizeSite(s, i));
      await saveGlobalConfig(nextGlobal);
      await saveSites(nextSites);
      await syncDynamicContentScripts(nextSites);
      appendSystemLog(state, 'INFO', '已恢复默认配置。');
      await saveState(state);
      sendResponse({ ok: true, globalConfig: nextGlobal, sites: nextSites });
      return;
    }

    if (msg.type === 'CLEAR_LOGS') {
      if (msg.siteId === '__system__') {
        state.systemLogs = [];
      } else if (msg.siteId === '__all__') {
        state.logsBySite = {};
        state.systemLogs = [];
      } else if (msg.siteId) {
        state.logsBySite[msg.siteId] = [];
      }
      await saveState(state);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'START_SNIFFER') {
      const durationSec = Math.min(600, Math.max(30, Number(msg.durationSec) || 120));
      if (msg.draftDomain) {
        const draftDomain = normalizeDomain(msg.draftDomain);
        if (!draftDomain) {
          sendResponse({ ok: false, error: '无效的探测域名，请检查网址格式。' });
          return;
        }
        const updatedSniffer = await enqueueSnifferUpdate(async () => {
          const latest = await loadData();
          const cur = latest.sniffer;
          cur.activeUntil = Date.now() + durationSec * 1000;
          cur.targetSiteId = WIZARD_SNIFF_KEY;
          if (msg.clearPrevious !== false || cur.draftDomain !== draftDomain) {
            if (!cur.candidatesBySite) cur.candidatesBySite = {};
            cur.candidatesBySite[WIZARD_SNIFF_KEY] = [];
          }
          cur.draftDomain = draftDomain;
          await saveSniffer(cur);
          return cur;
        });
        await updateBadge('SCAN', '#2563eb');
        sendResponse({ ok: true, sniffer: updatedSniffer });
        return;
      }

      const targetSite = sites.find((s) => s.id === msg.siteId) || sites[0];
      if (!targetSite) {
        sendResponse({ ok: false, error: '请先至少添加一个保活网站后再开始探测。' });
        return;
      }
      const updatedSniffer = await enqueueSnifferUpdate(async () => {
        const latest = await loadData();
        const cur = latest.sniffer;
        cur.activeUntil = Date.now() + durationSec * 1000;
        cur.targetSiteId = targetSite.id;
        cur.draftDomain = '';
        await saveSniffer(cur);
        return cur;
      });
      appendSiteLog(state, targetSite.id, 'INFO', targetSite.domain, `已开启接口自动探测（持续 ${durationSec} 秒），请在该网站页面进行一次只读查看操作。`);
      await saveState(state);
      await updateBadge('SCAN', '#2563eb');
      sendResponse({ ok: true, sniffer: updatedSniffer });
      return;
    }

    if (msg.type === 'STOP_SNIFFER') {
      const updatedSniffer = await enqueueSnifferUpdate(async () => {
        const latest = await loadData();
        const cur = latest.sniffer;
        cur.activeUntil = 0;
        if (msg.clearDraft) {
          cur.draftDomain = '';
          if (cur.candidatesBySite) delete cur.candidatesBySite[WIZARD_SNIFF_KEY];
          if (cur.targetSiteId === WIZARD_SNIFF_KEY) {
            cur.targetSiteId = latest.sites[0] ? latest.sites[0].id : '';
          }
        }
        await saveSniffer(cur);
        return cur;
      });
      await syncActionUI(sites, state, updatedSniffer, globalConfig);
      sendResponse({ ok: true, sniffer: updatedSniffer });
      return;
    }

    if (msg.type === 'CLEAR_SNIFFER') {
      const updatedSniffer = await enqueueSnifferUpdate(async () => {
        const latest = await loadData();
        const cur = latest.sniffer;
        if (msg.siteId && cur.candidatesBySite) {
          cur.candidatesBySite[msg.siteId] = [];
        }
        await saveSniffer(cur);
        return cur;
      });
      sendResponse({ ok: true, sniffer: updatedSniffer });
      return;
    }

    if (msg.type === 'TEST_ENDPOINT') {
      const siteCfg = normalizeSite(msg.siteCfg || {}, 0);
      let targetOrigin = msg.origin || null;

      if (!targetOrigin) {
        const allTabs = await chrome.tabs.query({});
        for (const tab of allTabs) {
          if (!tab.url || !/^https?:\/\//i.test(tab.url)) continue;
          let u;
          try { u = new URL(tab.url); } catch { continue; }
          if (matchSiteDomain(u, siteCfg.domain)) {
            targetOrigin = u.origin;
            break;
          }
        }
      }

      if (!targetOrigin) {
        sendResponse({
          ok: false,
          error: `当前浏览器未打开匹配域名「${siteCfg.domain}」的标签页，请先打开并登录「${siteCfg.name}」后再测试。`
        });
        return;
      }

      try {
        const mergedKw = mergeExpiredKeywords(globalConfig.expiredKeywords, siteCfg.expiredKeywords);
        const result = await executeRequest(
          targetOrigin,
          siteCfg,
          globalConfig.timeoutSec,
          mergedKw
        );
        sendResponse({ ok: true, origin: targetOrigin, result });
      } catch (err) {
        sendResponse({ ok: false, origin: targetOrigin, error: err.message || String(err) });
      }
      return;
    }

    sendResponse({ ok: false });
  })();
  return true;
});
