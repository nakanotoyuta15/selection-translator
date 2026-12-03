/* Shared by the service worker and the settings panel. */
(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({
    enabled: true,
    from: 'auto',
    to: 'zh-CN',
    engine: 'google',
    theme: 'auto',
    microsoftKey: '',
    microsoftRegion: '',
    baiduAppid: '',
    baiduSecret: ''
  });

  const LANGUAGES = Object.freeze([
    { code: 'zh-CN', label: '简体中文' },
    { code: 'zh-TW', label: '繁体中文' },
    { code: 'ja', label: '日语' },
    { code: 'ko', label: '韩语' },
    { code: 'en', label: '英语' },
    { code: 'es', label: '西班牙语' },
    { code: 'ar', label: '阿拉伯语' },
    { code: 'ru', label: '俄语' },
    { code: 'uk', label: '乌克兰语' },
    { code: 'fr', label: '法语' },
    { code: 'de', label: '德语' }
  ]);

  const ENGINES = Object.freeze([
    { id: 'google', label: 'Google 翻译', note: '免费，无需填写密钥' },
    { id: 'mymemory', label: 'MyMemory', note: '免费，无需填写密钥，每日有额度' },
    { id: 'microsoft', label: '微软翻译', note: '需要 Azure 订阅密钥' },
    { id: 'baidu', label: '百度翻译', note: '需要 APPID 和密钥' }
  ]);

  const ENGINE_IDS = ENGINES.map((engine) => engine.id);

  /*
   * Our UI uses a small set of canonical codes. Each provider may name the
   * same language differently (notably Chinese). null means "unsupported".
   */
  const ENGINE_LANGS = Object.freeze({
    google: Object.freeze({
      'zh-CN': 'zh-CN',
      'zh-TW': 'zh-TW'
    }),
    microsoft: Object.freeze({
      'zh-CN': 'zh-Hans',
      'zh-TW': 'zh-Hant'
    }),
    baidu: Object.freeze({
      'zh-CN': 'zh',
      'zh-TW': 'cht',
      ja: 'jp',
      ko: 'kor',
      en: 'en',
      es: 'spa',
      ar: 'ara',
      ru: 'ru',
      // 百度通用翻译 API 不支持乌克兰语
      fr: 'fra',
      de: 'de'
    })
  });

  const MAX_TEXT_LENGTH = 1500;

  function clip(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : '';
  }

  function normalizeSettings(values = {}) {
    const result = { ...DEFAULTS };
    if (typeof values.enabled === 'boolean') result.enabled = values.enabled;
    if (values.from === 'auto' || LANGUAGES.some((language) => language.code === values.from)) result.from = values.from;
    if (LANGUAGES.some((language) => language.code === values.to)) result.to = values.to;
    if (ENGINE_IDS.includes(values.engine)) result.engine = values.engine;
    if (['auto', 'light', 'dark'].includes(values.theme)) result.theme = values.theme;
    result.microsoftKey = clip(values.microsoftKey, 300);
    result.microsoftRegion = clip(values.microsoftRegion, 64);
    result.baiduAppid = clip(values.baiduAppid, 64);
    result.baiduSecret = clip(values.baiduSecret, 128);
    return result;
  }

  function languageName(code) {
    if (code === 'auto') return '自动检测';
    return LANGUAGES.find((language) => language.code === code)?.label || code || '自动检测';
  }

  function standardLanguage(code) {
    if (code === 'zh' || code === 'zh-Hans') return 'zh-CN';
    if (code === 'zh-Hant') return 'zh-TW';
    return code;
  }

  /** Translate a canonical language code into the provider's own code. */
  function engineLang(engine, code) {
    if (code === 'auto') return 'auto';
    const map = ENGINE_LANGS[engine];
    if (!map) return code;
    if (Object.prototype.hasOwnProperty.call(map, code)) return map[code];
    return engine === 'baidu' ? null : code;
  }

  /* Split only at Unicode code point boundaries and retain all whitespace. */
  function splitText(text, maxBytes = 4500) {
    const encoder = new TextEncoder();
    const segments = [];
    let buffer = '';
    let bytes = 0;
    for (const char of text) {
      const size = encoder.encode(char).length;
      if (bytes + size > maxBytes && buffer) {
        segments.push(buffer);
        buffer = '';
        bytes = 0;
      }
      buffer += char;
      bytes += size;
    }
    if (buffer) segments.push(buffer);
    return segments;
  }

  root.SelectionTranslator = Object.freeze({
    DEFAULTS,
    LANGUAGES,
    ENGINES,
    ENGINE_LANGS,
    MAX_TEXT_LENGTH,
    normalizeSettings,
    languageName,
    standardLanguage,
    engineLang,
    splitText
  });
})(globalThis);
