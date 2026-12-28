// Runs the speech and translation models on this device.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
env.allowLocalModels = false;

// Big downloads: if the connection drops, carry on from the same place instead of failing.
const plainFetch = self.fetch.bind(self), pause = ms => new Promise(r => setTimeout(r, ms));
async function connect(url, opts, from) {
  for (let i = 0; ; i++) {
    try {
      const headers = new Headers(opts?.headers); if (from) headers.set('Range', `bytes=${from}-`);
      const r = await plainFetch(url, { ...opts, headers });
      if (r.status >= 500 || r.status === 429) throw new Error('Server answered ' + r.status);
      return r;
    } catch (e) { if (i >= 5) throw e; postMessage({ type: 'retry' }); await pause(1000 * 2 ** i); }
  }
}
self.fetch = async (url, opts) => {
  const address = String(url?.url || url);
  if (!/\/resolve\/.*\.onnx(_data)?(\?|$)/.test(address)) return plainFetch(url, opts);
  const first = await connect(address, opts, 0); if (!first.ok || !first.body) return first;
  const total = +first.headers.get('content-length') || 0; let reader = first.body.getReader(), got = 0, drops = 0;
  const body = new ReadableStream({
    async pull(c) {
      for (;;) {
        try {
          const { done, value } = await reader.read();
          if (value) { got += value.length; drops = 0; c.enqueue(value); return; }
          if (done && (!total || got >= total)) { c.close(); return; }
          throw new Error('The connection closed early');
        } catch (e) {
          if (++drops > 8) { c.error(e); return; }
          postMessage({ type: 'retry' });
          try {
            const r = await connect(address, opts, got); let skip = r.status === 206 ? 0 : got; // server may resend from the start
            if (!r.ok) throw new Error('Server answered ' + r.status);
            reader = r.body.getReader();
            while (skip > 0) { const { done, value } = await reader.read(); if (done) throw new Error('The connection closed early'); if (value.length > skip) { const rest = value.subarray(skip); got += rest.length; skip = 0; c.enqueue(rest); return; } skip -= value.length; }
          } catch (x) { reader = { read: () => Promise.reject(x), cancel() {} }; await pause(500); } // counted as another drop above
        }
      }
    },
    cancel() { reader.cancel(); },
  });
  return new Response(body, { status: 200, headers: first.headers });
};

const SETS = {
  small: { speech: 'Xenova/whisper-base', text: ['Xenova/opus-mt-ar-en', 'Xenova/opus-mt-en-mul'] },
  quran: { speech: ['iqbalaesthetic/Basira', 'aaqibhabib/whisper-base-ar-quran-onnx', 'Xenova/whisper-base'], text: [] },
  better: { speech: 'Xenova/whisper-small', text: ['Xenova/nllb-200-distilled-600M'] },
};
let mode, listen, tr = [], reciteOpt = { language: 'arabic', task: 'transcribe', max_new_tokens: 160 };

async function load(m, safe) {
  try { env.backends.onnx.wasm.numThreads = safe || !self.crossOriginIsolated ? 1 : Math.min(4, Math.ceil((navigator.hardwareConcurrency || 2) / 2)); } catch {}
  mode = m;
  const set = SETS[m], names = [].concat(set.speech).slice(0, 1).concat(set.text), files = new Map();
  let last = 0;
  const get = async (task, name, i) => pipeline(task, name, {
    dtype: 'q8', device: 'wasm',
    progress_callback: p => {
      if (p.status !== 'progress') return;
      files.set(name + p.file, [p.loaded || 0, p.total || 0]);
      if (Date.now() - last < 200) return; last = Date.now();
      let loaded = 0, total = 0; for (const [a, b] of files.values()) { loaded += a; total += b; }
      postMessage({ type: 'progress', loaded, total, step: i + 1, steps: names.length });
    },
  });
  const options = [].concat(set.speech); // the later names are fallbacks
  for (const [i, name] of options.entries()) {
    try { listen = await get('automatic-speech-recognition', name, 0); break; } catch (e) { console.warn(name, e); files.clear(); if (i === options.length - 1) throw e; }
  }
  if (m === 'quran') { // some recitation models do not accept a language setting
    try { await listen(new Float32Array(16000), { ...reciteOpt, max_new_tokens: 4 }); } catch { reciteOpt = { max_new_tokens: 160 }; }
  }
  tr = [];
  for (let i = 0; i < set.text.length; i++) tr.push(await get('translation', set.text[i], i + 1));
}

