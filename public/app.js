import { languages, isLanguage, chooseLanguage, translate, localFormats } from './i18n.js?v=14';
import { rankClips } from './ranking.js?v=14';
const $ = id => document.getElementById(id);
const on = (id, handler) => $(id).addEventListener('click', handler);
const store = {
  get(key, fallback = '') {
    try { return localStorage.getItem('loopdrop.' + key) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('loopdrop.' + key, value); } catch { /* private browsing */ }
  }
};


const browserTags = () => [...(navigator.languages || []), navigator.language].filter(Boolean);
const staticMode = document.documentElement.hasAttribute('data-static');
let preference = store.get('language', 'auto');
if (!isLanguage(preference)) preference = 'auto';
let code, fmt;
let visitCount;
let activity;
const t = (key, args) => translate(code, key, args);
const mb = bytes => fmt.size(bytes);
const dimensions = file => '\u2066' + fmt.n(file.width) + ' × ' + fmt.n(file.height) + '\u2069';
const status = { problem: '', tip: '', process: 'reading', percent: null, file: null, confirm: false };

function label(element, text, title = false) {
  element.setAttribute('aria-label', text);
  if (title) element.title = text;
}

function setLanguage(pref) {
  preference = pref;
  const match = chooseLanguage(pref, browserTags());
  code = match.code;
  fmt = localFormats(match.tag);
  const root = document.documentElement;
  root.lang = code;
  root.dir = code === 'ar' ? 'rtl' : 'ltr';
  const title = t('title', { x:'X' });
  const heading = $('title');
  const logo = heading.querySelector('svg');
  const [prefix, suffix] = t('title', { x:'{x}' }).split('{x}');
  heading.replaceChildren(prefix, logo, suffix);
  heading.dataset.length = title.length > 18 ? 'long' : title.length > 10 ? 'medium' : 'short';
  label(heading, title);
  document.title = 'LoopDrop · ' + title;
  document.querySelector('meta[name=description]').content = t('subtitle');
  document.querySelector('.subtitle').textContent = t('subtitle');
  label(document.querySelector('.brand'), 'LoopDrop');
  label(document.querySelector('nav'), 'LoopDrop');
  label($('github'), t('github'), true);
  $('coffeeNote').textContent = t('coffeeNote');
  for (const link of document.querySelectorAll('.coffee')) {
    link.querySelector('span').textContent = t('coffee');
    label(link, t('coffee') + ' · LoopDrop · Ko-fi', true);
  }
  for (const key of ['partnerName', 'partnerTag', 'partnerOffer', 'shareHint']) $(key).textContent = t(key);
  renderVisits();
  renderDownloads();
  $('languageName').textContent = languages[code];
  $('languageTitle').textContent = t('language');
  label($('language'), t('language') + ' · ' + languages[code], true);
  const list = $('languageList');
  list.replaceChildren();
  for (const id of ['auto', ...Object.keys(languages)]) {
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.dataset.locale = id;
    choice.setAttribute('aria-pressed', String(id === pref));
    const name = document.createElement('span');
    name.lang = id === 'auto' ? code : id;
    name.dir = 'auto';
    name.textContent = id === 'auto' ? t('automatic') : languages[id];
    choice.append(name);
    if (id === 'auto') {
      const hint = document.createElement('small');
      const found = chooseLanguage('auto', browserTags()).code;
      hint.lang = found;
      hint.dir = 'auto';
      hint.textContent = languages[found];
      choice.append(hint);
    }
    if (id === pref) choice.insertAdjacentHTML('beforeend','<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg>');
    choice.addEventListener('click', () => {
      $('languages').close();
      store.set('language', id);
      setLanguage(id);
    });
    list.append(choice);
  }
  for (const key of ['history','help','privacy']) {
    const button = document.querySelector('[data-open="' + key + '"]');
    (button.querySelector('span') || button.lastChild).textContent = t(key);
    $(key + 'Title').textContent = t(key);
    label(button, t(key), true);
  }
  document.querySelectorAll('[data-close]').forEach(btn => label(btn, t('close')));
  $('url').placeholder = t('placeholder');
  label($('url'),t('url'));
  label($('clear'),t('clear'),true);
  $('paste').lastChild.textContent = t('paste');
  $('example').firstElementChild.textContent = t('noLink');
  $('sample').lastChild.textContent = t('sample');
  label($('gif'),t('gifTitle'));
  $('gif').alt = t('gifTitle');
  label($('video'), t('videoTitle'));
  label($('result'), t('format'));
  label($('switcher'), t('choose'));
  label(document.querySelector('.formats'), t('format'));
  $('asGif').textContent = t('gif');
  $('asVideo').textContent = t('mp4');
  $('smallLabel').lastChild.textContent = t('small');
  $('share').querySelector('span').textContent = $('share').title = t('share');
  $('retry').textContent = t('retry');
  document.querySelector('#history .note').textContent = t('historyNote');
  $('remember').parentNode.lastChild.textContent = t('remember');
  if ($('history').open) showHistory();
  for (const [id,keys] of [
    ['help',['copyQ','copyA','saveQ','saveA','compareQ','compareA','limitsQ','limitsA']],
    ['privacy',['privacyQ',staticMode?'staticA':'privacyA','storageQ',staticMode?'localA':'storageA','rightsQ','rightsA']]
  ]) {
    $(id).querySelectorAll('h3,p').forEach((node,i) => { node.textContent=t(keys[i]); });
  }
  $('privacyFiles').append(' ' + t('historyPrivacy'));
  if (!staticMode) $('privacyFiles').append(' ' + t('visitPrivacy') + ' ' + t('fullPrivacy'));
  theme(root.dataset.theme === 'dark');
  refreshLabels();
}

