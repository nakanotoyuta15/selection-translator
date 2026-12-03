const ST = SelectionTranslator;
const $ = (id) => document.getElementById(id);
const enabledEl = $('enabled');
const fromEl = $('from');
const toEl = $('to');
const themeEl = $('theme');
const engineListEl = $('engineList');
const engineConfigEl = $('engineConfig');
const microsoftFieldsEl = $('microsoftFields');
const baiduFieldsEl = $('baiduFields');
const engineConfigHintEl = $('engineConfigHint');
const themeButtons = Array.from(themeEl.querySelectorAll('button[data-value]'));
const engineCards = Array.from(engineListEl.querySelectorAll('.engine-card'));
const credentialInputs = {
  microsoftKey: $('microsoftKey'),
  microsoftRegion: $('microsoftRegion'),
  baiduAppid: $('baiduAppid'),
  baiduSecret: $('baiduSecret')
};
let current = { ...ST.DEFAULTS };
let requestBusy = false;
let credentialTimer = null;

function fillSelect(select, options) {
  select.replaceChildren(...options.map(({ value, label }) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }));
}

function render() {
  enabledEl.checked = current.enabled;
  fromEl.value = current.from;
  toEl.value = current.to;
  document.body.dataset.theme = current.theme;

  themeButtons.forEach((button) => {
    const active = button.dataset.value === current.theme;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });

  engineCards.forEach((card) => {
    const active = card.dataset.engine === current.engine;
    card.setAttribute('aria-checked', String(active));
    card.classList.toggle('active', active);
  });

  const needsConfig = current.engine === 'microsoft' || current.engine === 'baidu';
  engineConfigEl.hidden = !needsConfig;
  microsoftFieldsEl.hidden = current.engine !== 'microsoft';
  baiduFieldsEl.hidden = current.engine !== 'baidu';

  if (current.engine === 'microsoft') {
    engineConfigHintEl.textContent = '在 Azure 门户创建「Translator」资源后复制密钥；区域填资源所在区域，如 eastasia、global。';
  } else if (current.engine === 'baidu') {
    engineConfigHintEl.textContent = '在百度翻译开放平台申请「通用翻译 API」后，复制 APPID 和密钥。';
  } else {
    engineConfigHintEl.textContent = '';
  }

  credentialInputs.microsoftKey.value = current.microsoftKey;
  credentialInputs.microsoftRegion.value = current.microsoftRegion;
  credentialInputs.baiduAppid.value = current.baiduAppid;
  credentialInputs.baiduSecret.value = current.baiduSecret;
}

async function init() {
  const languages = ST.LANGUAGES.map((language) => ({ value: language.code, label: language.label }));
  fillSelect(fromEl, [{ value: 'auto', label: '自动检测' }, ...languages]);
  fillSelect(toEl, languages);
  try {
    current = ST.normalizeSettings(await chrome.storage.sync.get(ST.DEFAULTS));
    render();
  } catch {
    showStatus('无法读取设置。请刷新扩展后重试。', 'error');
  }
}

async function save(patch) {
  current = ST.normalizeSettings({ ...current, ...patch });
  render();
  try {
    await chrome.storage.sync.set(patch);
  } catch {
    showStatus('设置未能保存，请检查浏览器的扩展存储。', 'error');
  }
}

function adjustLanguages(from, to, changedSide) {
  if (from === to && from !== 'auto') {
    if (changedSide === 'from') to = from === 'zh-CN' ? 'en' : 'zh-CN';
    else from = to === 'zh-CN' ? 'en' : 'zh-CN';
  }
  return { from, to };
}

function showStatus(message, kind = '') {
  const status = $('connectionStatus');
  status.textContent = message;
  status.dataset.kind = kind;
}

async function testConnection() {
  if (requestBusy) return;
  requestBusy = true;
  const button = $('testEngine');
  button.disabled = true;
  button.textContent = '正在测试…';
  showStatus('正在测试当前引擎…');
  try {
    const result = await chrome.runtime.sendMessage({ type: 'TEST_TRANSLATION' });
    if (result?.ok) showStatus(`连接成功：${result.text}`, 'success');
    else showStatus(result?.error || '连接失败，请检查网络后重试。', 'error');
  } catch {
    showStatus('无法连接扩展后台，请刷新扩展后重试。', 'error');
  } finally {
    requestBusy = false;
    button.disabled = false;
    button.textContent = '测试连接';
  }
}

/* 密钥输入后防抖保存，避免每敲一个字就写一次存储 */
function bindCredential(input, key) {
  input.addEventListener('input', () => {
    current[key] = input.value;
    clearTimeout(credentialTimer);
    credentialTimer = setTimeout(async () => {
      try {
        await chrome.storage.sync.set({ [key]: input.value });
      } catch {
        showStatus('密钥未能保存，请检查浏览器的扩展存储。', 'error');
      }
    }, 400);
  });
}

enabledEl.addEventListener('change', () => save({ enabled: enabledEl.checked }));
fromEl.addEventListener('change', () => save(adjustLanguages(fromEl.value, toEl.value, 'from')));
toEl.addEventListener('change', () => save(adjustLanguages(fromEl.value, toEl.value, 'to')));
$('swap').addEventListener('click', () => {
  const from = toEl.value;
  const to = fromEl.value === 'auto' ? 'zh-CN' : fromEl.value;
  save(adjustLanguages(from, to, 'swap'));
});
themeEl.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-value]');
  if (button) save({ theme: button.dataset.value });
});
engineListEl.addEventListener('click', (event) => {
  const card = event.target.closest('.engine-card');
  if (card) save({ engine: card.dataset.engine });
});
Object.entries(credentialInputs).forEach(([key, input]) => bindCredential(input, key));
$('testEngine').addEventListener('click', testConnection);
init();
