(() => {
  if (window.__kdKeepAliveInjected) return;
  window.__kdKeepAliveInjected = true;

  const REPORT_THROTTLE_MS = 15_000;
  let lastReported = 0;

  function safeSend(payload) {
    try {
      const p = chrome.runtime.sendMessage(payload);
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // 扩展重载或上下文销毁时静默忽略
    }
  }

  function reportActivity() {
    const now = Date.now();
    if (now - lastReported < REPORT_THROTTLE_MS) return;
    lastReported = now;
    safeSend({
      type: 'USER_ACTIVITY',
      origin: location.origin,
      host: location.host,
      hostname: location.hostname,
      ts: now
    });
  }

  // 被动监听用户真实交互，不干扰任何输入或滚动性能
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'].forEach((evt) => {
    window.addEventListener(evt, reportActivity, { capture: true, passive: true });
  });

  // 页面加载完成后上报初始活动与页面载入事件（用于识别重新登录）
  reportActivity();
  safeSend({
    type: 'PAGE_LOADED',
    origin: location.origin,
    host: location.host,
    hostname: location.hostname,
    pathname: location.pathname,
    href: location.href,
    ts: Date.now()
  });

  // 精确诊断 Edge 是否冻结/休眠了目标标签页
  document.addEventListener('freeze', () => {
    safeSend({
      type: 'LIFECYCLE_EVENT',
      origin: location.origin,
      host: location.host,
      hostname: location.hostname,
      event: 'freeze（标签页已被 Edge 冻结/休眠）',
      hidden: document.hidden,
      ts: Date.now()
    });
  });

  document.addEventListener('resume', () => {
    safeSend({
      type: 'LIFECYCLE_EVENT',
      origin: location.origin,
      host: location.host,
      hostname: location.hostname,
      event: 'resume（标签页已从冻结恢复）',
      hidden: document.hidden,
      ts: Date.now()
    });
  });

  // 精准按指定键名从本地存储/Cookie提取最新 Token（仅匹配已配置请求体/请求头中的同名键）
  function extractTokensByKeys(targetKeys) {
    const found = {};
    if (!Array.isArray(targetKeys) || targetKeys.length === 0) return found;

    const lowerSet = new Set(targetKeys.map((k) => String(k).toLowerCase()));
    const recordIfMatch = (k, v) => {
      if (!k || v === undefined || v === null) return;
      const lk = String(k).toLowerCase();
      if (!lowerSet.has(lk)) return;
      const str = typeof v === 'string' ? v.trim() : String(v);
      if (str && str.length >= 4 && str.length <= 2048) {
        found[lk] = str;
      }
    };

    const scanStorage = (store) => {
      if (!store) return;
      try {
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (!k) continue;
          const raw = store.getItem(k);
          if (!raw) continue;
          recordIfMatch(k, raw);
          // 兼容将用户信息/Token 序列化成 JSON 存入单个 Storage Key 的常见写法
          if (raw.length <= 16384 && raw.trim().startsWith('{')) {
            try {
              const obj = JSON.parse(raw);
              if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                for (const [subK, subV] of Object.entries(obj)) {
                  if (typeof subV === 'string' || typeof subV === 'number') {
                    recordIfMatch(subK, subV);
                  }
                }
              }
            } catch {
              // ignore non-JSON
            }
          }
        }
      } catch {
        // ignore storage access errors
      }
    };

    scanStorage(window.sessionStorage);
    scanStorage(window.localStorage);

    // 扫描可读 Cookie（非 HttpOnly）
    try {
      const pairs = (document.cookie || '').split(';');
      for (const pair of pairs) {
        const idx = pair.indexOf('=');
        if (idx <= 0) continue;
        const ck = pair.slice(0, idx).trim();
        const cv = decodeURIComponent(pair.slice(idx + 1).trim());
        recordIfMatch(ck, cv);
      }
    } catch {
      // ignore
    }

    return found;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'POKE_FRONTEND') {
      try {
        const evt = new MouseEvent('mousemove', {
          bubbles: true,
          cancelable: true,
          clientX: 1,
          clientY: 1
        });
        document.dispatchEvent(evt);
      } catch {
        // ignore
      }
      return;
    }

    if (msg.type === 'EXTRACT_STORAGE_TOKENS') {
      sendResponse({ ok: true, found: extractTokensByKeys(msg.keys || []) });
      return;
    }
  });
})();
