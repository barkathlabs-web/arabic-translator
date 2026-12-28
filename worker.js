// One worker = one job: either downloading files, or running one model. Small jobs keep memory low.
const STORE = 'language-files', PART = 4 * 1024 * 1024;
const plainFetch = self.fetch.bind(self), pause = ms => new Promise(r => setTimeout(r, ms));

/* ---- downloading in 4 MB pieces, each saved at once, so nothing is lost if the page closes ---- */
async function piece(url, from) { // returns { status, data }
  for (let i = 0; ; i++) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 120000);
    try {
      const r = await plainFetch(url, { signal: stop.signal, headers: { Range: `bytes=${from}-${from + PART - 1}` } });
      if (r.status >= 500 || r.status === 429) throw new Error('Server answered ' + r.status);
      if (r.status !== 206) return { status: r.status, r };
      const data = await r.arrayBuffer(), want = +r.headers.get('content-length') || 0, all = +(r.headers.get('content-range') || '').split('/')[1] || 0;
      if ((want && data.byteLength !== want) || (all && data.byteLength !== Math.min(PART, all - from))) throw new Error('The connection closed early');
      return { status: 206, data };
    } catch (e) { if (i >= 7) throw e; postMessage({ type: 'retry' }); await pause(Math.min(15000, 1000 * 2 ** i)); }
    finally { clearTimeout(timer); }
  }
}
async function save(url, tell) {
  const c = await caches.open(STORE), done = await c.match(url + '?done');
  if (done) return tell((await done.json()).size);
  const whole = await caches.match(url); if (whole) return tell(+whole.headers.get('content-length') || 0); // from an earlier version
  let size = 0;
  for (let n = 0; ; n++) {
    const key = url + '?part=' + n, hit = await c.match(key); let got;
    if (hit) got = +hit.headers.get('x-size');
    else {
      const p = await piece(url, n * PART);
      if (p.status === 416) got = 0;
      else if (p.status === 200) { if (n) throw new Error('The server cannot continue a download'); await c.put(url, p.r); return tell(0); }
      else if (p.status !== 206) { const e = new Error(`Server answered ${p.status} for ${url.split('/').slice(3, 5).join('/')}`); e.absent = p.status === 404 || p.status === 401; throw e; }
      else { got = p.data.byteLength; await c.put(key, new Response(p.data, { headers: { 'x-size': got } })); }
    }
    size += got; tell(got);
    if (got < PART) { await c.put(url + '?done', new Response(JSON.stringify({ size, parts: got ? n + 1 : n }))); return; }
  }
}

/* ---- the model library asks for files here: saved copy first, internet second ---- */
self.fetch = async (url, opts) => {
  const address = String(url?.url || url);
  if (!address.includes('/resolve/') || (opts?.method || 'GET') !== 'GET') return plainFetch(url, opts);
  const c = await caches.open(STORE), done = await c.match(address + '?done');
  if (done) {
    const { size, parts } = await done.json(); let n = 0;
    return new Response(new ReadableStream({
      async pull(s) {
        if (n >= parts) return s.close();
        const p = await c.match(address + '?part=' + n++); if (!p) return s.error(new Error('A saved piece is missing'));
        s.enqueue(new Uint8Array(await p.arrayBuffer()));
      },
    }, { highWaterMark: 0 }), { status: 200, headers: { 'content-length': size, 'content-type': 'application/octet-stream' } });
  }
  const hit = await caches.match(address); if (hit?.ok) return hit;
  for (let i = 0; ; i++) {
    try { const r = await plainFetch(url, opts); if (r.status < 500) await c.put(address, r.clone()); return r; }
    catch (e) { if (hit) return hit; if (i >= 3 || !navigator.onLine) throw e; await pause(1000 * 2 ** i); }
  }
};

/* ---- running one model ---- */
let run;
async function load({ task, repo, kind, safe, saver }) {
  const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');
  env.allowLocalModels = false; env.useBrowserCache = false; // saving is done above
  try { env.backends.onnx.wasm.numThreads = safe || !self.crossOriginIsolated ? 1 : Math.min(4, Math.ceil((navigator.hardwareConcurrency || 2) / 2)); } catch {}
  const options = { dtype: 'q8', device: 'wasm' };
  if (saver && !safe) options.session_options = { enableCpuMemArena: false, enableMemPattern: false, extra: { session: { disable_prepacking: '1' } } };
  const model = await pipeline(task, repo, options);
  if (task.startsWith('auto')) {
    let o = { language: 'arabic', task: 'transcribe', max_new_tokens: 160 };
    if (kind === 'quran') { try { await model(new Float32Array(16000), { ...o, max_new_tokens: 4 }); } catch { o = { max_new_tokens: 160 }; } } // some recitation models take no language
    else o.no_repeat_ngram_size = 5;
    run = async x => (await model(x.audio, o)).text.trim();
  } else {
    const o = { max_new_tokens: 200, no_repeat_ngram_size: 4 };
    // Translation models skip words in long text, so go sentence by sentence.
    run = async x => {
      const out = [];
      for (const s of x.text.split(/(?<=[.!?؟])\s+|\n+/).map(s => s.trim()).filter(Boolean)) {
        const r = kind === 'ml' ? await model('>>mal<< ' + s, o) : kind === 'nllb' ? await model(s, { src_lang: 'arb_Arab', tgt_lang: x.to === 'en' ? 'eng_Latn' : 'mal_Mlym', ...o }) : await model(s, o);
        out.push(r[0].translation_text.trim());
      }
      return out.join(' ');
    };
  }
}
onmessage = async ({ data: d }) => {
  try {
    if (d.type === 'download') { let sent = 0, sum = 0; for (const u of d.urls) await save(u, n => { sum += n; if (Date.now() - sent > 150) { sent = Date.now(); postMessage({ type: 'bytes', sum }); } }); postMessage({ type: 'ok' }); }
    else if (d.type === 'load') { await load(d); postMessage({ type: 'ok' }); }
    else postMessage({ type: 'result', text: await run(d) });
  } catch (e) { console.error(e); postMessage({ type: 'bad', detail: String(e?.message || e).slice(0, 300), absent: !!e?.absent }); }
};
