'use strict';
// Qur'an tab: find a recited verse, follow along, practise from memory. All matching happens on this device.
const QURAN_URL = 'https://cdn.jsdelivr.net/npm/quran-json@3.1.2/dist/quran_en.json';          // Arabic and Saheeh International
const EDITIONS_URL = 'https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions.min.json';   // where the Malayalam edition is looked up

const FONT_URL = 'https://cdn.jsdelivr.net/npm/@fontsource/amiri-quran@5.3.0/files/amiri-quran-arabic-400-normal.woff2'; // has every Qur'an mark

/* ---- small database for the Qur'an text and recordings ---- */
const DB = {
  open() {
    return this.p ||= new Promise((ok, no) => {
      const r = indexedDB.open('aot', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('recs', { keyPath: 'id' }); r.result.createObjectStore('chunks', { keyPath: ['id', 'n'] }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => { this.p = null; no(r.error); };
    });
  },
  async run(store, how, fn) {
    const db = await this.open();
    return new Promise((ok, no) => { const t = db.transaction(store, how), q = fn(t.objectStore(store)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); });
  },
};

/* ---- comparing words: Qur'an spelling and everyday spelling differ mostly in alif, hamza and marks, so drop those ---- */
function bones(w) {
  const s = w.replace(/و\u0670/g, '').replace(/[ىي]\u0670(?=.*[\u0621-\u064A])/g, '')
    .replace(/[^\u0621-\u064A\u0671]/g, '').replace(/[ىی]/g, 'ي').replace(/ة/g, 'ه').replace(/[اأإآٱءئؤـ]/g, '');
  return s || (/[\u0621-\u064A\u0671]/.test(w) ? 'ا' : '');
}
function alike(a, b) { // 1 = same, 0 = different
  if (a === b) return 1;
  const n = a.length, m = b.length; if (!n || !m || Math.abs(n - m) > 2) return 0;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) { const cur = [i]; for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1])); prev = cur; }
  return 1 - prev[m] / Math.max(n, m);
}
class Finder {
  constructor(surahs) {
    this.words = []; this.at = []; this.first = new Map(); this.index = new Map();
    for (const s of surahs) for (const v of s.v) {
      this.first.set(s.id + ':' + v.n, this.words.length);
      v.t.split(/\s+/).forEach((w, k) => {
        const b = bones(w); if (!b) return;
        const p = this.words.length; this.words.push(b); this.at.push([s.id, v.n, k]);
        const l = this.index.get(b); if (l) l.push(p); else this.index.set(b, [p]);
      });
    }
  }
  // Local alignment of the heard words with the Qur'an words from..to
  align(q, from, to) {
    from = Math.max(0, from); to = Math.min(this.words.length, to);
    const n = q.length, m = to - from, S = Array.from({ length: n + 1 }, () => new Float32Array(m + 1)), B = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
    let best = 0, bi = 0, bj = 0;
    const good = (a, b) => { const x = alike(a, b); return x >= 0.6 ? x : -0.7; };
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
      const w = this.words[from + j - 1];
      let s = S[i - 1][j - 1] + good(q[i - 1], w), b = 1;
      const up = S[i - 1][j] - 0.6, left = S[i][j - 1] - 0.6;
      if (up > s) { s = up; b = 2; } if (left > s) { s = left; b = 3; }
      if (i > 1 && q[i - 2] + q[i - 1] === w && S[i - 2][j - 1] + 1.6 > s) { s = S[i - 2][j - 1] + 1.6; b = 4; }
      if (j > 1 && this.words[from + j - 2] + w === q[i - 1] && S[i - 1][j - 2] + 1.6 > s) { s = S[i - 1][j - 2] + 1.6; b = 5; }
      if (s > 0) { S[i][j] = s; B[i][j] = b; if (s > best) { best = s; bi = i; bj = j; } }
    }
    if (!best) return null;
    const hit = new Set(); let i = bi, j = bj, qs = bi;
    while (i > 0 && j > 0 && S[i][j] > 0) {
      const b = B[i][j]; qs = i;
      if (b === 1) { if (alike(q[i - 1], this.words[from + j - 1]) >= 0.6) hit.add(from + j - 1); i--; j--; }
      else if (b === 2) i--; else if (b === 3) j--;
      else if (b === 4) { hit.add(from + j - 1); i -= 2; j--; }
      else { hit.add(from + j - 1).add(from + j - 2); i--; j -= 2; }
    }
    const start = Math.min(...hit), end = Math.max(...hit);
    return { score: best, start, end, hit, heard: bi - qs + 1, dense: hit.size / (end - start + 1) };
  }
  // Whole Qur'an search. near = expected word position, used to choose between verses that repeat.
  find(text, { min = 3, near = null } = {}) {
    const q = text.split(/\s+/).map(bones).filter(Boolean); if (q.length < min) return null;
    const votes = new Map();
    q.forEach((w, i) => { const l = this.index.get(w); if (l && l.length < 1600) { const x = 1 / Math.log2(2 + l.length); for (const p of l) { const k = (p - i) >> 2; votes.set(k, (votes.get(k) || 0) + x); } } });
    const top = [...votes].map(([k, v]) => [k, v + (votes.get(k + 1) || 0)]).sort((a, b) => b[1] - a[1]).slice(0, 40);
    if (near != null) top.push([near >> 2, 0]);
    let best = null; const found = [];
    for (const [k] of top) {
      const r = this.align(q, k * 4 - 6, k * 4 + q.length + 14); if (!r || r.hit.size < min || r.dense < 0.6) continue;
      r.rank = r.score + (near != null && r.start >= near - 6 && r.start < near + 40 ? 1.2 : 0); found.push(r);
      if (!best || r.rank > best.rank + 1e-6 || (Math.abs(r.rank - best.rank) < 1e-6 && r.start < best.start)) best = r;
    }
    if (best) { const starts = new Set(found.filter(r => r.score > best.score - 0.05 && Math.abs(r.start - best.start) > 3).map(r => r.start)); best.same = starts.size; best.total = q.length; }
    return best;
  }
  verses(r) { const out = []; for (let p = r.start; p <= r.end; p++) { const [s, v] = this.at[p], l = out.at(-1); if (!l || l[0] !== s || l[1] !== v) out.push([s, v]); } return out; }
}

