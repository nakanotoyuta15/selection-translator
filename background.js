/* Translation requests run in the extension service worker. */
'use strict';
importScripts('shared.js', 'md5.js');

const ST = SelectionTranslator;
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

/* 每个引擎单次请求的最大字节数，避免 URL / 请求体超限。 */
const SEGMENT_BYTES = { google: 1200, mymemory: 450, microsoft: 4500, baidu: 4500 };

const BAIDU_LANG_TO_STANDARD = Object.freeze({
  zh: 'zh-CN',
  cht: 'zh-TW',
  en: 'en',
  jp: 'ja',
  kor: 'ko',
  fra: 'fr',
  spa: 'es',
  ara: 'ar',
  ru: 'ru',
  de: 'de'
});

const BAIDU_ERRORS = Object.freeze({
  '52001': '百度翻译请求超时，请重试',
  '52002': '百度翻译系统错误，请稍后重试',
  '52003': '百度翻译 APPID 或密钥无效，请检查设置',
  '54000': '百度翻译请求参数错误',
  '54001': '百度翻译签名错误，请检查密钥是否正确',
  '54003': '百度翻译访问频率受限，请稍后再试',
  '54004': '百度翻译账户余额不足',
  '54005': '百度翻译长文本请求过于频繁，请稍后再试',
  '58000': '百度翻译：客户端 IP 非法',
  '58001': '百度翻译不支持该语言方向',
  '58002': '百度翻译服务已关闭'
});

chrome.runtime.onInstalled.addListener((details) => {
  initializeSettings(details).catch(() => console.warn('[划词翻译] 无法初始化设置'));
});

async function initializeSettings(details) {
  const saved = await chrome.storage.sync.get(null);
  const normalized = ST.normalizeSettings(saved);
  // 1.2.1 / 1.3.0 曾内置测试密钥，升级时清空，避免继续留在扩展存储里
  if (details?.reason === 'update' && ['1.2.1', '1.3.0'].includes(details.previousVersion)) {
    normalized.microsoftKey = '';
    normalized.microsoftRegion = '';
    normalized.baiduAppid = '';
    normalized.baiduSecret = '';
  }
  await chrome.storage.sync.set(normalized);
}

chrome.storage.onChanged.addListener(() => cache.clear());

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message) return false;
  if (!['TRANSLATE', 'TEST_TRANSLATION'].includes(message.type)) return false;
  const isTest = message.type === 'TEST_TRANSLATION';
  if (isTest && sender.url !== chrome.runtime.getURL('popup.html')) return false;

  handleTranslate(isTest ? 'Hello' : message.text, isTest)
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: friendlyError(error) }));
  return true;
});

async function handleTranslate(text, isTest = false) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '没有可翻译的文本' };
  const clean = text.trim();
  if (Array.from(clean).length > ST.MAX_TEXT_LENGTH) {
    return { ok: false, error: `一次最多翻译 ${ST.MAX_TEXT_LENGTH} 个字符，请少选一些` };
  }

  const saved = await chrome.storage.sync.get(ST.DEFAULTS);
  const settings = ST.normalizeSettings(saved);
  if (!settings.enabled && !isTest) return { ok: false, error: '划词翻译已关闭，可在插件面板重新开启' };

  const engine = settings.engine;
  const configError = engineConfigError(engine, settings);
  if (configError) return { ok: false, error: configError };

  const from = isTest ? 'en' : settings.from;
  const to = isTest ? 'zh-CN' : settings.to;
  if (from === to) return { ok: true, text: clean, engine, detected: from, from, to };

  const cacheKey = JSON.stringify([engine, from, to, clean]);
  const cached = cache.get(cacheKey);
  if (!isTest && cached && Date.now() - cached.time < CACHE_TTL) return cached.result;

  try {
    const translated = await translateWith(engine, clean, from, to, settings);
    const result = { ok: true, ...translated, engine, from, to };
    if (!isTest) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(cacheKey, { time: Date.now(), result });
    }
    return result;
  } catch (error) {
    // 密钥错误、语言不支持等问题不回退，否则用户会误以为引擎在正常工作
    if (engine === 'google' || error.noFallback) throw error;
    // 网络 / 额度类问题：退回 Google，至少还能看到译文
    try {
      const fallback = await translateGoogle(clean, from, to);
      return { ok: true, ...fallback, engine: 'google', from, to };
    } catch {
      throw error;
    }
  }
}

