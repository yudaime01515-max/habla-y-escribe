// Motor común para pasar audio/video a texto, por capítulos de 10 minutos.
// ⚡ Turbo: Groq en la nube (gratis con clave). 💻 Local: Whisper en tu PC (tarjeta de video si se puede).
const CHUNK = 600; // 10 minutos

/* ---------- Unidor/cortador de video (ffmpeg.wasm), uno solo para toda la página ---------- */
let ffPromise = null;
export function getFFmpeg(onStatus = () => { }) {
  if (!ffPromise) ffPromise = (async () => {
    const { FFmpeg } = await import('./ffmpeg/index.js');
    const { toBlobURL } = await import('./ffmpeg-util/index.js');
    const base = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';
    onStatus('Preparando el cortador de video (unos 30 MB, solo la primera vez)…');
    const f = new FFmpeg();
    await f.load({ coreURL: await toBlobURL(base + '/ffmpeg-core.js', 'text/javascript'), wasmURL: await toBlobURL(base + '/ffmpeg-core.wasm', 'application/wasm') });
    return f;
  })().catch(e => { ffPromise = null; throw e; });
  return ffPromise;
}

// Deja el archivo "a la vista" de ffmpeg sin cargarlo entero en memoria
let mounted = null;
export async function mountFile(ff, file) {
  if (mounted && mounted.file === file) return mounted.path;
  if (mounted) { try { await ff.unmount('/in'); } catch (e) { } try { await ff.deleteDir('/in'); } catch (e) { } }
  await ff.createDir('/in').catch(() => { });
  await ff.mount('WORKERFS', { files: [file] }, '/in');
  mounted = { file, path: '/in/' + file.name };
  return mounted.path;
}
export async function durationOf(ff, path) {
  let dur = 0;
  const h = ({ message }) => { const m = message.match(/Duration:\s*(\d+):(\d+):([\d.]+)/); if (m) dur = +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]); };
  ff.on('log', h);
  await ff.exec(['-hide_banner', '-i', path]);
  ff.off('log', h);
  return dur;
}
// Saca un pedazo de audio en MP3 (rate Hz, mono)
export async function audioPiece(ff, path, start, len, rate = 16000, kbps = '32k') {
  const out = 'p' + Math.random().toString(36).slice(2) + '.mp3';
  await ff.exec(['-hide_banner', '-ss', String(start), '-t', String(len), '-i', path, '-vn', '-ac', '1', '-ar', String(rate), '-b:a', kbps, out]);
  try { return await ff.readFile(out); } finally { ff.deleteFile(out).catch(() => { }); }
}
export async function decodeMp3(bytes, rate) {
  const ac = new OfflineAudioContext(1, 1, rate);
  return ac.decodeAudioData(bytes.slice().buffer);
}

/* ---------- ¿Hombre o mujer? (qué tan aguda es la voz) ---------- */
export function pitchOf(pcm, a, b, sr = 16000) {
  const N = 1024, minLag = Math.round(sr / 400), maxLag = Math.round(sr / 73);
  const start = Math.max(0, Math.floor(a * sr)), end = Math.min(pcm.length - N - maxLag, Math.floor(b * sr));
  const step = Math.max(N, Math.floor((end - start) / 40)), f0s = [];
  for (let p = start; p < end; p += step) {
    let e = 0; for (let i = 0; i < N; i++) e += pcm[p + i] * pcm[p + i];
    if (e / N < 1e-4) continue;
    const rs = new Float32Array(maxLag + 1); let best = 0;
    for (let L = minLag; L <= maxLag; L++) {
      let c = 0, n1 = 0, n2 = 0;
      for (let i = 0; i < N; i++) { const x = pcm[p + i], y = pcm[p + i + L]; c += x * y; n1 += x * x; n2 += y * y; }
      rs[L] = c / Math.sqrt(n1 * n2 + 1e-9); if (rs[L] > best) best = rs[L];
    }
    let lag = 0;
    for (let L = minLag + 1; L < maxLag; L++) if (rs[L] >= best * 0.9 && rs[L] >= rs[L - 1] && rs[L] >= rs[L + 1]) { lag = L; break; }
    if (best > 0.5 && lag) f0s.push(sr / lag);
  }
  if (!f0s.length) return 0;
  f0s.sort((x, y) => x - y); return f0s[Math.floor(f0s.length / 2)];
}

