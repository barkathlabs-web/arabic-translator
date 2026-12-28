'use strict';
// Decides which models are in memory. Low-memory mode keeps only one at a time and lets them take turns.
const HOST = 'https://huggingface.co/';
const ONNX = ['encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx'];
const SPEECH = 'automatic-speech-recognition';
const MODES = {
  small: { mb: 300, parts: [{ kind: 'speech', task: SPEECH, repos: ['Xenova/whisper-base'] }, { kind: 'en', task: 'translation', repos: ['Xenova/opus-mt-ar-en'] }, { kind: 'ml', task: 'translation', repos: ['Xenova/opus-mt-en-mul'] }] },
  better: { mb: 1200, parts: [{ kind: 'speech', task: SPEECH, repos: ['Xenova/whisper-small'] }, { kind: 'nllb', task: 'translation', repos: ['Xenova/nllb-200-distilled-600M'] }] },
  quran: { mb: 102, parts: [{ kind: 'quran', task: SPEECH, repos: ['iqbalaesthetic/Basira', 'aaqibhabib/whisper-base-ar-quran-onnx', 'Xenova/whisper-base'] }] },
};
// Fixed khutbah phrases that translation models often get wrong. Used when a whole sentence matches. Add your own here.
const KNOWN = {
  'السلام عليكم ورحمة الله وبركاته': ['Peace be upon you, and the mercy and blessings of Allah.', 'അല്ലാഹുവിന്റെ സമാധാനവും കാരുണ്യവും അനുഗ്രഹങ്ങളും നിങ്ങളിൽ ഉണ്ടാകട്ടെ.'],
  'الحمد لله رب العالمين': ['All praise is for Allah, Lord of all the worlds.', 'സർവ്വലോകങ്ങളുടെയും രക്ഷിതാവായ അല്ലാഹുവിന് സർവ്വസ്തുതിയും.'],
  'اما بعد': ['To proceed:', 'തുടർന്ന് പറയട്ടെ:'],
  'عباد الله': ['Servants of Allah,', 'അല്ലാഹുവിന്റെ ദാസന്മാരേ,'],
  'اتقوا الله': ['Be mindful of Allah.', 'അല്ലാഹുവിനെ സൂക്ഷിക്കുക.'],
  'لا اله الا الله': ['There is no god worthy of worship but Allah.', 'അല്ലാഹുവല്ലാതെ ആരാധനയ്ക്ക് അർഹനായി മറ്റാരുമില്ല.'],
};
const phraseKey = t => t.replace(/[\u064B-\u0652\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/[.,،:!؟?]/g, '').trim();
// The speech model invents these lines when it hears only noise or music.
const NOISE = /نانسي قنقر|اشتركوا? في القناة|ترجمة\s*(و|:)|شكرا على المشاهدة/;

class Engine { // used like a Worker: postMessage, onmessage, terminate
  constructor(saver) { this.saver = saver; this.slots = {}; this.dead = false; }
  emit(d) { if (!this.dead) this.onmessage?.({ data: d }); }
  terminate() { this.dead = true; for (const s of Object.values(this.slots)) this.stop(s); this.dl?.terminate(); }
  postMessage(d) { if (d.type === 'load') this.load(d); else this.job(d); }

  /* one request, one answer */
  ask(w, msg, transfer, other) {
    return new Promise((ok, no) => {
      w.onmessage = ({ data: d }) => { if (d.type === 'ok' || d.type === 'result') ok(d.text); else if (d.type === 'bad') no(Object.assign(new Error(d.detail), { absent: d.absent })); else other?.(d); };
      w.onerror = e => { e.preventDefault?.(); no(new Error(e.message || 'background worker did not start')); };
      w.postMessage(msg, transfer || []);
    });
  }
  async load({ mode, safe, done }) {
    this.mode = mode; this.safe = safe; const m = MODES[mode];
    for (const p of m.parts) this.slots[p.kind] = { ...p, repo: store.get('repo-' + p.kind, p.repos[0]), q: [], w: null, up: false, busy: false };
    const list = Object.values(this.slots);
    try {
      if (!done) {
        let before = 0;
        for (const s of list) for (const repo of s.repos) {
          try {
            this.dl = new Worker('worker.js', { type: 'module' }); let here = 0;
            await this.ask(this.dl, { type: 'download', urls: ONNX.map(f => `${HOST}${repo}/resolve/main/onnx/${f}`) }, null, d => {
              if (d.type === 'bytes') { here = d.sum; this.emit({ type: 'progress', loaded: before + here, total: m.mb * 1e6 }); } else this.emit(d);
            });
            before += here; s.repo = repo; store.set('repo-' + s.kind, repo); break;
          } catch (e) { if (!e.absent || repo === s.repos.at(-1)) throw e; } finally { this.dl?.terminate(); }
        }
      }
      // First time: open each model once, which also saves its small settings files for offline use.
      if (!done || !this.saver) for (const [i, s] of list.entries()) {
        this.emit({ type: 'preparing', n: i + 1, of: list.length }); await this.start(s);
        if (this.saver) { this.stop(s); await new Promise(r => setTimeout(r, 400)); } // let the browser free the memory
      }
      if (this.dead) return;
      this.live = true; this.emit({ type: 'ready' }); this.pump();
    } catch (e) { console.error(e); this.fail(e); }
  }
  fail(e) {
    if (this.dead) return;
    this.emit({ type: 'failed', detail: e.message, message: navigator.onLine ? 'The language files could not load.' : 'Some language files are missing. Connect to the internet and download again.' });
  }
  async start(s) {
    if (s.up) return;
    const w = s.w = new Worker('worker.js', { type: 'module' });
    await this.ask(w, { type: 'load', task: s.task, repo: s.repo, kind: s.kind, safe: this.safe, saver: this.saver });
    if (s.w === w) s.up = true;
  }
  stop(s) { s.w?.terminate(); s.w = null; s.up = false; }
  warm() { if (this.saver && this.live && !this.switching && !Object.values(this.slots).some(s => s.up)) this.turn(Object.values(this.slots)[0]); }
  sleep() { if (this.saver && this.live && !this.switching && !Object.values(this.slots).some(s => s.busy || s.q.length)) for (const s of Object.values(this.slots)) this.stop(s); }

  /* work */
  add(kind, x) { this.slots[kind].q.push(x); this.pump(); }
  pump() {
    if (!this.live || this.dead) return;
    const list = Object.values(this.slots);
    if (!this.saver) { for (const s of list) if (s.up && !s.busy && s.q.length) this.work(s); return; }
    if (this.switching) return;
    const cur = list.find(s => s.up);
    if (cur?.busy) return;
    if (cur?.q.length) return void this.work(cur);
    const next = list.find(s => s.q.length); if (next) this.turn(next);
  }
  async turn(next) {
    this.switching = true;
    for (const s of Object.values(this.slots)) if (s !== next) this.stop(s);
    try { await this.start(next); } catch (e) { return this.fail(e); } finally { this.switching = false; }
    this.pump();
  }
  async work(s) {
    s.busy = true; const x = s.q.shift(); let text, bad;
    try { text = await this.ask(s.w, { type: 'run', ...x.input }, x.input.audio && [x.input.audio.buffer]); } catch (e) { bad = e; }
    s.busy = false; if (this.dead) return;
    try { x.then(text, bad); } finally { this.pump(); }
  }
  job(d) {
    const end = () => this.emit({ type: 'done', id: d.id, live: d.live }), oops = () => { this.emit({ type: 'error', id: d.id, live: d.live }); end(); };
    if (d.type === 'recite') return this.add('quran', { input: { audio: d.audio }, then: (t, bad) => { if (bad) return oops(); this.emit({ type: 'recited', live: d.live, text: t }); end(); } });
    const part = (lang, text) => this.emit({ type: 'part', id: d.id, lang, text });
    const translate = ar => {
      this.emit({ type: 'arabic', id: d.id, text: ar });
      const known = KNOWN[phraseKey(ar)]; if (known) { part('en', known[0]); part('ml', known[1]); return end(); }
      if (this.slots.nllb) {
        const want = d.show === 'both' ? ['en', 'ml'] : [d.show]; let left = want.length, failed = false;
        for (const l of want) this.add('nllb', { input: { text: ar, to: l }, then: (t, bad) => { if (bad) failed = true; else part(l, t); if (!--left) failed ? oops() : end(); } });
      } else this.add('en', { input: { text: ar }, then: (en, bad) => {
        if (bad) return oops(); part('en', en); if (d.show === 'en') return end();
        this.add('ml', { input: { text: en }, then: (ml, bad2) => { if (bad2) return oops(); part('ml', ml); end(); } });
      } });
    };
    if (d.type === 'text') return translate(d.text);
    this.add('speech', { input: { audio: d.audio }, then: (t, bad) => { if (bad) return end(); if (!/[\u0621-\u064A]/.test(t) || NOISE.test(t)) return end(); translate(t); } });
  }
}