function noFallback(message) {
  const error = new Error(message);
  error.noFallback = true;
  return error;
}

function engineConfigError(engine, settings) {
  if (engine === 'microsoft' && !settings.microsoftKey.trim()) {
    return '请先在设置面板填写微软翻译的订阅密钥';
  }
  if (engine === 'baidu' && (!settings.baiduAppid.trim() || !settings.baiduSecret.trim())) {
    return '请先在设置面板填写百度翻译的 APPID 和密钥';
  }
  return null;
}

function translateWith(engine, text, from, to, settings) {
  if (engine === 'microsoft') return translateMicrosoft(text, from, to, settings);
  if (engine === 'baidu') return translateBaidu(text, from, to, settings);
  if (engine === 'mymemory') return translateMyMemory(text, from, to);
  return translateGoogle(text, from, to);
}

async function fetchJSON(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    ...options
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error('翻译服务返回了无法识别的内容');
  }
}

function segmentsFor(engine, text) {
  return ST.splitText(text, SEGMENT_BYTES[engine] || 4500);
}

/* ---------- Google ---------- */

async function translateGoogle(text, from, to) {
  const parts = [];
  let detected = null;
  for (const segment of segmentsFor('google', text)) {
    const query = new URLSearchParams({
      client: 'gtx',
      sl: from === 'auto' ? 'auto' : from,
      tl: to,
      dt: 't',
      q: segment
    });
    let data;
    try {
      data = await fetchJSON(`https://translate.googleapis.com/translate_a/single?${query}`);
    } catch (error) {
      if (/429/.test(String(error.message))) throw new Error('Google 翻译请求太频繁，请稍等片刻再试');
      throw new Error('Google 翻译暂时不可用，请稍后再试');
    }
    if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Google 翻译暂未返回有效译文');
    const translated = data[0]
      .map((piece) => Array.isArray(piece) && typeof piece[0] === 'string' ? piece[0] : '')
      .join('');
    if (!translated.trim()) throw new Error('Google 翻译暂未返回有效译文');
    parts.push(translated);
    if (typeof data[2] === 'string') detected ||= ST.standardLanguage(data[2]);
  }
  return { text: parts.join(''), detected };
}

/* ---------- MyMemory（免密钥，国内可直连，每日额度有限） ---------- */

async function translateMyMemory(text, from, to) {
  const parts = [];
  let detected = null;

  for (const segment of segmentsFor('mymemory', text)) {
    const pair = `${from === 'auto' ? 'autodetect' : from}|${to}`;
    const url = 'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(segment) + '&langpair=' + encodeURIComponent(pair);

    let response;
    try {
      response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('无法连接 MyMemory 服务，请检查网络');
    }
    if (!response.ok) throw new Error(`MyMemory 暂时不可用（HTTP ${response.status}）`);

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('MyMemory 返回了无法识别的内容');
    }

    if (String(data.responseStatus) === '429') {
      throw noFallback('MyMemory 今日免费额度已用完，请切换其他引擎或明天再试');
    }
    if (String(data.responseStatus) !== '200') {
      throw new Error(data.responseDetails || `MyMemory 返回 ${data.responseStatus}`);
    }

    const translated = data.responseData && data.responseData.translatedText;
    if (!translated) throw new Error('MyMemory 暂未返回有效译文');
    if (!detected && data.responseData.detectedLanguage) {
      detected = ST.standardLanguage(data.responseData.detectedLanguage);
    }
    parts.push(decodeEntities(translated));
  }

  return { text: parts.join(''), detected };
}

/** MyMemory 偶尔返回 &quot; 这类 HTML 实体，还原成普通字符 */
function decodeEntities(str) {
  return String(str).replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/g, (match, entity) => {
    if (entity[0] === '#') {
      const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return map[entity] || match;
  });
}

/* ---------- 微软翻译（Azure Translator） ---------- */