/* ---------- Motor ⚡ Turbo: Groq ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Groq tiene 2 "oídos" gratis, cada uno con su propio límite (2 h de audio por hora cada uno).
// Si uno pide pausa, se usa el otro: así un video de hasta ~4 h sale sin esperar.
const GROQ_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'];
const libreDesde = {};
async function groqPiece(bytes, key, langCode, onWait, maxWait = Infinity) {
  for (let tries = 0; tries < 12; tries++) {
    const now = Date.now();
    let model = GROQ_MODELS.find(m => !(libreDesde[m] > now));
    if (!model) {
      const wait = Math.max(3, (Math.min(...GROQ_MODELS.map(m => libreDesde[m])) - now) / 1000);
      if (wait > maxWait) throw Object.assign(new Error('espera'), { espera: wait });
      onWait(wait); await sleep(wait * 1000 + 500); continue;
    }
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: 'audio/mpeg' }), 'audio.mp3');
    fd.append('model', model);
    fd.append('response_format', 'verbose_json');
    fd.append('temperature', '0');
    if (langCode) fd.append('language', langCode);
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd });
    if (r.ok) return (await r.json()).segments || [];
    const txt = await r.text();
    if (r.status === 401) throw new Error('clave');
    if (r.status === 429 || r.status >= 500) {
      let wait = +(r.headers.get('retry-after') || 0);
      const m = txt.match(/try again in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i); if (m) wait = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + parseFloat(m[3]);
      wait = Math.min(Math.max(wait || 10 * (tries + 1), 3), 3600);
      libreDesde[model] = Date.now() + wait * 1000;
      continue;
    }
    throw new Error('Groq: ' + (txt.slice(0, 150) || r.status));
  }
  throw new Error('Groq no respondió');
}

/* ---------- Motores alternativos de transcripción en la nube ---------- */
const CLOUD_NAMES = {cloudflare:'Cloudflare', deepgram:'Deepgram', assemblyai:'AssemblyAI'};
function timedRows(rows, len, scale=1) {
  return (rows||[]).map(s=>({a:Number(s.start)*scale,b:Math.min(Number(s.end)*scale,len),t:String(s.text??s.transcript??'').trim()}))
    .filter(s=>s.t&&Number.isFinite(s.a)&&Number.isFinite(s.b)&&s.a>=0&&s.b>s.a).sort((a,b)=>a.a-b.a);
}
function timedWords(words,len,scale=1) {
  const out=[]; let group=[];
  const flush=()=>{if(group.length){out.push({start:group[0].start,end:group[group.length-1].end,text:group.map(w=>w.punctuated_word||w.text||w.word||'').join(' ')});group=[];}};
  for(const w of words||[]){if(!Number.isFinite(w.start)||!Number.isFinite(w.end))continue;
    if(group.length&&((w.start-group[group.length-1].end)*scale>.85||(w.end-group[0].start)*scale>8))flush();
    group.push(w);if(/[.!?。！？]$/.test(w.punctuated_word||w.text||w.word||''))flush();
  }flush();return timedRows(out,len,scale);
}
async function cloudJSON(url, init, name) {
  let response;
  try{response=await fetch(url,{...init,signal:AbortSignal.timeout(150000)});}catch(e){throw Object.assign(new Error(name+': conexión no disponible o bloqueada por el navegador'),{retryLocal:true});}
  if(!response.ok){const msg=name+': HTTP '+response.status;
    throw Object.assign(new Error(msg),{retryLocal:![400,401,403].includes(response.status)});}
  return response.json();
}
function checkedSegments(rows,text,name){if(!rows.length&&String(text||'').trim())throw new Error(name+': no devolvió marcas de tiempo válidas.');return rows;}
function base64Audio(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
function vttRows(vtt,len){const time=s=>s.split(':').reduce((v,n)=>v*60+Number(n.replace(',','.')),0);
  const out=[];for(const m of String(vtt||'').matchAll(/([\d:.]+)\s*-->\s*([\d:.]+)[^\n]*\n([^\n]+(?:\n(?!\s*\n|\d+\s*-->)[^\n]+)*)/g)){out.push({start:time(m[1]),end:time(m[2]),text:m[3].trim()});}return timedRows(out,len);}
async function cloudPiece(bytes,len,opts,stop,onStatus) {
  const name=CLOUD_NAMES[opts.engine],key=opts.key,lang=opts.langCode;
  if(opts.engine==='cloudflare'){
    const url='https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(opts.account)+'/ai/run/@cf/openai/whisper-large-v3-turbo';
    const j=await cloudJSON(url,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({audio:base64Audio(bytes),task:'transcribe',...(lang?{language:lang}:{})})},name);
    if(j.success===false)throw Object.assign(new Error(name+': solicitud rechazada'),{retryLocal:true});
    const r=j.result||j;let rows=timedRows(r.segments,len);if(!rows.length&&r.vtt)rows=vttRows(r.vtt,len);return checkedSegments(rows,r.text,name);
  }
  if(opts.engine==='deepgram'){
    const q=new URLSearchParams({model:'nova-3',smart_format:'true',utterances:'true',...(lang?{language:lang}:{detect_language:'true'})});
    const j=await cloudJSON('https://api.deepgram.com/v1/listen?'+q,{method:'POST',headers:{Authorization:'Token '+key,'Content-Type':'audio/mpeg'},body:new Blob([bytes],{type:'audio/mpeg'})},name);
    const r=j.results||{},alt=r.channels?.[0]?.alternatives?.[0]||{};let rows=timedRows(r.utterances,len);if(!rows.length)rows=timedWords(alt.words,len);return checkedSegments(rows,alt.transcript,name);
  }
  if(opts.engine==='assemblyai'){
    const h={authorization:key};
    const up=await cloudJSON('https://api.assemblyai.com/v2/upload',{method:'POST',headers:{...h,'Content-Type':'application/octet-stream'},body:new Blob([bytes],{type:'audio/mpeg'})},name);
    if(!up.upload_url)throw new Error(name+': no devolvió la URL del audio.');
    const j=await cloudJSON('https://api.assemblyai.com/v2/transcript',{method:'POST',headers:{...h,'Content-Type':'application/json'},body:JSON.stringify({audio_url:up.upload_url,speech_models:['universal-2'],...(lang?{language_code:lang}:{language_detection:true}),punctuate:true,format_text:true})},name);
    if(!/^[a-zA-Z0-9_-]+$/.test(j.id||''))throw new Error(name+': identificador de trabajo inválido.');
    const deadline=Date.now()+180000;
    while(!stop()&&Date.now()<deadline){await sleep(2500);if(stop())return [];
      const r=await cloudJSON('https://api.assemblyai.com/v2/transcript/'+encodeURIComponent(j.id),{headers:h},name);
      if(r.status==='completed')return checkedSegments(timedWords(r.words,len,.001),r.text,name);
      if(r.status==='error')throw Object.assign(new Error(name+': error en transcripción'),{retryLocal:true});
    }
    if(stop())return [];throw Object.assign(new Error(name+': tiempo de espera agotado'),{retryLocal:true});
  }
  throw new Error('Motor no disponible');
}