/* ---- state ---- */
const Q = {
  surahs: null, finder: null, worker: null, ready: false, loading: false, partial: false, jobs: 0,
  surah: store.get('q-surah', 1), cursor: null, done: new Map(), hide: false, seen: [], marks: store.get('q-marks', []),
  get(s, v) { return this.surahs?.[s - 1]?.v[v - 1]; },
  name(s, v) { return `${this.surahs[s - 1].name} ${s}:${v}`; },
};
const meaning = (v, l) => l === 'en' ? v.en : v.ml;
const qsay = t => { if (tab === 'quran') say(t); };

/* ---- getting the text and the speech model ---- */
async function json(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }
function build(raw, ml) {
  const m = new Map((ml || []).map(x => [x.chapter + ':' + x.verse, x.text]));
  return raw.map(s => ({ id: s.id, ar: s.name, name: s.transliteration, v: s.verses.map(v => ({ n: v.id, t: v.text, en: v.translation || '', ml: m.get(s.id + ':' + v.id) || '' })) }));
}
async function malayalam() {
  const list = Object.values(await json(EDITIONS_URL)).filter(e => /malayalam/i.test(e.language) && !/-lad?$/.test(e.name));
  const e = list.find(e => /hameed|hamid|kunhi/i.test(e.name + e.author)) || list[0]; if (!e) throw new Error('No Malayalam edition');
  const d = await json(e.linkmin || e.link); store.set('q-mlby', e.author); return d.quran;
}
// Ordinary fonts can drop letters that carry Qur'an marks, so no verse is shown until this font is ready.
async function quranFont() {
  let b = await DB.run('kv', 'readonly', s => s.get('font')).catch(() => null);
  if (!b) { const r = await fetch(FONT_URL); if (!r.ok) throw new Error('font ' + r.status); b = await r.arrayBuffer(); }
  const f = new FontFace('Amiri Quran', b.slice(0)); await f.load(); document.fonts.add(f);
  await DB.run('kv', 'readwrite', s => s.put(b, 'font'));
}
async function loadText() {
  let d = await DB.run('kv', 'readonly', s => s.get('quran')).catch(() => null);
  if (!d) return false;
  await quranFont();
  Q.surahs = d; Q.finder = new Finder(d); return true;
}
async function getQuran() {
  if (Q.loading) return; Q.loading = true; qui(); $('qtext').textContent = 'Getting the Qur’an text…';
  try {
    if (!Q.surahs) {
      await quranFont();
      const raw = await json(QURAN_URL); if (raw.length !== 114 || raw.reduce((n, s) => n + s.verses.length, 0) !== 6236) throw new Error('Incomplete text');
      let ml = null; try { ml = await malayalam(); } catch (e) { console.warn(e); }
      const d = build(raw, ml); await DB.run('kv', 'readwrite', s => s.put(d, 'quran')); Q.surahs = d; Q.finder = new Finder(d); surahs(); page();
    }
  } catch (e) { console.error(e); Q.loading = false; qui(); $('qtext').textContent = ''; trouble('Qur’an text', e.message); return qsay('The Qur’an text could not be downloaded. Check the internet and try again.'); }
  qmodel();
}
function qmodel(safe) {
  Q.loading = true; Q.ready = false; qui(); qsay('Loading recitation recognition…');
  Q.worker?.terminate(); Q.partial = false; Q.jobs = 0;
  const fail = (m, detail) => {
    store.set('q-opening', null);
    if (!safe && navigator.onLine) return qmodel(true);
    trouble('Qur’an', detail); Q.loading = false; Q.ready = false; Q.worker?.terminate(); Q.worker = null; qui(); controls(); qsay(m); };
  Q.worker = new Engine(saver); store.set('q-opening', 'quran');
  Q.worker.onmessage = ({ data: d }) => {
    if (d.type === 'progress') { $('qbar').value = d.total ? 100 * d.loaded / d.total : 0; $('qtext').textContent = `${Math.round(d.loaded / 1e6)} of about ${Math.round(d.total / 1e6)} MB saved.`; }
    else if (d.type === 'preparing') $('qtext').textContent = 'Preparing…';
    else if (d.type === 'ready') { Q.loading = false; Q.ready = true; store.set('q-opening', null); store.set('q-done', 1); qui(); controls(); if (tab === 'quran') idle(); }
    else if (d.type === 'failed') fail(d.message, d.detail);
    else if (d.type === 'retry') $('qtext').textContent = 'Connection dropped. Trying again…';
    else if (d.type === 'recited') { if (d.live) Q.partial = false; if (!d.live || !d.stale) recited(d.text, !d.live); }
    else if (d.type === 'error' && d.live) Q.partial = false;
    else if (d.type === 'done' && !d.live) { Q.jobs--; if (!Q.jobs && !audio && $('status').textContent === 'Finding the verse…') qsay('No verse found.'); }
  };
  Q.worker.postMessage({ type: 'load', mode: 'quran', safe, done: !!store.get('q-done', 0) });
}
function quranAudio(a) { Q.jobs++; if (!audio) qsay('Finding the verse…'); Q.worker.postMessage({ type: 'recite', audio: a, live: false }, [a.buffer]); }
function quranLive(cut) { // look ahead while the person is still reciting
  if (!Q.ready || Q.partial || Q.jobs || cut.buf.length < 50 || cut.buf.length - (cut.sent || 0) < 45) return;
  cut.sent = cut.buf.length; Q.partial = true; const a = cut.sound(); Q.worker.postMessage({ type: 'recite', audio: a, live: true }, [a.buffer]);
}

