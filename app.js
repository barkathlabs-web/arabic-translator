'use strict';
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('aot-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('aot-' + k, JSON.stringify(v)); } catch {} },
};
let rows = store.get('rows', []).filter(r => r.en || r.ml);
let worker = null, ready = false, loading = false, mode = store.get('mode', null);
let audio = null, muted = false, nextId = Date.now(), waiting = 0;
let tab = store.get('tab', 'translate');
const canListen = () => tab === 'quran' ? Q.ready : ready;
const say = t => { $('status').textContent = t; };

/* ---- published meaning for Qur'an verses heard inside a talk ---- */
function means(v) { const f = document.createDocumentFragment(); for (const l of ['en', 'ml']) if (($('show').value === 'both' || $('show').value === l) && v[l]) { const e = document.createElement('p'); e.lang = l; e.textContent = v[l]; f.append(e); } return f; }
function published(r) {
  if (!Q.finder) return null;
  if (r.q === undefined) { const m = Q.finder.find(r.ar, { min: 5 }); r.q = m && m.dense >= 0.75 ? Q.finder.verses(m).slice(0, 4) : null; }
  if (!r.q) return null;
  const d = document.createElement('div'); d.className = 'verse';
  const h = document.createElement('b'); h.textContent = 'Qur’an ' + r.q.map(([s, v]) => Q.name(s, v)).join(', ') + ' (published meaning)'; d.append(h);
  for (const [s, v] of r.q) d.append(means(Q.get(s, v))); return d;
}

/* ---- screen ---- */
// Lines that introduce a verse or hadith get a warning, because a machine translation of those is not reliable.
const plain = t => t.replace(/[\u064B-\u0652\u0670]/g, '').replace(/[أإآ]/g, 'ا');
const isQuote = t => /(قال|يقول|قوله|وقوله)\s+(الله|تعالى|سبحانه|عز وجل|ربنا|رسول الله|النبي)|اعوذ بالله|صدق الله/.test(plain(t));
function draw() {
  $('rows').replaceChildren(...[...rows].reverse().map(r => {
    const li = document.createElement('li');
    const p = (text, lang) => { const e = document.createElement('p'); e.textContent = text || ''; e.lang = lang; if (lang === 'ar') { e.dir = 'rtl'; e.className = 'ar'; } li.append(e); };
    p(r.ar, 'ar');
    const vs = published(r);
    li.classList.toggle('quote', !vs && isQuote(r.ar));
    if ($('show').value !== 'ml') p(r.en || r.err || (r.done ? '' : 'Translating…'), 'en');
    if ($('show').value !== 'en') p(r.ml || (r.err || r.done ? '' : '…'), 'ml');
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Delete';
    b.onclick = () => { rows = rows.filter(x => x !== r); draw(); };
    li.append(b); if (vs) li.append(vs); return li;
  }));
  const f = $('feed'), low = f.scrollHeight - f.scrollTop - f.clientHeight < 80;
  if (tab === 'quran') f.replaceChildren(...Q.seen.map(k => { const [s, n] = k.split(':'), v = Q.get(+s, +n), d = document.createElement('div'); const a = document.createElement('p'); a.className = 'q'; a.lang = 'ar'; a.dir = 'rtl'; a.textContent = v.t; d.append(a, means(v)); const c = document.createElement('small'); c.textContent = Q.name(+s, +n); d.append(c); return d; }));
  else f.replaceChildren(...rows.slice(-40).map(r => {
    const d = document.createElement('div');
    for (const [l, t] of [['en', r.en], ['ml', r.ml]]) if ($('show').value !== (l === 'en' ? 'ml' : 'en') && t) { const e = document.createElement('p'); e.lang = l; e.textContent = t; d.append(e); }
    const vs = published(r); if (vs) d.append(vs); else if (d.firstChild) d.classList.toggle('quote', isQuote(r.ar));
    return d;
  }));
  if (low) f.scrollTop = f.scrollHeight;
  const last = rows.at(-1) || {};
  if (tab !== 'quran') $('heard').textContent = last.ar || '';
  $('bigEn').textContent = last.en || ''; $('bigMl').textContent = last.ml || '';
  $('stage').className = $('show').value === 'both' ? '' : 'one';
  document.querySelector('.e').hidden = $('show').value === 'ml';
  document.querySelector('.m').hidden = $('show').value === 'en';
  document.documentElement.style.setProperty('--size', $('size').value);
  $('copy').disabled = $('save').disabled = $('clear').disabled = !rows.length;
  store.set('rows', rows.slice(-300));
}
function controls() {
  $('mic').disabled = $('file').disabled = !canListen(); $('go').disabled = !ready;
  $('fileBox').classList.toggle('off', !canListen());
  $('mic').textContent = audio ? 'Stop' : 'Start listening';
  $('mic').classList.toggle('on', !!audio);
  $('qmic').disabled = !Q.ready; $('qmic').textContent = audio ? 'Stop' : 'Listen';
}
const idle = () => say(tab === 'quran' ? (!Q.ready ? 'Download the Qur’an below to begin.' : audio ? 'Listening. Recite, or play a recitation nearby.' : 'Ready. Recite any verse to find and follow it.') : !ready ? (loading ? 'Loading language files…' : 'Choose a download below to begin.') : audio ? 'Listening for Arabic.' : 'Ready. This works without internet.');
const busy = () => { if (tab === 'quran') return; $('late').textContent = waiting > 3 ? 'Running behind the speaker' : ''; if (waiting > 0) say(waiting > 1 ? `Translating, ${waiting} parts waiting.` : 'Translating…'); else idle(); };