/* ---------- Motor 💻 Local: Whisper en un trabajador aparte ---------- */
// Fila de espera: cada trabajador hace una cosa a la vez, pero mientras uno reconoce
// a los personajes del capítulo 1, el otro ya escucha el capítulo 2 (como una cadena de montaje).
const fila = () => { let p = Promise.resolve(); return fn => { const r = p.then(fn); p = r.catch(() => { }); return r; }; };
const filaVoz = fila(), filaPers = fila();
let worker = null;
const localPiece = (...a) => filaVoz(() => localPiece1(...a));
function localPiece1(pcm, model, language, onDl, onInner) {
  worker = worker || new Worker('asr-worker.js', { type: 'module' });
  return new Promise((ok, ko) => {
    const segs = [];
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'download') onDl(m.loaded, m.total, m.device);
      else if (m.type === 'chunk') { m.segs.forEach(g => segs.push(g)); if (onInner) onInner(m.done, m.total, m.device); }
      else if (m.type === 'end') ok(segs);
      else if (m.type === 'error') ko(new Error(m.message));
    };
    worker.onerror = () => ko(new Error('No se pudo iniciar el reconocimiento de voz'));
    const copy = new Float32Array(pcm);
    worker.postMessage({ type: 'run', model, language, pcm: copy }, [copy.buffer]);
  });
}
export function stopLocal() { if (worker) worker.postMessage({ type: 'stop' }); }

