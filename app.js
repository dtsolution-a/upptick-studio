const $ = (s) => document.querySelector(s);
const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';

const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

let base = [];                              // decrypted data.enc
let uploaded = load('up_uploaded', {});     // client -> posts (uploaded on this phone)
let manual = load('up_manual', {});         // client -> posts (added by hand)
let posted = load('up_posted', {});         // "client|postId|date" -> true
let current = load('up_client', null);
let showAll = false;

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toDate = (s) => new Date(s + 'T00:00');
const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
const fmt = (s, options) => toDate(s).toLocaleDateString('en-GB', options);
const pretty = (s) => fmt(s, { weekday: 'short', day: 'numeric', month: 'short' });

// ---- Lock ----
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
let locked = null;                          // contents of data.enc

async function keyFromPin(pin) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromB64(locked.salt), iterations: locked.iterations, hash: 'SHA-256' }, material, 256);
}

// Throws if the key is wrong
async function open(rawKey) {
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(locked.iv) }, key, fromB64(locked.data));
  base = JSON.parse(new TextDecoder().decode(plain)).clients;
  $('#lock').hidden = true;
  $('#app').hidden = false;
  render();
}

async function start() {
  try {
    locked = await (await fetch('data.enc', { cache: 'no-cache' })).json();
  } catch {
    $('#pinError').textContent = 'Could not load data. Check your internet and reload.';
    return;
  }
  const remembered = load('up_key', null);
  if (remembered) await open(fromB64(remembered)).catch(() => localStorage.removeItem('up_key'));
}

$('#unlock').onsubmit = async (e) => {
  e.preventDefault();
  if (!locked) return;
  const button = e.target.querySelector('button');
  button.disabled = true;
  button.textContent = 'Unlocking…';
  $('#pinError').textContent = '';
  try {
    const raw = await keyFromPin($('#pin').value.trim());
    await open(raw);
    save('up_key', toB64(raw));
  } catch {
    $('#pinError').textContent = 'Wrong PIN. Try again.';
  }
  $('#pin').value = '';
  button.disabled = false;
  button.textContent = 'Unlock';
};

$('#showPin').onchange = (e) => { $('#pin').type = e.target.checked ? 'text' : 'password'; };

$('#lockNow').onclick = () => {
  localStorage.removeItem('up_key');
  location.reload();
};

// ---- Data ----
function clients() {
  const map = new Map(base.map((c) => [c.name, { ...c }]));
  for (const name of [...Object.keys(uploaded), ...Object.keys(manual)]) {
    if (!map.has(name)) map.set(name, { name, platform: '', posts: [] });
  }
  for (const c of map.values()) {
    c.posts = [...(uploaded[c.name] || c.posts), ...(manual[c.name] || [])]
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  return [...map.values()];
}

const keyOf = (client, p) => `${client.name}|${p.id}|${p.date}`;

// ---- UI helpers ----
const ICONS = {
  download: 'M12 3v12m0 0 5-5m-5 5-5-5M4 21h16',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  folder: 'M3 6h6l2 2h10v11H3z',
  hash: 'M9 4 7 20M17 4l-2 16M4 9h17M3 15h17',
  check: 'm4 12 5 5L20 6',
  plus: 'M12 5v14M5 12h14',
  lock: 'M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

let toastTimer;
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 1800);
}

async function copy(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = el('textarea', { value: text });
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) return toast('Copy failed');
  }
  toast(msg);
}