/* ---- language files and worker ---- */
const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
let saver = store.get('saver', phone || (navigator.deviceMemory || 8) <= 4); // one model in memory at a time
let problem = '';
function trouble(where, detail) { // shown under the message, so it can be sent to whoever maintains the app
  problem = detail ? `${where}: ${detail}\n${navigator.userAgent}\nOnline: ${navigator.onLine}, multi-core: ${self.crossOriginIsolated}, low-memory mode: ${saver}, memory: ${navigator.deviceMemory || '?'} GB` : '';
  $('problem').hidden = !problem; $('ptext').textContent = problem;
}
$('pcopy').onclick = () => navigator.clipboard.writeText(problem).then(() => say('Error details copied.'), () => {});
async function room(mb) { // enough free storage?
  const e = await navigator.storage?.estimate?.().catch(() => null); if (!e?.quota) return true;
  return (e.quota - e.usage) / 1e6 > mb;
}
async function choose(m) {
  if (loading) return;
  if (m === 'better' && phone && !confirm('Better needs a computer. On a phone it will probably close the page. Download it anyway?')) return;
  if (store.get('done', null) !== m && !await room(m === 'better' ? 1300 : 350)) return say(`There is not enough free space. This needs about ${m === 'better' ? '1.3 GB' : '350 MB'}. A private or incognito window also has too little.`);
  load(m);
}
function load(m, safe) {
  if (loading) return;
  trouble(); store.set('opening', m);
  loading = true; ready = false; mode = m; controls();
  const first = store.get('done', null) !== m;
  $('setup').hidden = !first; $('opts').hidden = true; $('prog').hidden = false;
  if (tab === 'translate') say(first ? 'Downloading language files. Keep this page open.' : 'Loading language files from this device…');
  worker?.terminate(); waiting = 0;
  worker = new Engine(saver); let awake = null; navigator.wakeLock?.request('screen').then(l => { if (loading) awake = l; else l.release(); }, () => {});
  worker.onmessage = ({ data: d }) => {
    if (d.type === 'progress') {
      $('bar').value = d.total ? 100 * d.loaded / d.total : 0;
      $('bar').value = Math.min(99, $('bar').value);
      $('progText').textContent = `${Math.round(d.loaded / 1e6)} of about ${Math.round(d.total / 1e6)} MB saved. You can continue later if this stops.`;
    } else if (d.type === 'preparing') {
      $('bar').value = 100 * (d.n - 1) / d.of; $('progText').textContent = `Download finished. Preparing part ${d.n} of ${d.of}…`;
    } else if (d.type === 'ready') {
      awake?.release();
      loading = false; ready = true; store.set('opening', null); store.set('mode', m); store.set('done', m);
      $('setup').hidden = true; controls(); if (tab === 'translate') idle();
      navigator.storage?.persist?.().catch(() => {});
    } else if (d.type === 'failed') failed(d.message, d.detail, m, safe);
    else if (d.type === 'retry') $('progText').textContent = 'Connection dropped. Trying again…';
    else if (d.type === 'arabic') { rows.push({ id: d.id, ar: d.text, en: '', ml: '' }); draw(); }
    else if (d.type === 'part') { const r = rows.find(r => r.id === d.id); if (r) { r[d.lang] = d.text; draw(); } }
    else if (d.type === 'error') { const r = rows.find(r => r.id === d.id); if (r) { r.err = 'Could not translate this.'; draw(); } }
    else if (d.type === 'done') { waiting--; const r = rows.find(r => r.id === d.id); if (r) { r.done = true; draw(); } busy(); }
  };
  worker.postMessage({ type: 'load', mode: m, safe, done: !first });
}
function failed(msg, detail, m, safe) {
  store.set('opening', null); loading = false;
  if (!safe && navigator.onLine) { worker?.terminate(); worker = null; return load(m, true); } // once more, in the simplest mode; finished files are kept
  trouble('Translate, ' + m, detail); ready = false; worker?.terminate(); worker = null; if (tab !== 'quran') stopMic();
  controls(); setup(); if (tab === 'translate') say(msg);
}
$('saver').onchange = e => { saver = e.target.checked; store.set('saver', saver); };
function setup() { $('saver').checked = saver; $('setup').hidden = false; $('opts').hidden = false; $('prog').hidden = true; }
$('opts').onclick = e => { const m = e.target.dataset.m; if (m) choose(m); };
$('change').onclick = () => { if (!loading) { setup(); scrollTo(0, 0); } };
function send(msg, transfer) { waiting++; busy(); worker.postMessage({ ...msg, id: nextId++, show: $('show').value }, transfer || []); }