// Repaint only text. Leave the player, link, focus, progress and blobs intact.
function refreshLabels() {
  $('shareText').textContent = t('allowFull', {format:format.toUpperCase()});
  const loading = $('submit').disabled;
  const action = t(loading ? 'working' : 'resolve');
  $('submit').querySelector('span').textContent = action;
  label($('submit'),action,true);
  $('process').textContent = t(status.process);
  $('problem').querySelector('span').textContent = status.problem ? t(status.problem) : '';
  if (!current) return;
  const info = current;
  const gif = format === 'gif';
  const file = status.file;
  const heading = t(info.sample ? 'sampleTitle' : info.animated ? 'gifTitle' : 'videoTitle');
  $('resultTitle').textContent = heading;
  label($('result'),heading);
  $('source').querySelector('span').textContent = info.account ? '@' + info.account : t('viewOriginal');
  $('specs').textContent = dimensions(info) + ' · ' + fmt.time(info.duration);
  label($('toggle'), t(paused ? 'play' : 'pause'));
  for (const [i,button] of [...$('switcher').children].entries()) {
    const n = fmt.n(info.positions[i]);
    button.textContent = info.positions.length > 2 ? n : t('position', {n});
    label(button,t('position',{n}));
  }
  $('tip').textContent = status.tip ? t(status.tip) : '';
  const ready = !!file;
  const failed = !$('retry').hidden;
  download.querySelector('span').textContent = ready ? t('download',{format:format.toUpperCase()})
    : t(failed ? 'unavailable' : gif ? 'converting' : 'prepare');
  $('size').textContent = ready ? (gif ? dimensions(file.info) : t('original')) + ' · ' + mb(file.info.size)
    : failed ? '' : !gif ? mb(info.size) : status.percent === null ? '' : fmt.progress(status.percent);
}
window.addEventListener('languagechange', () => {
  if (preference === 'auto') setLanguage('auto');
});

function theme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = dark ? '#101422' : '#eef5ff';
  $('theme').title = t(dark ? 'light' : 'dark');
  $('theme').setAttribute('aria-label', $('theme').title);
}
theme(store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') === 'dark');
on('theme', () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  theme(dark);
  store.set('theme', dark ? 'dark' : 'light');
});