/* ---- what was recited ---- */
const OPENING = /^\s*(أ?ا?عوذ بالله من الشيطان الرجيم)?\s*(بسم الله الرحمن الرحيم)?\s*/;
function recited(raw, final) {
  let t = raw.replace(/[\u064B-\u065F\u0670]/g, '').replace(/أعوذ/g, 'اعوذ').trim();
  const rest = t.replace(OPENING, '');
  if (rest) { if (rest !== t && !(Q.surah === 1 && (Q.cursor ?? 0) < 4)) t = rest; }
  else if (Q.surah !== 1) return; // only the opening words so far
  if (!t || !Q.finder) return;
  $('heard').textContent = raw;
  let r = null;
  if (Q.cursor != null) { // expected place first, so short pieces work too
    const q = t.split(/\s+/).map(bones).filter(Boolean);
    const near = q.length && Q.finder.align(q, Q.cursor - Math.max(4, q.length), Q.cursor + q.length + 12);
    if (near && near.hit.size >= Math.max(1, q.length * 0.5) && near.dense >= 0.5) r = near;
  }
  if (!r && !Q.hide) r = Q.finder.find(t, { min: final ? 3 : 4, near: Q.cursor });
  if (!r || (!Q.hide && r.total && r.hit.size < r.total * 0.5)) { if (final && (Q.hide || Q.cursor == null || audio)) qsay(Q.hide ? 'That did not match here. Try the verse again, or show the next word.' : 'No verse matched. Recite a little more, close to the microphone.'); return; }
  const from = Q.cursor != null && r.end >= Q.cursor && r.start - Q.cursor <= 12 && r.start >= Q.cursor - 30 ? Q.cursor : r.start;
  for (let p = Math.min(from, r.start); p <= r.end; p++) {
    if (r.hit.has(p)) Q.done.set(p, 'ok'); else if (final && !Q.done.has(p)) Q.done.set(p, 'miss');
  }
  const [s, v] = Q.finder.at[r.end];
  if (final || !Q.hide) Q.last = r.end;
  if (final) Q.cursor = r.end + 1; else if (Q.cursor == null) Q.cursor = r.start;
  for (const [a, b] of Q.finder.verses(r)) { const k = a + ':' + b; if (!Q.seen.includes(k)) Q.seen.push(k); } Q.seen = Q.seen.slice(-30);
  if (s !== Q.surah) { Q.surah = s; store.set('q-surah', s); $('qsurah').value = s; page(); }
  $('qwhere').textContent = Q.name(s, v);
  paint(s, v, true); draw();
  qsay(Q.name(s, v) + (r.same ? `. These words also appear in ${r.same} other place${r.same > 1 ? 's' : ''}.` : ''));
}