// ---- Drive links ----
function mediaButton(m, index, total, format) {
  const file = m.url.match(/drive\.google\.com\/file\/d\/([\w-]+)/);
  const ext = (m.name.match(/\.(\w{2,4})$/) || [])[1]?.toLowerCase();
  // without a file name, guess from the post format
  const kind = ['mp4', 'mov'].includes(ext) || (!ext && /reel|video/i.test(format)) ? 'video'
    : ['png', 'jpg', 'jpeg'].includes(ext) || (!ext && /static/i.test(format)) ? 'image' : 'file';
  const extra = total > 1 ? ` ${index + 1}${m.latest ? ' · latest' : ''}` : '';
  const href = file
    ? `https://drive.usercontent.google.com/download?id=${file[1]}&export=download&confirm=t`
    : m.url;
  const a = el('a', { className: 'btn' + (index === 0 ? ' primary' : ''), href, rel: 'noopener' },
    icon(file ? 'download' : 'folder'),
    el('span', { textContent: file ? `Download ${kind}${extra}` : `Open folder${extra}` }));
  if (!file) a.target = '_blank';
  else a.onclick = () => toast('Download starting…');
  return el('div', { className: 'media' }, a, m.name && el('span', { textContent: m.name }));
}

function toolButton(name, label, onclick, className = '') {
  return el('button', { className: `tool ${className}`, onclick }, icon(name), el('span', { textContent: label }));
}

function captionBox(text) {
  const p = el('p', { textContent: text });
  const long = text.length > 180 || text.split('\n').length > 4;
  if (!long) return el('div', { className: 'captionbox' }, p);
  p.className = 'clamp';
  const more = el('button', { className: 'more', textContent: 'Show more' });
  more.onclick = () => { more.textContent = p.classList.toggle('clamp') ? 'Show more' : 'Show less'; };
  return el('div', { className: 'captionbox' }, p, more);
}