const urlField = $('url');
const video = $('video');
const image = $('gif');
const backdrop = document.createElement('canvas');
backdrop.width = 32;
backdrop.height = 32;
backdrop.setAttribute('aria-hidden','true');
video.before(backdrop);
video.addEventListener('loadeddata', () => {
  if (video.videoWidth) backdrop.getContext('2d').drawImage(video, 0, 0, 32, 32);
});
const download = $('download');
download.addEventListener('click', event => {
  if (event.defaultPrevented || !status.file || !current || !download.hasAttribute('href')) return;
  $('coffeePrompt').hidden = false;
  if (staticMode) return;
  const shareFull = canShareFull();
  if (!status.file.blobUrl) {
    // The attachment route counts completed responses itself.
    setTimeout(refreshDownloads, 1500);
    return;
  }
  const kind = format === 'gif' && $('small').checked ? 'small' : format;
  refreshDownloads({ id: current.id, kind, size: status.file.info.size, publish: shareFull, shareFull });
});
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let current = null;
let task = null;
let format = 'gif';
let revision = 0;
let encoding = null;
let shareFile = null;
let paused = false;
let files = new Map();

async function api(path, body, signal) {
  const response = await fetch('/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': code }, body: JSON.stringify(body), signal
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = response.status === 429 ? 'rate' : response.status === 503 ? 'busy' : 'error';
    throw Object.assign(Error(data.code || fallback), { status: response.status });
  }
  return data;
}

function problem(message = '') {
  $('problem').hidden = !message;
  status.problem = message;
  $('problem').querySelector('span').textContent = message ? t(message) : '';
  $('form').classList.toggle('invalid', !!message);
  urlField.setAttribute('aria-invalid', String(!!message));
  $('example').hidden = !!message || !!current || !$('process').hidden;
}
function busy(value) {
  $('process').hidden = !value;
  status.process = 'reading';
  $('submit').disabled = value;
  $('submit').classList.toggle('loading', value);
  refreshLabels();
  $('example').hidden = value || !!current || !$('problem').hidden;
}
function edit() {
  $('clear').hidden = !urlField.value;
  $('paste').hidden = !!urlField.value;
}
function reset() {
  task?.abort();
  encoding?.abort();
  task = null;
  current = shareFile = status.file = status.percent = null;
  status.tip = '';
  revision++;
  document.body.classList.remove('has-result');
  $('result').hidden = true;
  video.pause();
  video.removeAttribute('src');
  video.load();
  backdrop.getContext('2d').clearRect(0, 0, 32, 32);
  image.hidden = true;
  image.removeAttribute('src');
  $('coffeePrompt').hidden = true;
  download.removeAttribute('href');
  for (const file of files.values()) if (file.blobUrl) URL.revokeObjectURL(file.blobUrl);
  files.clear();
  busy(false);
  problem();
  edit();
}
function setUrl(value) {
  urlField.value = value;
  edit();
}
urlField.addEventListener('input', () => {
  if (current || task) reset();
  else { edit(); problem(); }
});
on('clear', () => {
  setUrl('');
  reset();
  urlField.focus();
});
on('paste', async () => {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) { urlField.focus(); problem('clipboard'); return; }
    reset();
    setUrl(text.slice(0, 4096));
    urlField.focus();
  } catch {
    urlField.focus();
    problem('clipboardBlocked');
  }
});

function preview() {
  const showImage = !paused && format === 'gif' && !!image.getAttribute('src');
  video.hidden = showImage;
  image.hidden = !showImage;
  $('formatLabel').textContent = showImage ? 'GIF' : 'MP4';
  $('toggle').classList.toggle('paused', paused);
  label($('toggle'),t(paused ? 'play' : 'pause'));
  if (paused || showImage) { video.pause(); return; }
  const saved = current;
  video.play().catch(error => {
    if (error.name !== 'AbortError' && saved === current && !video.hidden) {
      paused = true;
      preview();
    }
  });
}
on('toggle', () => { paused = !paused; preview(); });