/* ---------- Huella de voz (para saber qué personaje habla) ---------- */
let spk = null, spkId = 0;
const embedSpans = (...a) => filaPers(() => embedSpans1(...a));
function embedSpans1(pcm, spans, onDl) {
  spk = spk || new Worker('spk-worker.js', { type: 'module' });
  const id = ++spkId;
  return new Promise((ok, ko) => {
    spk.onmessage = ({ data: m }) => {
      if (m.type === 'download') onDl(m.loaded, m.total);
      else if (m.id !== id) return;
      else if (m.type === 'done') ok(m.embs);
      else if (m.type === 'error') ko(new Error(m.message));
    };
    spk.onerror = () => ko(new Error('No se pudo iniciar el reconocedor de personajes'));
    spk.postMessage({ type: 'embed', id, pcm: pcm.slice(), spans });
  });
}
const rmsOf = (pcm, a, b, sr = 16000) => { const s = Math.max(0, Math.floor(a * sr)), e = Math.min(pcm.length, Math.floor(b * sr)); let t = 0; for (let i = s; i < e; i++) t += pcm[i] * pcm[i]; return e > s ? Math.sqrt(t / (e - s)) : 0; };

/* ---------- Memoria de capítulos ya escuchados ---------- */
// Si recargas o paras, no se pierde lo escuchado: se guarda en tu navegador unas horas
// (nunca sale de tu PC). El botón "Borrar todo ahora" lo borra al instante.
const DB = 'hye-capitulos', TTL = 6 * 3600e3;
function idb() { return new Promise((ok, ko) => { const r = indexedDB.open(DB, 2); r.onupgradeneeded = () => { for (const s of ['c', 'tr', 'trab']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); }; r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }); }
async function cacheGet(k) {
  try { const db = await idb(); return await new Promise(ok => { const q = db.transaction('c').objectStore('c').get(k); q.onsuccess = () => { const v = q.result; ok(v && Date.now() - v.t < TTL ? v.segs : null); }; q.onerror = () => ok(null); }); }
  catch (e) { return null; }
}
async function cachePut(k, segs) { try { const db = await idb(); db.transaction('c', 'readwrite').objectStore('c').put({ t: Date.now(), segs }, k); } catch (e) { } }
async function cachePurge() {
  try { const db = await idb(); const c = db.transaction('c', 'readwrite').objectStore('c').openCursor();
    c.onsuccess = () => { const x = c.result; if (!x) return; if (Date.now() - x.value.t > TTL) x.delete(); x.continue(); }; } catch (e) { }
}
// Memoria de traducciones y de trabajos terminados (para no repetir si cierras la página)
const DIAS = 86400e3;
export async function memGet(store, k, dias) {
  try { const db = await idb(); return await new Promise(ok => { const q = db.transaction(store).objectStore(store).get(k); q.onsuccess = () => { const v = q.result; ok(v && Date.now() - v.t < dias * DIAS ? v.v : null); }; q.onerror = () => ok(null); }); }
  catch (e) { return null; }
}
export async function memGetMany(store, keys, dias) {
  try { const db = await idb(); const os = db.transaction(store).objectStore(store);
    return await Promise.all(keys.map(k => new Promise(ok => { const q = os.get(k); q.onsuccess = () => { const v = q.result; ok(v && Date.now() - v.t < dias * DIAS ? v.v : null); }; q.onerror = () => ok(null); }))); }
  catch (e) { return keys.map(() => null); }
}
export async function memPut(store, pairs) {
  try { const db = await idb(); const os = db.transaction(store, 'readwrite').objectStore(store); const t = Date.now(); pairs.forEach(([k, v]) => os.put({ t, v }, k)); } catch (e) { }
}
export function clearCache() { try { indexedDB.deleteDatabase(DB); } catch (e) { } }
const LOCAL_RESPALDO = 'Xenova/whisper-base';