function card(client, p) {
  const key = keyOf(client, p);
  const full = [p.caption, p.hashtags].filter(Boolean).join('\n\n');
  const tags = p.hashtags || (p.caption.match(/#[\p{L}\p{N}_]+/gu) || []).join(' ');
  const actions = el('div', { className: 'actions' },
    ...p.media.map((m, i) => mediaButton(m, i, p.media.length, p.format)),
    !p.media.length && el('span', { className: 'muted', textContent: 'No creative link yet.' }),
    full && el('button', { className: 'primary', onclick: () => copy(full, 'Caption copied ✓') },
      icon('copy'), el('span', { textContent: 'Copy caption + hashtags' })),
    el('div', { className: 'row' },
      tags && toolButton('hash', 'Hashtags only', () => copy(tags, 'Hashtags copied ✓')),
      toolButton('check', posted[key] ? 'Posted' : 'Mark posted', () => {
        if (posted[key]) delete posted[key]; else posted[key] = true;
        save('up_posted', posted);
        render();
      }, posted[key] ? 'done' : ''),
    ),
  );

  const info = [
    p.time && `Best time: ${p.time}`,
    p.sound && `Sound: ${p.sound}`,
    p.hook && `Hook: ${p.hook}`,
    p.note,
  ].filter(Boolean).join('\n\n');

  const node = el('article', { className: 'card' + (posted[key] ? ' posted' : '') },
    el('div', { className: 'meta' },
      el('span', { className: 'tag', textContent: p.format || 'Post' }),
      el('span', { textContent: pretty(p.date) })),
    el('h2', { textContent: p.title || p.format }),
    actions,
    full && captionBox(full),
    info && el('details', {}, el('summary', { textContent: 'Script & details' }), el('div', { textContent: info })),
  );
  node.dataset.date = p.date;
  return node;
}

function render() {
  const all = clients();
  const client = all.find((c) => c.name === current) || all[0];
  if (!client) return;
  current = client.name;
  const day = $('#date').value;
  const today = iso(new Date());

  const hour = new Date().getHours();
  const onDay = client.posts.filter((p) => p.date === day);
  const done = onDay.filter((p) => posted[keyOf(client, p)]).length;
  $('#greeting').textContent = onDay.length
    ? `${done} of ${onDay.length} posted · ${pretty(day)}`
    : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  $('#clients').replaceChildren(...all.map((c) => {
    const count = c.posts.filter((p) => p.date === day).length;
    return el('button', {
      className: c === client ? 'on' : '',
      onclick: () => { current = c.name; save('up_client', current); render(); },
    }, c.name, el('small', { textContent: count ? `${count} post${count > 1 ? 's' : ''}` : 'No posts' }));
  }));
  $('#names').replaceChildren(...all.map((c) => el('option', { value: c.name })));

  $('#month').textContent = fmt(day, { month: 'long', year: 'numeric' });
  const dates = new Set(client.posts.map((p) => p.date));
  $('#days').replaceChildren(...[-3, -2, -1, 0, 1, 2, 3].map((n) => {
    const d = addDays(day, n);
    const classes = [n === 0 && 'on', dates.has(d) && 'has', d === today && 'is-today'];
    return el('button', {
      className: classes.filter(Boolean).join(' '),
      ariaLabel: pretty(d),
      onclick: () => setDay(d),
    }, el('small', { textContent: fmt(d, { weekday: 'short' }) }), el('b', { textContent: toDate(d).getDate() }), el('i'));
  }));
  $('#all').classList.toggle('on', showAll);

  const posts = showAll ? client.posts : onDay;
  const list = $('#list');
  list.replaceChildren(...posts.map((p) => card(client, p)));

  if (!posts.length) {
    const next = client.posts.find((p) => p.date > day);
    list.append(el('div', { className: 'empty' },
      el('h2', { textContent: 'Nothing scheduled' }),
      el('div', { className: 'muted', textContent: `${client.name} has no post on this day.` }),
      next && el('button', { textContent: `Next post: ${pretty(next.date)} →`, onclick: () => setDay(next.date) }),
    ));
  }
}

function setDay(value) {
  $('#date').value = value;
  showAll = false;
  render();
}

// ---- Add / upload ----
function loadXLSX() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((resolve, reject) => {
    document.head.append(el('script', { src: XLSX_URL, onload: resolve, onerror: reject }));
  });
}

$('#file').onchange = async (e) => {
  const file = e.target.files[0];
  const name = $('#upName').value.trim();
  e.target.value = '';
  if (!file) return;
  if (!name) return alert('Enter the client name first, then choose the file.');
  try {
    await loadXLSX();
    const posts = parseWorkbook(XLSX.read(await file.arrayBuffer()), XLSX);
    if (!posts.length) return alert('No dated posts found. The first column of the sheet must be Date.');
    uploaded[name] = posts;
    save('up_uploaded', uploaded);
    current = name;
    save('up_client', current);
    $('#dlg').close();
    render();
    toast(`${posts.length} posts loaded ✓`);
  } catch (err) {
    alert('Could not load the file: ' + (err.message || 'check your internet'));
  }
};

$('#addForm').onsubmit = (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const name = f.client.trim();
  (manual[name] ||= []).push({
    id: 'm' + Date.now(), date: f.date, format: f.format, title: f.title,
    caption: f.caption, hashtags: f.hashtags, note: '', hook: '', sound: '', time: '',
    media: f.link ? [{ url: f.link, name: '' }] : [],
  });
  save('up_manual', manual);
  current = name;
  save('up_client', current);
  e.target.reset();
  $('#dlg').close();
  setDay(f.date);
  toast('Post added ✓');
};

$('#reset').onclick = () => {
  if (!confirm('This removes all uploads and added posts on this phone. Continue?')) return;
  uploaded = {};
  manual = {};
  localStorage.removeItem('up_uploaded');
  localStorage.removeItem('up_manual');
  $('#dlg').close();
  render();
};

$('#manage').append(icon('plus'));
$('#lockNow').append(icon('lock'));
$('#manage').onclick = () => { $('#upName').value = current || ''; $('#dlg').showModal(); };
$('#close').onclick = () => $('#dlg').close();
$('#prev').onclick = () => setDay(addDays($('#date').value, -7));
$('#next').onclick = () => setDay(addDays($('#date').value, 7));
$('#today').onclick = () => setDay(iso(new Date()));
$('#all').onclick = () => {
  showAll = !showAll;
  render();
  // jump to the selected day inside the full list
  if (showAll) [...document.querySelectorAll('.card')].find((c) => c.dataset.date >= $('#date').value)?.scrollIntoView();
};
$('#date').onchange = (e) => setDay(e.target.value || iso(new Date()));

$('#date').value = iso(new Date());
start();