function message(text, error = false) {
  $('tip').classList.toggle('error', error);
  status.tip = text;
  refreshLabels();
}
function canShareFull() {
  return !$('fullLabel').hidden && $('shareFull').checked;
}
function setDownloadLink(file) {
  download.href = file.blobUrl || file.info.path + '?download=1' +
    (canShareFull() ? '&preview=1&shareFull=1' : '');
}
// Keep opt-outs from the earlier preview gallery when no newer choice exists.
$('shareFull').checked = store.get('shareFull', store.get('publish', 'on')) === 'on';
$('shareFull').addEventListener('change', () => {
  store.set('shareFull', $('shareFull').checked ? 'on' : 'off');
  if (status.file) setDownloadLink(status.file);
});
window.addEventListener('storage', event => {
  if (event.key !== 'loopdrop.shareFull' || event.newValue === null) return;
  $('shareFull').checked = event.newValue === 'on';
  if (status.file) setDownloadLink(status.file);
});
function enableDownload(file) {
  const gif = format === 'gif';
  const name = file.info.name + '.' + format;
  setDownloadLink(file);
  download.download = name;
  download.removeAttribute('aria-disabled');
  download.classList.remove('loading');
  status.file = file;
  if (gif) {
    image.src = file.blobUrl;
    preview();
  }
  shareFile = null;
  if (file.blob && navigator.canShare && navigator.share) {
    try {
      const item = new File([file.blob], name, { type: gif ? 'image/gif' : 'video/mp4' });
      if (navigator.canShare({ files: [item] })) shareFile = item;
    } catch { /* regular download is always available */ }
  }
  $('share').hidden = !shareFile;
  if (!current.canGif) message('clipLimit');
  else if (shareFile) message(gif ? 'gifShare' : 'videoShare');
  else message(gif ? 'gifTip' : 'videoTip');
}

async function loadFile(info, signal) {
  const result = await fetch(info.path, { signal });
  if (!result.ok) throw Error(result.status === 429 ? 'rate' : result.status === 503 ? 'busy' : 'expired');
  const blob = await result.blob();
  if (blob.size !== info.size) throw Error('network');
  return { info, blob, blobUrl: URL.createObjectURL(blob) };
}

async function selectFormat(next) {
  if (!current) return;
  status.file = status.percent = null;
  format = next;
  refreshLabels();
  const gif = format === 'gif';
  const compact = $('small').checked;
  const kind = gif && compact ? 'small' : next;
  const seq = ++revision;
  encoding?.abort();
  const { signal } = task;
  $('asGif').setAttribute('aria-pressed', String(gif));
  $('asVideo').setAttribute('aria-pressed', String(!gif));
  $('smallLabel').hidden = !gif;
  $('retry').hidden = true;
  $('share').hidden = true;
  shareFile = null;
  image.removeAttribute('src');
  preview();
  const cached = files.get(kind);
  if (cached) { enableDownload(cached); return; }
  $('coffeePrompt').hidden = true;
  download.removeAttribute('href');
  download.setAttribute('aria-disabled', 'true');
  download.classList.add('loading');
  message(gif ? 'wait' : 'prepare');
  try {
    let file;
    if (gif && current.browser) {
      const encoder = encoding = new AbortController();
      const { makeGif } = await import('./browser.js');
      if (seq !== revision) return;
      const from = current;
      message('device');
      file = await makeGif(from, compact, encoder.signal, percent => {
        if (seq === revision) {
          status.percent = percent;
          $('size').textContent = fmt.progress(percent);
        }
      });
    } else if (gif) {
      const info = await api('gif', { id: current.id, compact }, signal);
      if (seq !== revision) return;
      file = await loadFile(info, signal);
    } else {
      file = { info: current };
      if (navigator.share && navigator.canShare) {
        try { file = await loadFile(current, signal); } catch { /* use the download link */ }
      }
    }
    if (seq !== revision) { if (file.blobUrl) URL.revokeObjectURL(file.blobUrl); return; }
    files.set(kind, file);
    enableDownload(file);
  } catch (error) {
    if (seq !== revision || signal.aborted) return;
    download.classList.remove('loading');
    $('retry').hidden = false;
    message(error instanceof TypeError ? 'network' : error.message, true);
  }
}
on('asGif', () => { if (format !== 'gif') selectFormat('gif'); });
on('asVideo', () => { if (format !== 'mp4') selectFormat('mp4'); });
$('small').addEventListener('change', () => selectFormat('gif'));
on('retry', () => selectFormat(format));
on('share', async () => {
  if (!shareFile) return;
  // Share synchronously on a fresh tap. Downloads or conversion cannot be
  // awaited before opening the share sheet in iOS Safari.
  try {
    const shared = shareFile;
    await navigator.share({ files: [shared] });
    if (shared === shareFile) $('coffeePrompt').hidden = false;
  }
  catch (error) {
    if (error.name !== 'AbortError') message('shareFailed', true);
  }
});