/* ---------- Todo junto ---------- */
// opts: { engine:'groq'|'local', model, language (nombre whisper), langCode, key, onStatus(texto,%), shouldStop(), onPiece(segsNuevos) }
export async function transcribe(file, opts) {
  const st = opts.onStatus || (() => { }), stop = opts.shouldStop || (() => false);
  const ff = await getFFmpeg(t => st(t, 2));
  const path = await mountFile(ff, file);
  const total = await durationOf(ff, path);
  if (!total) throw new Error('No pude leer la duración. Prueba con un MP4 o MP3.');
  const chunk = opts.engine==='cloudflare'?60:CHUNK;
  const n = Math.ceil(total / chunk), all = [], t0 = Date.now();
  const fmtLeft = s => s < 60 ? Math.ceil(s) + ' s' : Math.ceil(s / 60) + ' min';
  cachePurge();
  const doPiece = async i => {
    const ck = [file.name, file.size, file.lastModified, opts.speakers ? 1 : 0, opts.langCode || '', i, ...(CLOUD_NAMES[opts.engine]?[opts.engine,chunk]:[])].join('|');
    const hit = await cacheGet(ck);
    if (hit) { st('Capítulo ' + (i + 1) + ' de ' + n + ': ya lo había escuchado ✔', null); return hit; }
    const start = i * chunk, len = Math.min(chunk, total - start);
    const bytes = await audioPiece(ff, path, start, len);
    const pcm = (await decodeMp3(bytes, 16000)).getChannelData(0);
    let segs, usedLocal=false;
    if (opts.engine === 'groq') {
      try {
        segs = (await groqPiece(bytes, opts.key, opts.langCode, w => st('⏳ Groq pide una pausa corta. Sigo en ' + fmtLeft(w) + '…', null), 90))
          .map(s => ({ a: s.start, b: s.end, t: (s.text || '').trim() })).filter(s => s.t);
      } catch (e) {
        if (!e.espera) throw e;
        // Groq descansa: en vez de esperar, este capítulo lo escucha tu PC (tarjeta de video)
        st('Groq descansa ' + fmtLeft(e.espera) + ': el capítulo ' + (i + 1) + ' lo escucha tu PC para no esperar…', null);
        segs = null;
      }
    }
    if (CLOUD_NAMES[opts.engine]) {
      try {
        st(CLOUD_NAMES[opts.engine]+': escuchando capítulo '+(i+1)+' de '+n+' en la nube…',null);
        if(opts.engine==='cloudflare'&&start+len>210*60)throw Object.assign(new Error('Cloudflare: límite prudente de 210 min por trabajo'),{retryLocal:true});
        segs=await cloudPiece(bytes,len,opts,stop,st);
      }catch(e){if(!e.retryLocal)throw e;st(e.message+'. Continúa en tu PC como respaldo…',null);segs=null;}
    }
    if (stop()) return [];
    if (!segs) {
      usedLocal=true;
      const model = opts.engine === 'groq'||CLOUD_NAMES[opts.engine] ? LOCAL_RESPALDO : opts.model;
      segs = await localPiece(pcm, model, opts.language, (l, t, dev) => st('Bajando el reconocimiento de voz' + (dev === 'webgpu' ? ' (con tu tarjeta de video)' : '') + ': ' + (l / 1048576).toFixed(0) + ' de ' + (t / 1048576).toFixed(0) + ' MB (solo la primera vez)', Math.round(l * 100 / t)),
        (d, t, dev) => st('Escuchando el video… capítulo ' + (i + 1) + ' de ' + n + ' (' + Math.round(d * 100 / t) + '% de este capítulo' + (dev === 'webgpu' ? ', con tu tarjeta de video' : ', con el procesador: más lento') + ')', Math.round((i + d / t) * 100 / n)));
    }
    segs.forEach(s => { s.f0 = pitchOf(pcm, s.a, s.b); s.rms = rmsOf(pcm, s.a, s.b); });
    if (opts.speakers && segs.length) {
      st('Capítulo ' + (i + 1) + ' de ' + n + ': reconociendo a los personajes…', null);
      try {
        const embs = await embedSpans(pcm, segs.map(s => [s.a, s.b]), (l, t) => st('Bajando el reconocedor de personajes: ' + (l / 1048576).toFixed(0) + ' de ' + (t / 1048576).toFixed(0) + ' MB (solo la primera vez)', null));
        segs.forEach((s, k) => s.emb = embs[k]);
      } catch (e) { console.warn('Sin personajes', e); }
    }
    segs.forEach(s => { s.a += start; s.b = Math.min(s.b + start, total); });
    if (!stop()&&!(CLOUD_NAMES[opts.engine]&&usedLocal)) cachePut(ck, segs);
    return segs;
  };
  // 2 capítulos a la vez: con Groq en paralelo; en tu PC como cadena de montaje (escuchar / personajes).
  const par = 2, results = new Array(n);
  let next = 0, done = 0;
  const run = async () => {
    while (next < n && !stop()) {
      const i = next++;
      results[i] = await doPiece(i);
      done++;
      const left = (Date.now() - t0) / done * (n - done) / 1000;
      st('Escuchando el video… capítulo ' + done + ' de ' + n + (n - done ? ' · faltan unos ' + fmtLeft(left) : ''), Math.round(done * 100 / n));
      if (opts.onPiece) opts.onPiece(results[i], i, n);
    }
  };
  if (stop()) return { segs: [], total };
  st('Escuchando el video… capítulo 1 de ' + n, 0);
  await Promise.all(Array.from({ length: Math.min(par, n) }, run));
  results.forEach(r => r && all.push(...r));
  return { segs: all, total, stopped: stop() };
}
