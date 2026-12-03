/**
 * 划词翻译 - 页面脚本
 * 职责：
 *   1. 监听用户在页面上的文字选择
 *   2. 在选区上方画出毛玻璃译文框（Shadow DOM，避免被页面样式干扰）
 *   3. 译文框左侧有一个「关」按钮，可一键停用
 */
(function () {
  'use strict';

  // 防止重复注入
  if (window.__SELECTION_TRANSLATOR__) return;
  window.__SELECTION_TRANSLATOR__ = true;

  const DEFAULTS = {
    enabled: true,
    from: 'auto',
    to: 'zh-CN',
    engine: 'google',
    theme: 'auto'
  };

  const MAX_TEXT_LENGTH = 1500;

  const LANG_NAMES = {
    auto: '自动',
    zh: '中文',
    'zh-CN': '中文',
    'zh-TW': '繁体中文',
    en: '英语',
    ja: '日语',
    ko: '韩语',
    fr: '法语',
    de: '德语',
    es: '西班牙语',
    ru: '俄语',
    it: '意大利语',
    pt: '葡萄牙语',
    ar: '阿拉伯语'
  };

  const ENGINE_NAMES = {
    google: 'Google',
    mymemory: 'MyMemory',
    microsoft: '微软',
    baidu: '百度'
  };

  let settings = Object.assign({}, DEFAULTS);
  let host = null;          // 浮层最外层节点（挂在 documentElement 上）
  let shadow = null;        // Shadow Root
  let refs = null;          // 浮层内部元素引用
  let currentRect = null;   // 当前选区位置
  let requestId = 0;        // 请求序号，用于丢弃过期结果
  let visible = false;

  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  /* ================= 设置读取与同步 ================= */

  try {
    chrome.storage.sync.get(DEFAULTS, (values) => {
      settings = Object.assign({}, DEFAULTS, values || {});
    });
  } catch (e) {
    // 扩展上下文失效（例如刚重载扩展）时忽略
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      let themeChanged = false;
      let enabledChanged = false;

      for (const key of Object.keys(changes)) {
        settings[key] = changes[key].newValue;
        if (key === 'theme') themeChanged = true;
        if (key === 'enabled') enabledChanged = true;
      }

      if (themeChanged) applyTheme();
      if (enabledChanged && settings.enabled === false) hide();
    });
  } catch (e) {
    // 忽略
  }

  /* ================= 事件监听 ================= */

  document.addEventListener('mouseup', onMouseUp, true);
  document.addEventListener('mousedown', onDocumentMouseDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', hide, true);
  darkQuery.addEventListener('change', applyTheme);

  function onMouseUp(event) {
    if (!settings.enabled) return;
    if (isInsideHost(event)) return;
    // 等浏览器把选区状态更新完再读取
    setTimeout(captureSelection, 20);
  }

  function onDocumentMouseDown(event) {
    if (!visible) return;
    if (isInsideHost(event)) return;
    // 点击浮层以外区域时收起
    hide();
  }

  function onKeyDown(event) {
    if (!visible) return;
    if (event.key === 'Escape') hide();
  }

  function onScroll(event) {
    if (!visible) return;
    // 浮层内部的滚动（比如译文太长）不收起
    if (event.target === host || isInsideHost(event)) return;
    hide();
  }

  function isInsideHost(event) {
    if (!host) return false;
    try {
      return event.composedPath ? event.composedPath().includes(host) : false;
    } catch (e) {
      return false;
    }
  }

  /* ================= 读取选区 ================= */

  function getSelectionInfo() {
    const active = document.activeElement;

    // 先处理输入框 / 多行文本框里的选择
    if (active && (active.tagName === 'TEXTAREA' ||
      (active.tagName === 'INPUT' && /^(text|search|url|email|tel)$/i.test(active.type)))) {
      const start = active.selectionStart;
      const end = active.selectionEnd;
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        return {
          text: active.value.slice(start, end),
          rect: active.getBoundingClientRect()
        };
      }
    }

    // 普通页面文字
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

    const text = selection.toString();
    if (!text || !text.trim()) return null;

    const range = selection.getRangeAt(0);
    let rect = range.getBoundingClientRect();

    // 某些行内元素（如 <br>、换行）自身没有尺寸，退回第一个矩形
    if ((!rect || (!rect.width && !rect.height)) && range.getClientRects().length > 0) {
      rect = range.getClientRects()[0];
    }

    return { text, rect };
  }

  function captureSelection() {
    if (!settings.enabled) return;

    const info = getSelectionInfo();
    if (!info) return;

    const text = info.text.trim();
    if (!text) return;

    const rect = info.rect;
    if (!rect || (!rect.width && !rect.height)) return;

    // 无论成功与否，都先让之前的在途请求失效
    const id = ++requestId;
    showLoading(rect);

    if (text.length > MAX_TEXT_LENGTH) {
      renderError(`选中内容太长（${text.length} 字符，上限 ${MAX_TEXT_LENGTH}），请少选一些`);
      return;
    }

    requestTranslation({
      type: 'TRANSLATE',
      text,
      from: settings.from,
      to: settings.to,
      engine: settings.engine
    }).then((res) => {
      if (id !== requestId) return; // 已经发起了新请求，丢弃旧结果
      if (!res || !res.ok) {
        renderError((res && res.error) || '翻译失败，请稍后再试');
        return;
      }
      renderResult(res);
    });
  }

  function requestTranslation(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: '扩展已重新加载，请刷新页面后再试' });
            return;
          }
          resolve(res || { ok: false, error: '没有收到翻译结果' });
        });
      } catch (e) {
        resolve({ ok: false, error: '扩展上下文失效，请刷新页面后再试' });
      }
    });
  }

  /* ================= 浮层构建 ================= */

  function ensureHost() {
    if (host && document.documentElement.contains(host)) return;

    host = document.createElement('div');
    host.id = '__selection_translator_host__';
    host.setAttribute('data-theme', isDark() ? 'dark' : 'light');
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'left: 0px',
      'top: 0px',
      'z-index: 2147483647',
      'margin: 0',
      'padding: 0',
      'border: 0',
      'display: block',
      'visibility: hidden',
      'pointer-events: auto',
      'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
    ].join('; ');

    shadow = host.attachShadow({ mode: 'open' });

    // 用 constructed stylesheet，避免被网页的 CSP（style-src）拦截
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT);
    shadow.adoptedStyleSheets = [sheet];

    // 用 DOM API 创建节点，避免 innerHTML 被 Trusted Types 策略拦截
    const wrap = document.createElement('div');
    wrap.className = 'wrap';

    const closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.type = 'button';
    closeBtn.title = '关闭划词翻译（可在插件面板重新开启）';
    closeBtn.textContent = '关';

    const card = document.createElement('div');
    card.className = 'card';

    const textEl = document.createElement('div');
    textEl.className = 'text';

    const metaEl = document.createElement('div');
    metaEl.className = 'meta';

    card.appendChild(textEl);
    card.appendChild(metaEl);
    wrap.appendChild(closeBtn);
    wrap.appendChild(card);
    shadow.appendChild(wrap);

    refs = { wrap, closeBtn, card, textEl, metaEl };

    closeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      settings.enabled = false;
      try {
        chrome.storage.sync.set({ enabled: false });
      } catch (e) { /* 忽略 */ }
      hide();
    });

    // 页面上的事件到浮层为止，不再冒泡给网页脚本
    const blockEvents = (event) => {
      event.stopPropagation();
      if (event.type === 'mousedown') event.preventDefault(); // 保住选区，不走失
    };
    ['mousedown', 'mouseup', 'click', 'dblclick', 'pointerdown', 'pointerup', 'contextmenu']
      .forEach((type) => host.addEventListener(type, blockEvents, false));

    (document.documentElement || document.body).appendChild(host);
  }

  /* ================= 渲染状态 ================= */

  function showLoading(rect) {
    ensureHost();
    currentRect = rect;
    applyTheme();

    refs.card.classList.remove('error');
    refs.metaEl.textContent = '';
    refs.metaEl.style.display = 'none';
    refs.textEl.classList.add('loading');
    refs.textEl.textContent = '翻译中';

    position();
    show();
  }

  function renderResult(res) {
    ensureHost();
    refs.card.classList.remove('error');
    refs.textEl.classList.remove('loading');
    refs.textEl.textContent = res.text || '（空）';

    const parts = [];
    const detected = res.detected ? (LANG_NAMES[res.detected] || res.detected) : '';
    const fromName = res.from === 'auto'
      ? (detected ? detected : '自动')
      : (LANG_NAMES[res.from] || res.from);
    const toName = LANG_NAMES[res.to] || res.to;
    parts.push(`${fromName} → ${toName}`);
    if (res.engine && ENGINE_NAMES[res.engine]) parts.push(ENGINE_NAMES[res.engine]);

    refs.metaEl.textContent = parts.join(' · ');
    refs.metaEl.style.display = 'block';

    position();
    show();
  }

  function renderError(message) {
    ensureHost();
    refs.card.classList.add('error');
    refs.textEl.classList.remove('loading');
    refs.textEl.textContent = message;
    refs.metaEl.textContent = '';
    refs.metaEl.style.display = 'none';
    position();
    show();
  }

  /* ================= 定位与显隐 ================= */

  function position() {
    if (!host || !currentRect) return;

    // 先隐藏再测量，避免闪烁
    host.style.visibility = 'hidden';

    const width = host.offsetWidth || 0;
    const height = host.offsetHeight || 0;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight;
    const gap = 10;
    const margin = 8;

    let left = currentRect.left + currentRect.width / 2 - width / 2;
    left = Math.max(margin, Math.min(left, viewportWidth - width - margin));

    let top = currentRect.top - height - gap;
    if (top < margin) {
      // 上方放不下，改放到选区下方
      top = currentRect.bottom + gap;
    }
    if (top + height > viewportHeight - margin) {
      top = Math.max(margin, viewportHeight - height - margin);
    }

    host.style.left = Math.round(left) + 'px';
    host.style.top = Math.round(top) + 'px';
    host.style.visibility = visible ? 'visible' : 'hidden';
  }

  function show() {
    ensureHost();
    if (!visible) {
      host.style.opacity = '0';
      host.style.transform = 'translateY(6px)';
      // 强制一次重排，让过渡动画生效
      void host.offsetHeight;
      host.style.transition = 'opacity .16s ease, transform .16s ease';
    }
    visible = true;
    host.style.visibility = 'visible';
    host.style.opacity = '1';
    host.style.transform = 'translateY(0)';
  }

  function hide() {
    requestId++; // 让在途请求的结果失效
    visible = false;
    if (!host) return;
    host.style.visibility = 'hidden';
  }

  /* ================= 主题 ================= */

  function isDark() {
    // 网页上的译文框只跟随系统深浅色，不受设置面板的「外观」选项影响
    return darkQuery.matches;
  }

  function applyTheme() {
    if (!host) return;
    host.setAttribute('data-theme', isDark() ? 'dark' : 'light');
  }

  /* ================= 样式（Shadow DOM 内） ================= */

  const CSS_TEXT = `
    :host {
      --st-bg: rgba(255, 255, 255, 0.60);
      --st-border: rgba(255, 255, 255, 0.72);
      --st-text: #16181d;
      --st-muted: #6b7280;
      --st-shadow: 0 14px 40px rgba(15, 23, 42, 0.20), 0 2px 8px rgba(15, 23, 42, 0.08);
      --st-btn-bg: rgba(255, 255, 255, 0.55);
      --st-btn-border: rgba(255, 255, 255, 0.85);
      --st-btn-text: #6b7280;
      --st-error: #c0392b;
      --st-hl: rgba(120, 140, 255, 0.18);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
        "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 1.7;
      color: var(--st-text);
    }

    :host([data-theme="dark"]) {
      --st-bg: rgba(28, 30, 34, 0.62);
      --st-border: rgba(255, 255, 255, 0.14);
      --st-text: #f2f3f5;
      --st-muted: #a0a6ad;
      --st-shadow: 0 14px 44px rgba(0, 0, 0, 0.55), 0 2px 10px rgba(0, 0, 0, 0.35);
      --st-btn-bg: rgba(52, 54, 60, 0.62);
      --st-btn-border: rgba(255, 255, 255, 0.16);
      --st-btn-text: #a0a6ad;
      --st-error: #ff7b7b;
      --st-hl: rgba(120, 150, 255, 0.22);
    }

    * { box-sizing: border-box; }

    .wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      max-width: min(480px, calc(100vw - 32px));
      pointer-events: auto;
    }

    /* 左侧小小的「关」按钮 */
    .close {
      all: unset;
      flex: 0 0 auto;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      line-height: 1;
      color: var(--st-btn-text);
      background: var(--st-btn-bg);
      border: 1px solid var(--st-btn-border);
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.10);
      -webkit-backdrop-filter: blur(14px) saturate(160%);
      backdrop-filter: blur(14px) saturate(160%);
      cursor: pointer;
      transition: color .15s ease, transform .15s ease, background .15s ease;
      font-family: inherit;
      user-select: none;
    }
    .close:hover {
      color: var(--st-text);
      background: var(--st-hl);
      transform: scale(1.08);
    }
    .close:active { transform: scale(0.96); }

    /* 毛玻璃主体 */
    .card {
      flex: 1 1 auto;
      min-width: 0;
      max-width: min(440px, calc(100vw - 76px));
      background: var(--st-bg);
      border: 1px solid var(--st-border);
      border-radius: 16px;
      box-shadow: var(--st-shadow);
      -webkit-backdrop-filter: blur(22px) saturate(180%);
      backdrop-filter: blur(22px) saturate(180%);
      overflow: hidden;
    }

    .text {
      padding: 12px 16px;
      font-size: 15px;
      line-height: 1.7;
      max-height: 320px;
      overflow-y: auto;
      overscroll-behavior: contain;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--st-text);
    }

    .text.loading {
      color: var(--st-muted);
      font-size: 13px;
    }
    .text.loading::after {
      content: '';
      display: inline-block;
      width: 10px;
      height: 10px;
      margin-left: 8px;
      border: 2px solid currentColor;
      border-top-color: transparent;
      border-radius: 50%;
      vertical-align: -1px;
      animation: st-spin .7s linear infinite;
    }
    @keyframes st-spin { to { transform: rotate(360deg); } }

    .meta {
      display: none;
      padding: 0 16px 10px;
      font-size: 11px;
      line-height: 1.4;
      color: var(--st-muted);
      letter-spacing: .2px;
    }

    .card.error .text {
      color: var(--st-error);
      font-size: 13px;
    }

    .text::-webkit-scrollbar { width: 6px; }
    .text::-webkit-scrollbar-thumb {
      background: rgba(128, 128, 128, 0.35);
      border-radius: 3px;
    }
    .text::-webkit-scrollbar-track { background: transparent; }
  `;
})();