/* ---- cutting sound into phrases: 16 kHz mono in, one Float32Array per phrase out ---- */
class Phrases {
  constructor(emit) { this.emit = emit; this.max = 600; this.past = []; this.floor = 0.002; this.n = 0; this.pre = []; this.reset(); }
  reset() { this.buf = []; this.voice = 0; this.quiet = 0; this.sent = 0; }
  push(frame) { // 480 samples = 30 ms
    let s = 0; for (const v of frame) s += v * v;
    const rms = Math.sqrt(s / frame.length), loud = rms > Math.max(0.003, this.floor * 2.2);
    // Background level = the quietest tenth of the last 9 s, so long speech without pauses and hall echo still work.
    this.past.push(rms); if (this.past.length > 300) this.past.shift();
    if (++this.n % 10 === 0 && this.past.length > 60) this.floor = [...this.past].sort((a, b) => a - b)[this.past.length / 10 | 0];
    if (!this.buf.length) {
      this.pre.push(frame); if (this.pre.length > 10) this.pre.shift();
      if (!loud) return rms;
      this.buf = this.pre; this.pre = []; this.voice = 1; this.quiet = 0; return rms;
    }
    this.buf.push(frame);
    if (loud) { this.voice++; this.quiet = 0; } else this.quiet++;
    const n = this.buf.length; // after 8 s even a tiny gap ends the phrase, so captions keep coming
    if (this.quiet > 22 || (n > 266 && this.quiet > 6) || n > this.max) this.flush();
    return rms;
  }
  flush() {
    if (this.voice > 8) {
      this.emit(this.sound());
    }
    this.reset();
  }
  sound() { const out = new Float32Array(this.buf.length * 480); this.buf.forEach((f, i) => out.set(f, i * 480)); return out; }
}
const toWorker = a => tab === 'quran' ? quranAudio(a) : send({ type: 'audio', audio: a }, [a.buffer]);
function phrases() { const c = new Phrases(toWorker); if (tab === 'quran') c.max = 400; return c; }

/* ---- microphone ---- */
const Mic = { // one microphone shared by listening and recording
  stream: null, users: 0,
  async open() { this.users++; try { return await (this.p ||= navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } })); } catch (e) { this.users--; this.p = null; throw e; } },
  async close() { if (--this.users > 0) return; const p = this.p; this.p = null; this.users = 0; (await p)?.getTracks().forEach(t => t.stop()); },
};
const micError = e => e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this site in your browser settings.' : e.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone could not start.';
async function startMic() {
  if (audio) return;
  let stream, ctx;
  (tab === 'quran' ? Q.worker : worker)?.warm();
  try {
    stream = await Mic.open();
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule('recorder.js'); await ctx.resume();
    const node = new AudioWorkletNode(ctx, 'recorder', { numberOfOutputs: 0 });
    const cut = phrases();
    node.port.onmessage = e => {
      if (muted) return;
      $('lvl').firstElementChild.style.width = Math.min(100, cut.push(e.data) * 500) + '%'; if (tab === 'quran') quranLive(cut);
    };
    ctx.createMediaStreamSource(stream).connect(node);
    audio = { stream, ctx, cut };
    try { audio.wake = await navigator.wakeLock?.request('screen'); } catch {}
    controls(); if (tab === 'quran') idle(); else busy();
  } catch (e) {
    if (stream) Mic.close(); ctx?.close(); audio = null; controls();
    say(micError(e));
  }
}
function stopMic() {
  if (!audio) return;
  const a = audio; audio = null; Mic.close(); a.ctx.close(); a.wake?.release?.();
  if (canListen()) a.cut.flush();
  $('lvl').firstElementChild.style.width = 0; controls(); if (canListen()) { if (tab === 'quran') idle(); else busy(); }
}
let starting = false; // ignores a second click while the microphone is opening
$('mic').onclick = async () => { if (starting) return; if (audio) return stopMic(); starting = true; const t = tab; try { await startMic(); } finally { starting = false; } if (audio && tab !== t) stopMic(); };

