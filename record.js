'use strict';
// Recordings tab: sound is saved in pieces every few seconds, so a crash loses almost nothing.
const Rec = { now: null, urls: [] };
async function recStart() {
  let stream; try { stream = await Mic.open(); } catch (e) { return say(micError(e)); }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => window.MediaRecorder?.isTypeSupported(t));
  if (!type) { Mic.close(); return say('This browser cannot record sound.'); }
  const meta = { id: Date.now(), type, ms: 0, name: new Date().toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) };
  const r = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 48000 }); let n = 0, saved = Promise.resolve(), bad = false;
  const save = () => { meta.ms = Date.now() - meta.id; return DB.run('recs', 'readwrite', s => s.put(meta)); };
  try { await save(); } catch { Mic.close(); return say('There is no space to save a recording.'); }
  r.ondataavailable = e => { if (e.data.size) { const k = n++; saved = saved.then(async () => { await DB.run('chunks', 'readwrite', s => s.put({ id: meta.id, n: k, data: e.data })); await save(); }).catch(() => { if (!bad) { bad = true; say('Recording stopped: the device is out of space.'); recStop(); } }); } };
  r.onstop = async () => { await saved; Mic.close(); recs(); };
  r.start(4000); Rec.now = { r, meta, timer: setInterval(clock, 500) }; clock();
  try { Rec.now.wake = await navigator.wakeLock?.request('screen'); } catch {}
}
function recStop() { const n = Rec.now; if (!n) return; Rec.now = null; clearInterval(n.timer); n.wake?.release?.(); if (n.r.state !== 'inactive') n.r.stop(); clock(); if (!audio) say('Recording saved. Find it under Recordings.'); }
const mins = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
function clock() { $('rec').textContent = Rec.now ? 'Stop recording ' + mins(Date.now() - Rec.now.meta.id) : 'Record'; $('rec').classList.toggle('on', !!Rec.now); }
$('rec').onclick = async () => { if (Rec.busy) return; if (Rec.now) return recStop(); Rec.busy = true; try { await recStart(); } finally { Rec.busy = false; } };
async function sound(m) { const c = await DB.run('chunks', 'readonly', s => s.getAll(IDBKeyRange.bound([m.id, 0], [m.id, Infinity]))); return new Blob(c.map(x => x.data), { type: m.type.split(';')[0] }); }
async function recs() {
  let list = []; try { list = (await DB.run('recs', 'readonly', s => s.getAll())).filter(m => m.id !== Rec.now?.meta.id).reverse(); } catch {}
  Rec.urls.forEach(URL.revokeObjectURL); Rec.urls = []; $('recnone').hidden = !!list.length;
  $('reclist').replaceChildren(...list.map(m => {
    const li = document.createElement('li'), h = document.createElement('p'), b = (t, fn) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.onclick = fn; li.append(x); return x; };
    h.textContent = `${m.name}, ${mins(m.ms)}`; li.append(h);
    const url = async () => { const u = URL.createObjectURL(await sound(m)); Rec.urls.push(u); return u; };
    const play = b('Play', async () => { const a = document.createElement('audio'); a.controls = true; a.src = await url(); play.replaceWith(a); a.play().catch(() => {}); });
    b('Translate', async () => { if (!ready) { go('translate'); return say('Download or load the translation languages first.'); } go('translate'); readFile(await sound(m)); });
    b('Find Qur’an verses', async () => { go('quran'); if (!Q.ready) return say('Download or load the Qur’an first.'); readFile(await sound(m)); });
    b('Save to device', async () => { const a = document.createElement('a'); a.href = await url(); a.download = 'recording-' + new Date(m.id).toISOString().slice(0, 16).replace(/[:T]/g, '-') + (m.type.includes('mp4') ? '.m4a' : m.type.includes('ogg') ? '.ogg' : '.webm'); a.click(); });
    b('Rename', async () => { const t = prompt('Name', m.name)?.trim(); if (t) { m.name = t; await DB.run('recs', 'readwrite', s => s.put(m)); recs(); } });
    b('Delete', async () => { if (!confirm('Delete this recording?')) return; await DB.run('chunks', 'readwrite', s => s.delete(IDBKeyRange.bound([m.id, 0], [m.id, Infinity]))); await DB.run('recs', 'readwrite', s => s.delete(m.id)); recs(); });
    return li;
  }));
}
addEventListener('beforeunload', e => { if (Rec.now) e.preventDefault(); });