function render(info) {
  current = info;
  $('fullLabel').hidden = staticMode || info.browser || !(info.sample || info.url?.startsWith('https://x.com/'));
  document.body.classList.add('has-result');
  $('result').hidden = false;
  $('example').hidden = true;
  $('source').hidden = !info.url;
  $('source').href = info.url || '/';
  $('switcher').replaceChildren();
  $('switcher').hidden = info.positions.length < 2;
  for (const pos of info.positions) {
    const button = document.createElement('button');
    button.setAttribute('aria-pressed', String(info.selected === pos));
    button.addEventListener('click', () => {
      if (pos === info.selected) return;
      setUrl(info.url + '/video/' + pos);
      resolve();
    });
    $('switcher').append(button);
  }
  $('small').checked = false;
  $('asGif').disabled = !info.canGif;
  video.src = info.path;
  video.muted = true;
  paused = reducedMotion.matches;
  selectFormat(info.canGif && info.animated ? 'gif' : 'mp4');
  if (!info.sample) saveHistory(info);
  if (matchMedia('(max-width:680px)').matches) {
    requestAnimationFrame(() => {
      if ($('result').getBoundingClientRect().bottom > innerHeight) {
        $('result').scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
      }
    });
  }
}

async function resolve(sample = false) {
  const url = urlField.value.trim();
  reset();
  if (!url && !sample) {
    urlField.focus();
    problem('needUrl');
    return;
  }
  urlField.blur();
  task = new AbortController();
  const { signal } = task;
  busy(true);
  try {
    let data;
    try {
      if (staticMode) throw Object.assign(Error('Static'), { status: 502 });
      data = await api('resolve', sample ? { sample: true } : { url }, signal);
    } catch (error) {
      if ((sample && !staticMode) || signal.aborted || ![502,504].includes(error.status)) throw error;
      status.process = 'direct';
      refreshLabels();
      const { readPublic } = await import('./browser.js');
      const file = await readPublic(url, signal, sample);
      if (signal.aborted) { URL.revokeObjectURL(file.blobUrl); return; }
      files.set('mp4', file);
      data = file.info;
    }
    if (signal.aborted) return;
    busy(false);
    render(data);
  } catch (error) {
    if (signal.aborted) return;
    busy(false);
    problem(error instanceof TypeError ? 'network' : error.message);
  }
}
$('form').addEventListener('submit', event => { event.preventDefault(); resolve(); });
on('sample', () => { setUrl(''); resolve(true); });

const historyKey = 'recent';
function getHistory() {
  try {
    return JSON.parse(store.get(historyKey, '[]')).filter(h =>
      typeof h.url === 'string' && /^https:\/\/x\.com\/\w+\/status\/\d+(?:\/video\/[1-4])?$/.test(h.url)
    ).slice(0, 12);
  } catch { return []; }
}
function saveHistory(info) {
  if (!info.url.startsWith('https://x.com/') || store.get('remember') === 'off') return;
  const url = info.url + (info.positions.length > 1 ? '/video/' + info.selected : '');
  const item = { url, name: info.account ? '@' + info.account : '', width: info.width, height: info.height, time: Date.now() };
  store.set(historyKey, JSON.stringify([item, ...getHistory().filter(h => h.url !== url)].slice(0, 12)));
}
function showHistory() {
  const list = $('historyList');
  const recent = getHistory();
  list.replaceChildren();
  $('remember').checked = store.get('remember') !== 'off';
  $('erase').hidden = !recent.length;
  status.confirm = false;
  $('erase').lastChild.textContent = t('erase');
  if (!recent.length) {
    const p = document.createElement('p');
    p.textContent = t('empty');
    list.append(p);
  }
  for (const item of recent) {
    const button = document.createElement('button');
    const text = document.createElement('span');
    const small = document.createElement('small');
    text.dir = 'auto';
    text.textContent = item.name?.startsWith('@') ? item.name : t('url');
    small.dir = document.documentElement.dir;
    const dims = item.width && item.height ? dimensions(item) : item.details;
    small.textContent = dims + ' · ' + fmt.date(item.time);
    text.append(small);
    button.append(document.querySelector('.field .link').cloneNode(true), text);
    button.addEventListener('click', () => {
      $('history').close();
      setUrl(item.url);
      resolve();
    });
    list.append(button);
  }
}
on('erase', () => {
  if (!status.confirm) { status.confirm = true; $('erase').lastChild.textContent = t('confirm'); return; }
  store.set(historyKey, '[]');
  showHistory();
});
$('remember').addEventListener('change', () => store.set('remember', $('remember').checked ? 'on' : 'off'));
document.querySelectorAll('[data-open]').forEach(trigger => trigger.addEventListener('click', () => {
  if (trigger.dataset.open === 'history') showHistory();
  const modal = $(trigger.dataset.open);
  modal.showModal();
  modal.scrollTop = 0;
}));
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => {
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
  });
});
edit();