/* ---- audio or video file ---- */
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) readFile(f); };
async function readFile(f) {
  say('Reading the file…');
  try {
    const ctx = new OfflineAudioContext(1, 1, 16000), snd = await ctx.decodeAudioData(await f.arrayBuffer());
    const mono = new Float32Array(snd.length);
    for (let c = 0; c < snd.numberOfChannels; c++) snd.getChannelData(c).forEach((v, i) => { mono[i] += v / snd.numberOfChannels; });
    let any = false; const cut = phrases(), emit = cut.emit; cut.emit = a => { any = true; emit(a); };
    if (tab === 'quran' && !Q.hide) { Q.cursor = null; Q.done.clear(); }
    for (let i = 0; i + 480 <= mono.length; i += 480) cut.push(mono.slice(i, i + 480));
    cut.flush();
    if (!any) say('No speech was found in that file.');
  } catch { say('That file could not be read. Try MP3, WAV or MP4.'); }
}

/* ---- reading aloud, only when the device has the voice; the mic is muted meanwhile ---- */
function voices() {
  const v = speechSynthesis.getVoices(), local = l => v.find(x => x.lang.toLowerCase().startsWith(l) && x.localService);
  for (const [b, l, t] of [['sayEn', 'en', 'bigEn'], ['sayMl', 'ml', 'bigMl']]) {
    const voice = local(l); $(b).hidden = !voice;
    $(b).onclick = () => {
      const u = new SpeechSynthesisUtterance($(t).textContent); u.voice = voice; u.lang = voice.lang;
      u.onstart = () => { muted = true; audio?.cut.flush(); }; u.onend = u.onerror = () => { muted = false; };
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    };
  }
}
if ('speechSynthesis' in window) { voices(); speechSynthesis.onvoiceschanged = voices; }

/* ---- mosque view: black, silent, large text only ---- */
$('mosque').onclick = () => { document.body.classList.add('quiet'); $('feed').scrollTop = 1e9; document.documentElement.requestFullscreen?.().catch(() => {}); };
$('exit').onclick = () => { document.body.classList.remove('quiet'); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
document.addEventListener('visibilitychange', async () => { if (!document.hidden && audio) try { audio.wake = await navigator.wakeLock?.request('screen'); } catch {} });

/* ---- tools ---- */
const text = () => rows.map(r => `Arabic: ${r.ar}\nEnglish: ${r.en}\nMalayalam: ${r.ml}`).join('\n\n');
$('copy').onclick = () => navigator.clipboard.writeText(text()).then(() => say('Copied.'), () => say('Copying was blocked.'));
$('save').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text()], { type: 'text/plain' })); a.download = 'arabic-translation.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$('clear').onclick = () => { if (confirm('Clear the whole conversation?')) { rows = []; draw(); } };
$('type').onsubmit = e => { e.preventDefault(); const t = $('draft').value.trim(); if (t && ready) { send({ type: 'text', text: t }); $('draft').value = ''; } };
for (const k of ['show', 'size']) { $(k).value = store.get(k, $(k).value); $(k).onchange = () => { store.set(k, $(k).value); $('qshow').value = $('show').value; draw(); if (Q.surahs) page(); }; }

/* ---- reset: removes this app's own data only, never that of other apps on the same address ---- */
$('reset').onclick = async () => {
  if (!confirm('Delete this app’s downloads, saved text, bookmarks and recordings? Other apps are not affected.')) return;
  worker?.terminate(); Q.worker?.terminate(); if (Rec.now) recStop(); stopMic(); say('Resetting…');
  try { (await DB.p)?.close(); } catch {}
  await new Promise(r => { const d = indexedDB.deleteDatabase('aot'); d.onsuccess = d.onerror = d.onblocked = r; });
  for (const k of await caches.keys()) if (k.startsWith('aot-') || k === 'language-files') await caches.delete(k);
  for (const k of Object.keys(localStorage)) if (k.startsWith('aot-')) localStorage.removeItem(k);
  sessionStorage.removeItem('aot-reloaded');
  await (await navigator.serviceWorker?.getRegistration())?.unregister();
  location.reload();
};