/* ---- the page ---- */
function qui() {
  const need = !Q.ready;
  $('qsetup').hidden = !need; $('qget').hidden = Q.loading; $('qbar').hidden = $('qtext').hidden = !Q.loading;
  $('qread').hidden = !Q.surahs; $('qlead').hidden = !!store.get('q-done', 0) || Q.loading;
}
function surahs() {
  $('qsurah').replaceChildren(...Q.surahs.map(s => new Option(`${s.id}. ${s.name}  ${s.ar}`, s.id))); $('qsurah').value = Q.surah; marks();
  const none = !Q.surahs[0].v[0].ml; $('qnoml').hidden = !none;
  $('qby').textContent = 'Arabic text and English meaning (Saheeh International): QuranEnc.com through quran-json. Malayalam meaning: ' + (store.get('q-mlby', '') || 'QuranEnc.com') + '.';
}
function page() {
  const s = Q.surahs[Q.surah - 1], show = $('show').value;
  $('qverses').replaceChildren(...s.v.map(v => {
    const li = document.createElement('li'); li.id = 'q' + s.id + '-' + v.n;
    const ar = document.createElement('p'); ar.className = 'q'; ar.lang = 'ar'; ar.dir = 'rtl';
    let p = Q.finder.first.get(s.id + ':' + v.n);
    for (const w of v.t.split(/\s+/)) { const e = document.createElement('span'); e.textContent = w; if (bones(w)) e.dataset.p = p++; ar.append(e, ' '); }
    li.append(ar);
    for (const l of ['en', 'ml']) if (show === 'both' || show === l) { const m = meaning(v, l); if (m) { const e = document.createElement('p'); e.className = 'mean'; e.lang = l; e.textContent = m; li.append(e); } }
    const f = document.createElement('div'); f.className = 'vf';
    const b = (t, fn) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.onclick = fn; f.append(x); return x; };
    const n = document.createElement('span'); n.textContent = s.id + ':' + v.n; f.append(n);
    b('Start here', () => begin(s.id, v.n));
    const k = s.id + ':' + v.n, bm = b(Q.marks.includes(k) ? 'Bookmarked' : 'Bookmark', () => { Q.marks = Q.marks.includes(k) ? Q.marks.filter(x => x !== k) : [...Q.marks, k]; store.set('q-marks', Q.marks); bm.textContent = Q.marks.includes(k) ? 'Bookmarked' : 'Bookmark'; marks(); });
    li.append(f); return li;
  }));
  paint();
}
function marks() {
  $('qmarks').hidden = !Q.marks.length;
  $('qmarks').replaceChildren(new Option('Bookmarks', ''), ...Q.marks.map(k => { const [s, v] = k.split(':'); return new Option(Q.name(+s, +v), k); }));
}
function paint(s, v, scroll) {
  $('qverses').classList.toggle('hide', Q.hide);
  for (const e of $('qverses').querySelectorAll('span[data-p]')) { const st = Q.done.get(+e.dataset.p); e.className = st || ''; }
  if (v) { for (const e of $('qverses').querySelectorAll('.now')) e.classList.remove('now'); const li = $('q' + s + '-' + v); if (li) { li.classList.add('now'); if (scroll) li.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); } }
  const miss = [...Q.done.values()].filter(x => x === 'miss').length;
  $('qscore').textContent = Q.hide ? `${Q.done.size - miss} words matched, ${miss} to check` : '';
  $('qnext').hidden = !Q.hide;
}
function begin(s, v) { Q.done.clear(); Q.cursor = Q.finder.first.get(s + ':' + v); if (s !== Q.surah) { Q.surah = s; store.set('q-surah', s); $('qsurah').value = s; page(); } paint(s, v, true); qsay(`${Q.name(s, v)}. Press Start listening and recite from here.`); }
$('qmic').onclick = () => $('mic').click();
$('qget').onclick = () => { trouble(); getQuran(); };
$('qsurah').onchange = e => { Q.surah = +e.target.value; store.set('q-surah', Q.surah); Q.cursor = Q.hide ? Q.finder.first.get(Q.surah + ':1') : null; Q.done.clear(); page(); $('q' + Q.surah + '-1').scrollIntoView({ block: 'nearest' }); };
$('qmarks').onchange = e => { const [s, v] = e.target.value.split(':'); if (v) begin(+s, +v); e.target.value = ''; };
$('qhide').onchange = e => { Q.hide = e.target.checked; Q.done.clear(); if (Q.hide && (Q.cursor == null || Q.finder.at[Q.cursor]?.[0] !== Q.surah)) Q.cursor = Q.finder.first.get(Q.surah + ':1'); const a = Q.cursor != null && Q.finder.at[Q.cursor]; if (a) paint(a[0], a[1], false); else paint(); };
$('qnext').onclick = () => { if (Q.cursor == null || !Q.finder.at[Q.cursor]) return; Q.done.set(Q.cursor, 'miss'); const [s, v] = Q.finder.at[Q.cursor++]; paint(s, v, true); };
$('qreset').onclick = () => { Q.done.clear(); Q.seen = []; $('qwhere').textContent = ''; Q.cursor = Q.hide ? Q.finder.first.get(Q.surah + ':1') : null; for (const e of $('qverses').querySelectorAll('.now')) e.classList.remove('now'); paint(); draw(); };
$('qshow').onchange = e => { $('show').value = e.target.value; $('show').onchange(); };
// Fallback: a QuranEnc Malayalam CSV file (columns: id, sura, aya, translation, ...)
$('qcsv').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const rowsIn = []; let row = [], cell = '', inq = false; const t = await f.text();
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (inq) { if (c === '"') { if (t[i + 1] === '"') { cell += c; i++; } else inq = false; } else cell += c; } else if (c === '"') inq = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rowsIn.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
  row.push(cell); rowsIn.push(row);
  let n = 0; for (const r of rowsIn) { const v = Q.get(+r[1], +r[2]); if (v && r[3]) { v.ml = r[3]; n++; } }
  if (n < 6000) return say('That file does not look like a complete QuranEnc CSV.');
  store.set('q-mlby', 'QuranEnc.com'); await DB.run('kv', 'readwrite', s => s.put(Q.surahs, 'quran')); surahs(); page(); say('Malayalam meanings added.');
};