// Translation models skip words in long text, so go sentence by sentence.
const sentences = t => t.split(/(?<=[.!?؟])\s+|\n+/).map(s => s.trim()).filter(Boolean);
async function each(text, fn) {
  const out = []; for (const s of sentences(text)) out.push((await fn(s))[0].translation_text.trim());
  return out.join(' ');
}
const opt = { max_new_tokens: 200, no_repeat_ngram_size: 4 };
// Fixed khutbah phrases that translation models often get wrong. Used when a whole sentence matches. Add your own here.
const KNOWN = {
  'السلام عليكم ورحمة الله وبركاته': ['Peace be upon you, and the mercy and blessings of Allah.', 'അല്ലാഹുവിന്റെ സമാധാനവും കാരുണ്യവും അനുഗ്രഹങ്ങളും നിങ്ങളിൽ ഉണ്ടാകട്ടെ.'],
  'الحمد لله رب العالمين': ['All praise is for Allah, Lord of all the worlds.', 'സർവ്വലോകങ്ങളുടെയും രക്ഷിതാവായ അല്ലാഹുവിന് സർവ്വസ്തുതിയും.'],
  'اما بعد': ['To proceed:', 'തുടർന്ന് പറയട്ടെ:'],
  'عباد الله': ['Servants of Allah,', 'അല്ലാഹുവിന്റെ ദാസന്മാരേ,'],
  'اتقوا الله': ['Be mindful of Allah.', 'അല്ലാഹുവിനെ സൂക്ഷിക്കുക.'],
  'لا اله الا الله': ['There is no god worthy of worship but Allah.', 'അല്ലാഹുവല്ലാതെ ആരാധനയ്ക്ക് അർഹനായി മറ്റാരുമില്ല.'],
};
const key = t => t.replace(/[\u064B-\u0652\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/[.,،:!؟?]/g, '').trim();
async function translate(id, ar, show) {
  const known = KNOWN[key(ar)];
  if (known) { postMessage({ type: 'part', id, lang: 'en', text: known[0] }); postMessage({ type: 'part', id, lang: 'ml', text: known[1] }); return; }
  if (mode === 'better' && show !== 'both') { // one language only: about half the translation work
    postMessage({ type: 'part', id, lang: show, text: await each(ar, s => tr[0](s, { src_lang: 'arb_Arab', tgt_lang: show === 'en' ? 'eng_Latn' : 'mal_Mlym', ...opt })) }); return;
  }
  const nllb = to => each(ar, s => tr[0](s, { src_lang: 'arb_Arab', tgt_lang: to, ...opt }));
  const en = mode === 'better' ? await nllb('eng_Latn') : await each(ar, s => tr[0](s, opt));
  postMessage({ type: 'part', id, lang: 'en', text: en });
  const ml = mode === 'better' ? await nllb('mal_Mlym') : await each(en, s => tr[1]('>>mal<< ' + s, opt));
  postMessage({ type: 'part', id, lang: 'ml', text: ml });
}

// The speech model invents these lines when it hears only noise or music.
const NOISE = /نانسي قنقر|اشتركوا? في القناة|ترجمة\s*(و|:)|شكرا على المشاهدة/;
async function job(d) {
  let ar = d.text;
  if (d.type === 'audio') {
    ar = (await listen(d.audio, { language: 'arabic', task: 'transcribe', max_new_tokens: 160, no_repeat_ngram_size: 5 })).text.trim();
    if (!/[\u0621-\u064A]/.test(ar) || NOISE.test(ar)) return;
  }
  postMessage({ type: 'arabic', id: d.id, text: ar });
  await translate(d.id, ar, d.show);
}

let line = Promise.resolve();
onmessage = ({ data: d }) => {
  line = line.then(async () => {
    if (d.type === 'load') {
      try { await load(d.mode, d.safe); postMessage({ type: 'ready' }); }
      catch (e) { console.error(e); postMessage({ type: 'failed', detail: String(e?.message || e).slice(0, 300), message: navigator.onLine ? 'The language files could not load.' : 'Some language files are missing. Connect to the internet and download again.' }); }
      return;
    }
    try {
      if (d.type === 'recite') postMessage({ type: 'recited', live: d.live, text: (await listen(d.audio, reciteOpt)).text.trim() });
      else await job(d);
    } catch (e) { console.error(e); postMessage({ type: 'error', id: d.id, live: d.live }); }
    postMessage({ type: 'done', id: d.id, live: d.live });
  });
};