/* ---- tabs ---- */
function go(t) {
  if (t !== tab && audio) stopMic();
  tab = t; store.set('tab', t);
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', b.dataset.t === t ? 'page' : 'false');
  for (const x of ['translate', 'quran', 'recordings']) $('tab-' + x).hidden = x !== t;
  $('heard').textContent = ''; $('listenbox').hidden = t === 'recordings'; $('mosque').hidden = $('fileBox').hidden = $('mic').hidden = $('lvl').hidden = t === 'recordings';
  controls(); draw();
  if (t === 'recordings') { recs(); say(Rec.now ? 'Recording.' : 'Press Record to save sound on this device.'); }
  else if (waiting > 0 && t === 'translate') busy(); else idle();
  if (t === 'quran') worker?.sleep(); else Q.worker?.sleep(); // low-memory mode: free the other tab's model
  if (t === 'quran') { qui(); if (Q.surahs && !Q.ready && !Q.loading && store.get('q-done', 0)) qmodel(); }
}
document.querySelector('nav').onclick = e => { if (e.target.dataset.t) go(e.target.dataset.t); };

/* ---- installing the app icon (separate from the language downloads) ---- */
let ask = null;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; });
addEventListener('appinstalled', () => { $('install').hidden = true; say('Installed. Open it from your home screen or apps list.'); });
$('install').onclick = async () => {
  if (ask) { const a = ask; ask = null; a.prompt(); await a.userChoice.catch(() => {}); return; }
  const u = navigator.userAgent;
  say(/iPhone|iPad/.test(u) ? 'In Safari, tap Share, then Add to Home Screen. Then download the languages inside the installed app.' : /Android/.test(u) ? 'Open this link in Chrome, tap the three-dot menu, then Add to home screen.' : 'In Chrome or Edge, use the install icon at the right of the address bar, or the browser menu.');
};
async function missing() { // names files that were not uploaded
  const need = ['app.js', 'quran.js', 'record.js', 'engine.js', 'worker.js', 'recorder.js', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
  const bad = await Promise.all(need.map(f => fetch(f, { method: 'HEAD', cache: 'no-store' }).then(r => r.ok ? '' : f, () => '')));
  return bad.filter(Boolean);
}
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timed out')), ms))]);

/* ---- start: the service worker keeps the app offline and lets it use all processor cores ---- */
addEventListener('DOMContentLoaded', async () => { // the other scripts are ready by then
  $('qshow').value = $('show').value;
  const crashed = store.get('opening', null) || store.get('q-opening', null); store.set('opening', null); store.set('q-opening', null);
  const again = crashed && saver; if (crashed && !saver) { saver = true; store.set('saver', true); }
  try { if (await loadText()) { surahs(); page(); } } catch {}
  go(tab);
  $('install').hidden = !!installed();
  if (!('serviceWorker' in navigator)) { say('Open this page from its https link in Chrome, Edge or Safari, in a normal window. It cannot run by opening the file directly.'); return; }
  try {
    await navigator.serviceWorker.register('sw.js'); await within(navigator.serviceWorker.ready, 15000);
    if (!navigator.serviceWorker.controller) await Promise.race([new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })), new Promise(r => setTimeout(r, 3000))]);
    const webkit = /iPhone|iPad|iPod/.test(navigator.userAgent) || !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent);
    if (!webkit && !self.crossOriginIsolated && !sessionStorage.getItem('aot-reloaded')) { sessionStorage.setItem('aot-reloaded', '1'); location.reload(); return; }
  } catch (e) { trouble('Offline setup', e.message); }
  if (crashed) setup(); // never repeat a load that closed the page
  else if (mode && store.get('done', null) === mode) load(mode);
  else setup();
  if (tab !== 'recordings') idle();
  if (crashed) say(!again ? 'The page ran out of memory last time, so low-memory mode is now on. Choose the download again. Finished parts are kept.' : crashed === 'better' ? 'This device could not hold Better. Choose Small.' : 'Setup stopped before it finished. Choose the download again to continue. If it stops again while preparing, this device has too little memory.');
  if (navigator.onLine) { const bad = await missing(); if (bad.length) { say('These files are missing on GitHub: ' + bad.join(', ') + '. Upload them next to index.html.'); trouble('Missing files', bad.join(', ')); } }
});