async function translateMicrosoft(text, from, to, settings) {
  const msFrom = ST.engineLang('microsoft', from);
  const msTo = ST.engineLang('microsoft', to);
  if (!msTo) throw new Error('微软翻译不支持所选语言');

  const key = settings.microsoftKey.trim();
  const region = settings.microsoftRegion.trim();
  const parts = [];
  let detected = null;

  for (const segment of segmentsFor('microsoft', text)) {
    const params = new URLSearchParams({ 'api-version': '3.0', to: msTo });
    if (msFrom && msFrom !== 'auto') params.set('from', msFrom);

    const headers = {
      'Content-Type': 'application/json',
      'Ocp-Apim-Subscription-Key': key
    };
    if (region) headers['Ocp-Apim-Subscription-Region'] = region;

    let response;
    try {
      response = await fetch(`https://api.cognitive.microsofttranslator.com/translate?${params}`, {
        method: 'POST',
        headers,
        body: JSON.stringify([{ Text: segment }]),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('无法连接微软翻译服务，请检查网络');
    }

    if (response.status === 401 || response.status === 403) {
      throw noFallback('微软翻译密钥或区域无效，请检查设置');
    }
    if (response.status === 429) {
      throw new Error('微软翻译请求太频繁或免费额度已用完，请稍后再试');
    }
    if (!response.ok) throw new Error(`微软翻译暂时不可用（HTTP ${response.status}）`);

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('微软翻译返回了无法识别的内容');
    }

    const item = Array.isArray(data) ? data[0] : null;
    const translated = item?.translations?.[0]?.text;
    if (!translated) throw new Error('微软翻译暂未返回有效译文');
    if (!detected && item?.detectedLanguage?.language) {
      detected = ST.standardLanguage(item.detectedLanguage.language);
    }
    parts.push(translated);
  }

  return { text: parts.join(''), detected };
}

/* ---------- 百度翻译 ---------- */

async function translateBaidu(text, from, to, settings) {
  const bdFrom = ST.engineLang('baidu', from);
  const bdTo = ST.engineLang('baidu', to);
  if (!bdFrom || !bdTo) {
    throw new Error('百度翻译暂不支持该语言，请换用其他语言或引擎');
  }

  const appid = settings.baiduAppid.trim();
  const secret = settings.baiduSecret.trim();
  const parts = [];
  let detected = null;

  for (const segment of segmentsFor('baidu', text)) {
    const salt = String(Math.floor(Math.random() * 1e9));
    const sign = TranslatorMD5(appid + segment + salt + secret);
    const body = new URLSearchParams({ q: segment, from: bdFrom, to: bdTo, appid, salt, sign });

    let response;
    try {
      response = await fetch('https://fanyi-api.baidu.com/api/trans/vip/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('无法连接百度翻译服务，请检查网络');
    }

    if (!response.ok) throw new Error(`百度翻译暂时不可用（HTTP ${response.status}）`);

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('百度翻译返回了无法识别的内容');
    }

    if (data.error_code) {
      const code = String(data.error_code);
      const message = BAIDU_ERRORS[code] || `百度翻译错误：${data.error_msg || code}`;
      // APPID / 密钥错误不静默回退，让用户看到真正原因
      if (code === '52003' || code === '54001') throw noFallback(message);
      throw new Error(message);
    }

    const results = Array.isArray(data.trans_result) ? data.trans_result : [];
    if (results.length === 0) throw new Error('百度翻译暂未返回有效译文');
    if (!detected && BAIDU_LANG_TO_STANDARD[data.from]) {
      detected = BAIDU_LANG_TO_STANDARD[data.from];
    }
    parts.push(results.map((item) => item.dst).join('\n'));
  }

  return { text: parts.join(''), detected };
}

/* ---------- 错误提示 ---------- */

function friendlyError(error) {
  const message = String(error?.message || '翻译失败，请稍后再试');
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return '翻译请求超时，请检查网络后重试';
  }
  if (/Failed to fetch|fetch failed|NetworkError|Load failed/i.test(message)) {
    return '无法连接翻译服务，请检查网络后重试';
  }
  return message;
}