function renderVisits() {
  if (visitCount === undefined) return;
  $('visitLabel').textContent = t('visits');
  $('visitCount').textContent = visitCount.toLocaleString(document.documentElement.lang);
  $('visits').hidden = false;
}

// Classify locally. Never send a full referrer or a post URL to analytics.
function referral() {
  if (!document.referrer) return 'direct';
  try {
    const host = new URL(document.referrer).hostname;
    if (host === location.hostname) return 'direct';
    for (const [name, domains] of Object.entries({
      x:['x.com','twitter.com','t.co'], github:['github.com'], google:['google.com','google.com.hk','google.co.jp'],
      bing:['bing.com'], baidu:['baidu.com'], telegram:['t.me','telegram.org']
    })) if (domains.some(d=>host===d || host.endsWith('.'+d))) return name;
  } catch { return 'direct'; }
  return 'other';
}

function trackOutbound(event) {
  if (!event.isTrusted || (event.type==='auxclick' && event.button!==1)) return;
  const link = event.target.closest('.coffee, .partner a');
  if (!link || event.defaultPrevented) return;
  fetch(link.matches('.coffee') ? '/api/tip-click' : '/api/sponsor-click', {
    method:'POST', keepalive:true, credentials:'omit', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({source:referral()})
  }).catch(()=>{}); // Always follow the link, even if reporting fails.
}

async function recordVisit() {
  if (document.visibilityState !== 'visible') return;
  document.removeEventListener('visibilitychange', recordVisit);
  try {
    const res = await fetch('/api/visit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({source:referral()}),
      credentials: 'omit', signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return;
    const { total } = await res.json();
    if (!Number.isSafeInteger(total) || total < 1) return;
    visitCount = total;
    renderVisits();
  } catch { /* The downloader works even if statistics are unavailable. */ }
}

const toggleActivity = $('activityToggle');
let rankCategory='all', rankOrder='popular';
for (const button of $('rankFilters').querySelectorAll('button')) {
  button.addEventListener('click',()=>{
    if(button.dataset.category) rankCategory=button.dataset.category;
    if(button.dataset.order) rankOrder=button.dataset.order;
    renderDownloads();
  });
}
function setGalleryOpen(open) {
  toggleActivity.setAttribute('aria-expanded', String(open));
  $('rankFilters').hidden = $('recentDownloads').hidden = !open;
  $('noDownloads').hidden = !open || !!$('recentDownloads').children.length;
}
setGalleryOpen(!reducedMotion.matches);
on('activityToggle', () => setGalleryOpen($('recentDownloads').hidden));

function galleryLink(item, compact = false) {
  const a = document.createElement('a');
  const ext = item.format;
  const caption = t('saveFull', {format:ext.toUpperCase()});
  a.className = 'save-full';
  a.href = '/api/shared/' + item.seq + '.' + ext;
  a.download = 'LoopDrop-' + item.seq + '.' + ext;
  a.title = caption + ' · ' + mb(item.size);
  a.setAttribute('aria-label', a.title);
  a.append(download.querySelector('.icon.download').cloneNode(true), compact ? ext.toUpperCase() : caption);
  a.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    // Keep one optional link under the most recently saved gallery item.
    $('recentDownloads').querySelector('.coffee')?.remove();
    a.closest('li').append(document.querySelector('nav .coffee').cloneNode(true));
    setTimeout(refreshDownloads, 1500);
  });
  return a;
}

function renderDownloads() {
  if (!activity) return;
  const lang = document.documentElement.lang;
  $('activityTitle').textContent = t('leaderboard');
  toggleActivity.title=t(rankOrder==='popular'?'mostSaved':'recentDownloads');
  label($('rankCategory'),t('format'));
  label($('rankOrder'),t('leaderboard'));
  $('rankCategory').firstElementChild.textContent=t('allFiles');
  for(const button of $('rankCategory').children)
    button.setAttribute('aria-pressed',String(button.dataset.category===rankCategory));
  for(const button of $('rankOrder').children) {
    button.querySelector('span').textContent=t(button.dataset.order==='popular'?'mostSaved':'lastSaved');
    button.setAttribute('aria-pressed',String(button.dataset.order===rankOrder));
  }
  const ranked=rankClips(activity.items,rankCategory,rankOrder);
  $('downloadLabel').textContent = t('downloads');
  $('downloadCount').textContent = activity.total.toLocaleString(lang);
  $('noDownloads').textContent = t(rankCategory==='all'?'noDownloads':'noFormat',{format:rankCategory.toUpperCase()});
  $('noDownloads').hidden = $('recentDownloads').hidden || ranked.length > 0;
  const date = new Intl.DateTimeFormat(lang, { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
  // Avoid downloading every animated thumbnail again when just one card changes.
  const list = $('recentDownloads');
  const existing = new Map(Array.from(list.children, row => [row.dataset.card,row]));
  const rows = ranked.map(({files,downloads,lastDownload},index) => {
    const item=files[0];
    const key = [lang,...files.map(f=>f.seq)].join('/');
    function updateRank(row) {
      const medal=row.querySelector('.place');
      medal.hidden=rankOrder!=='popular';
      medal.dataset.rank=index+1;
      medal.textContent=fmt.n(index+1);
      const count=row.querySelector('.card-count');
      count.lastChild.textContent=t('saveCount',{n:downloads.toLocaleString(lang)});
      const time=row.querySelector('time');
      time.dateTime=new Date(lastDownload).toISOString();
      time.textContent=date.format(lastDownload);
    }
    if (existing.has(key)) {
      const row=existing.get(key);
      updateRank(row);
      return row;
    }
    const row = document.createElement('li');
    row.dataset.card = key;
    const img = document.createElement('img');
    img.alt = t('gifTitle');
    img.loading = 'lazy';
    img.src = '/api/previews/' + item.seq + '.gif';
    const badge = document.createElement('bdi');
    badge.className = 'file-type ' + item.format;
    badge.textContent = files.map(file => file.format.toUpperCase()).join(' + ');
    const medal=document.createElement('bdi');
    medal.className='place';
    const count=document.createElement('span');
    count.className='card-count';
    count.append(download.querySelector('.icon.download').cloneNode(true),document.createElement('bdi'));
    const sizes = document.createElement('div');
    const links = document.createElement('div');
    sizes.className = 'file-sizes';
    links.className = 'file-links';
    for (const file of files) {
      const size = document.createElement('bdi');
      size.textContent = mb(file.size);
      size.title = file.format.toUpperCase() + ' · ' + size.textContent;
      sizes.append(size);
      links.append(galleryLink(file, files.length > 1));
    }
    const time = document.createElement('time');
    row.append(img, badge, medal, count, sizes, time, links);
    updateRank(row);
    return row;
  });
  list.replaceChildren(...rows);
  $('activity').hidden = false;
}

async function refreshDownloads(event) {
  if (!event && document.visibilityState !== 'visible') return;
  try {
    const options = { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) };
    if (event) Object.assign(options, {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event)
    });
    const response = await fetch('/api/downloads', options);
    if (!response.ok) return;
    const data = await response.json();
    data.items = data.items.filter(item => item.shared);
    if (activity && data.total < activity.total) return;
    if (activity && JSON.stringify(data.items) === JSON.stringify(activity.items)) {
      if (data.total !== activity.total) {
        activity.total = data.total;
        $('downloadCount').textContent = data.total.toLocaleString(document.documentElement.lang);
      }
      return;
    }
    activity = data;
    renderDownloads();
  } catch { /* A statistics failure must not block saving a file. */ }
}

setLanguage(preference);
if (!staticMode) {
  document.addEventListener('click', trackOutbound);
  document.addEventListener('auxclick', trackOutbound);
  document.addEventListener('visibilitychange', recordVisit);
  recordVisit();
  refreshDownloads();
  document.addEventListener('visibilitychange', () => refreshDownloads());
  setInterval(refreshDownloads, 15000);
}
