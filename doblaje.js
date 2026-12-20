// 🌎 Traducir video: video en otro idioma → doblado al español (voz de hombre o mujer) + subtítulos.
// Todo pasa en el navegador: Whisper (reconocimiento), Translator de Chrome/Edge (traducción),
// voces naturales de Edge (doblaje) y ffmpeg.wasm (unir audio y video).
import { synthChunk, listVoices } from './edgevoz.js';

const $ = id => document.getElementById(id);
const toast = m => { const t = $('toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); };
const WHISPER_LANG = { zh: 'chinese', en: 'english', ja: 'japanese', ko: 'korean', pt: 'portuguese', fr: 'french', de: 'german', it: 'italian', ru: 'russian', ar: 'arabic', hi: 'hindi', tr: 'turkish', id: 'indonesian', vi: 'vietnamese', th: 'thai', nl: 'dutch' };
const RATE = 24000;
let segs = [], audioBuf = null, videoFile = null, stopFlag = false, worker = null;

/* ---------- Voces ---------- */
const FALLBACK = [['es-PE-AlexNeural', 'Male'], ['es-MX-JorgeNeural', 'Male'], ['es-CO-GonzaloNeural', 'Male'], ['es-CL-LorenzoNeural', 'Male'], ['es-AR-TomasNeural', 'Male'], ['es-ES-AlvaroNeural', 'Male'], ['es-US-AlonsoNeural', 'Male'],
  ['es-PE-CamilaNeural', 'Female'], ['es-MX-DaliaNeural', 'Female'], ['es-CO-SalomeNeural', 'Female'], ['es-CL-CatalinaNeural', 'Female'], ['es-AR-ElenaNeural', 'Female'], ['es-ES-ElviraNeural', 'Female'], ['es-US-PalomaNeural', 'Female']].map(([id, gender]) => ({ id, gender, lang: id.slice(0, 5) }));
const country = l => { try { return new Intl.DisplayNames(['es'], { type: 'region' }).of(l.split('-')[1]); } catch (e) { return l; } };
function fillVoices(list) {
  const es = list.filter(v => v.lang.startsWith('es-') || /Multilingual/.test(v.id));
  const opt = v => `<option value="${v.id}">${v.id.split('-').slice(2).join('-').replace(/Neural$/, '').replace(/Multilingual/, ' (multilingüe)')} · ${/Multilingual/.test(v.id) ? 'multilingüe' : country(v.lang)}</option>`;
  const m = es.filter(v => v.gender === 'Male'), f = es.filter(v => v.gender === 'Female');
  $('dubMale').innerHTML = m.map(opt).join(''); $('dubFemale').innerHTML = f.map(opt).join('');
  $('dubMale').value = localStorage.getItem('hye-dub-m') || 'es-PE-AlexNeural';
  $('dubFemale').value = localStorage.getItem('hye-dub-f') || 'es-PE-CamilaNeural';
  if (!$('dubMale').value) $('dubMale').selectedIndex = 0;
  if (!$('dubFemale').value) $('dubFemale').selectedIndex = 0;
}
fillVoices(FALLBACK);
listVoices().then(fillVoices).catch(() => { });
$('dubMale').onchange = () => { try { localStorage.setItem('hye-dub-m', $('dubMale').value); } catch (e) { } };
$('dubFemale').onchange = () => { try { localStorage.setItem('hye-dub-f', $('dubFemale').value); } catch (e) { } };
$('dubBg').oninput = () => $('dubBgV').textContent = $('dubBg').value === '0' ? '0% (se quita)' : $('dubBg').value + '%';

/* ---------- Archivo ---------- */
const drop = $('dubDrop'), fileIn = $('dubFile');
const showName = () => { videoFile = fileIn.files[0] || null; $('dubName').textContent = videoFile ? ('✔ ' + videoFile.name + ' · ' + (videoFile.size / 1048576).toFixed(1) + ' MB') : ''; };
fileIn.onchange = showName;
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (!f) return; const dt = new DataTransfer(); dt.items.add(f); fileIn.files = dt.files; showName(); });

/* ---------- Audio ---------- */
async function decodeFile(f) {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  try { return await ac.decodeAudioData(await f.arrayBuffer()); } finally { ac.close(); }
}
async function resample(ab, rate) {
  const off = new OfflineAudioContext(1, Math.ceil(ab.duration * rate), rate);
  const src = off.createBufferSource(); src.buffer = ab; src.connect(off.destination); src.start();
  return off.startRendering();
}
// ¿Hombre o mujer? Se mide qué tan aguda es la voz (frecuencia fundamental).
function pitchOf(pcm, a, b) {
  const sr = 16000, N = 1024, minLag = 40, maxLag = 220; // 73–400 Hz
  const start = Math.floor(a * sr), end = Math.min(pcm.length - N - maxLag, Math.floor(b * sr));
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
    // el primer pico casi tan alto como el mejor (evita confundir la voz con la mitad de su tono)
    let lag = 0;
    for (let L = minLag + 1; L < maxLag; L++) if (rs[L] >= best * 0.9 && rs[L] >= rs[L - 1] && rs[L] >= rs[L + 1]) { lag = L; break; }
    if (best > 0.5 && lag) f0s.push(sr / lag);
  }
  if (!f0s.length) return 0;
  f0s.sort((x, y) => x - y); return f0s[Math.floor(f0s.length / 2)];
}
const fmt = (x, sep = ',') => { x = Math.max(0, x); const h = Math.floor(x / 3600), m = Math.floor(x % 3600 / 60), s = Math.floor(x % 60), ms = Math.round((x % 1) * 1000); const p = (n, l = 2) => String(n).padStart(l, '0'); return p(h) + ':' + p(m) + ':' + p(s) + sep + p(Math.min(ms, 999), 3); };
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- Paso 1: transcribir y traducir ---------- */
const bar = (id, pct) => { $(id).hidden = false; $(id).firstElementChild.style.width = pct + '%'; };
$('dubStop').onclick = () => { stopFlag = true; if (worker) worker.postMessage({ type: 'stop' }); $('dubState').textContent = 'Parando…'; };

$('dubGo').onclick = async () => {
  if (!videoFile) { toast('Primero elige un video'); return; }
  const from = $('dubFrom').value, st = $('dubState');
  stopFlag = false; $('dubGo').disabled = true; $('dubStop').hidden = false; $('dubReview').hidden = true;
  // El traductor se prepara al toque del botón (el navegador lo exige para bajar su modelo)
  let translator = null;
  try {
    if (!('Translator' in self)) throw new Error('sin-traductor');
    const av = await Translator.availability({ sourceLanguage: from, targetLanguage: 'es' });
    if (av === 'unavailable') throw new Error('par-no-disponible');
    translator = await Translator.create({
      sourceLanguage: from, targetLanguage: 'es',
      monitor(m) { m.addEventListener('downloadprogress', e => { st.textContent = 'Bajando el traductor: ' + Math.round(e.loaded * 100) + '% (solo la primera vez)'; }); }
    });
  } catch (e) {
    st.textContent = e.message === 'par-no-disponible'
      ? 'Tu navegador no puede traducir de ese idioma al español todavía. Prueba con otro idioma o actualiza tu navegador.'
      : 'Tu navegador no tiene el traductor incorporado. Usa Microsoft Edge (versión 148 o más nueva) o Google Chrome actualizado, en una computadora.';
    $('dubGo').disabled = false; $('dubStop').hidden = true; return;
  }
  try {
    st.textContent = 'Leyendo el audio del video…'; bar('dubBar', 3);
    audioBuf = await decodeFile(videoFile);
    const pcm16 = (await resample(audioBuf, 16000)).getChannelData(0);
    // Escribir lo que dicen (en un trabajador aparte, sin congelar la página)
    worker = worker || new Worker('asr-worker.js', { type: 'module' });
    segs = [];
    const t0 = Date.now();
    await new Promise((ok, ko) => {
      worker.onmessage = ({ data: m }) => {
        if (m.type === 'download') { bar('dubBar', Math.round(m.loaded * 100 / m.total)); st.textContent = 'Bajando el reconocimiento de voz: ' + (m.loaded / 1048576).toFixed(0) + ' de ' + (m.total / 1048576).toFixed(0) + ' MB (solo la primera vez)'; }
        else if (m.type === 'start') bar('dubBar', 0);
        else if (m.type === 'chunk') {
          m.segs.forEach(g => segs.push(g));
          const left = (Date.now() - t0) / m.done * (m.total - m.done) / 1000;
          bar('dubBar', Math.round(m.done * 100 / m.total));
          st.textContent = 'Escuchando el video… ' + Math.round(m.done * 100 / m.total) + '%' + (m.total - m.done ? ' · faltan unos ' + (left < 60 ? Math.ceil(left) + ' s' : Math.ceil(left / 60) + ' min') : '');
        }
        else if (m.type === 'end') ok();
        else if (m.type === 'error') ko(new Error(m.message));
      };
      worker.onerror = () => ko(new Error('No se pudo iniciar el reconocimiento de voz'));
      const copy = new Float32Array(pcm16);
      worker.postMessage({ type: 'run', model: $('dubModel').value, language: WHISPER_LANG[from], pcm: copy }, [copy.buffer]);
    });
    if (!segs.length) { st.textContent = 'No encontré voces en ese video.'; return; }
    // Traducir frase por frase y ver si habla un hombre o una mujer
    for (let i = 0; i < segs.length && !stopFlag; i++) {
      const g = segs[i];
      g.es = (await translator.translate(g.t)).trim();
      const f0 = pitchOf(pcm16, g.a, g.b);
      g.f0 = f0; g.who = f0 > 165 ? 'F' : 'M';
      bar('dubBar', Math.round((i + 1) * 100 / segs.length));
      st.textContent = 'Traduciendo… frase ' + (i + 1) + ' de ' + segs.length;
    }
    renderTable();
    $('dubReview').hidden = false;
    st.textContent = (stopFlag ? 'Parado. ' : '¡Listo! ') + segs.length + ' frases traducidas. Revísalas abajo y luego crea el video doblado.';
    $('dubReview').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    console.error(e); st.textContent = 'No se pudo: ' + (e.message || e) + '. Si es un video .mkv o .avi, pásalo a MP4 primero.';
  } finally { $('dubGo').disabled = false; $('dubStop').hidden = true; setTimeout(() => $('dubBar').hidden = true, 800); }
};

function renderTable() {
  $('dubTable').innerHTML = segs.map((g, i) => `<tr>
    <td class="tm">${fmt(g.a).slice(3, 8)}<br>${fmt(g.b).slice(3, 8)}</td>
    <td style="width:100%"><div class="orig">${esc(g.t)}</div><textarea data-i="${i}" aria-label="Traducción ${i + 1}">${esc(g.es || '')}</textarea></td>
    <td><select data-w="${i}" aria-label="Quién habla"><option value="M"${g.who === 'M' ? ' selected' : ''}>👨 Hombre</option><option value="F"${g.who === 'F' ? ' selected' : ''}>👩 Mujer</option></select></td></tr>`).join('');
  $('dubTable').querySelectorAll('textarea').forEach(t => t.oninput = () => segs[+t.dataset.i].es = t.value);
  $('dubTable').querySelectorAll('select').forEach(s => s.onchange = () => segs[+s.dataset.w].who = s.value);
}

/* ---------- Paso 2: doblar y unir con el video ---------- */
async function clipFor(text, voice, rate) {
  const blob = await synthChunk(text, { voice, rate: (rate >= 0 ? '+' : '') + rate + '%' });
  const ac = new OfflineAudioContext(1, 1, RATE);
  return ac.decodeAudioData(await blob.arrayBuffer());
}
function wavBlob(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([buf], { type: 'audio/wav' });
}
const loadLame = () => window.lamejs ? Promise.resolve() : new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js'; s.onload = ok; s.onerror = () => ko(new Error('MP3')); document.head.appendChild(s); });
async function mp3Blob(samples, rate) {
  await loadLame();
  const enc = new lamejs.Mp3Encoder(1, rate, 128), out = [], i16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) { const x = Math.max(-1, Math.min(1, samples[i])); i16[i] = x < 0 ? x * 0x8000 : x * 0x7fff; }
  for (let i = 0; i < i16.length; i += 1152) { const b = enc.encodeBuffer(i16.subarray(i, i + 1152)); if (b.length) out.push(new Uint8Array(b)); }
  const e = enc.flush(); if (e.length) out.push(new Uint8Array(e));
  return new Blob(out, { type: 'audio/mpeg' });
}
let ffmpeg = null;
async function getFFmpeg(st) {
  if (ffmpeg) return ffmpeg;
  const { FFmpeg } = await import('./ffmpeg/index.js');
  const { toBlobURL } = await import('./ffmpeg-util/index.js');
  const base = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';
  st.textContent = 'Bajando el unidor de video (unos 30 MB, solo la primera vez)…';
  const f = new FFmpeg();
  await f.load({ coreURL: await toBlobURL(base + '/ffmpeg-core.js', 'text/javascript'), wasmURL: await toBlobURL(base + '/ffmpeg-core.wasm', 'application/wasm') });
  return ffmpeg = f;
}
const urls = [];
const link = (id, blob, name) => { const u = URL.createObjectURL(blob); urls.push(u); $(id).href = u; $(id).download = name; };

$('dubMake').onclick = async () => {
  if (!segs.length || !audioBuf) return;
  const st = $('dubState2'), male = $('dubMale').value, female = $('dubFemale').value;
  $('dubMake').disabled = true; $('dubDl').hidden = true; stopFlag = false;
  const total = audioBuf.duration, clips = new Array(segs.length);
  try {
    // 1) Voces: frase por frase, ajustando la velocidad para que entre en su tiempo
    let done = 0, next = 0, failed = 0;
    const work = async () => {
      while (next < segs.length && !stopFlag) {
        const i = next++, g = segs[i], text = (g.es || '').trim();
        if (text) {
          const slot = Math.max(0.6, (i + 1 < segs.length ? segs[i + 1].a : total) - g.a);
          const voice = g.who === 'F' ? female : male;
          try {
            let c = await clipFor(text, voice, 0);
            if (c.duration > slot * 1.05) {
              const r = Math.min(60, Math.ceil((c.duration / slot - 1) * 100) + 5);
              c = await clipFor(text, voice, r);
            }
            clips[i] = c;
          } catch (e) { failed++; if (failed === 1) console.error(e); if (failed >= 3 && !clips.some(Boolean)) throw new Error('voces'); }
        }
        done++; bar('dubBar2', Math.round(done * 80 / segs.length));
        st.textContent = 'Creando las voces en español… ' + done + ' de ' + segs.length;
      }
    };
    await Promise.all([work(), work(), work()]);
    if (stopFlag) { st.textContent = 'Parado.'; return; }
    // 2) Mezcla: voces nuevas + un poco del sonido original de fondo
    st.textContent = 'Mezclando el audio…';
    const off = new OfflineAudioContext(1, Math.ceil(total * RATE), RATE);
    const bgv = +$('dubBg').value / 100;
    if (bgv > 0) { const s = off.createBufferSource(), gn = off.createGain(); s.buffer = audioBuf; gn.gain.value = bgv; s.connect(gn).connect(off.destination); s.start(0); }
    clips.forEach((c, i) => { if (!c) return; const s = off.createBufferSource(); s.buffer = c; s.connect(off.destination); s.start(segs[i].a); });
    const mix = (await off.startRendering()).getChannelData(0);
    bar('dubBar2', 85);
    // Subtítulos en español
    const srt = segs.map((g, i) => (i + 1) + '\n' + fmt(g.a) + ' --> ' + fmt(g.b) + '\n' + (g.es || '').trim()).join('\n\n') + '\n';
    const base = (videoFile.name.replace(/\.[^.]+$/, '') || 'video') + ' - español';
    link('dubSrt', new Blob([srt], { type: 'text/plain' }), base + '.srt');
    try { link('dubMp3', await mp3Blob(mix, RATE), base + '.mp3'); $('dubMp3').hidden = false; } catch (e) { $('dubMp3').hidden = true; }
    // 3) Unir el audio nuevo con la imagen del video
    const ff = await getFFmpeg(st);
    st.textContent = 'Uniendo el audio en español con el video…';
    ff.on('progress', ({ progress }) => bar('dubBar2', 85 + Math.round(Math.min(1, progress || 0) * 15)));
    await ff.writeFile('in.' + (videoFile.name.split('.').pop() || 'mp4'), new Uint8Array(await videoFile.arrayBuffer()));
    await ff.writeFile('dub.wav', new Uint8Array(await wavBlob(mix, RATE).arrayBuffer()));
    const inName = 'in.' + (videoFile.name.split('.').pop() || 'mp4');
    let code = await ff.exec(['-i', inName, '-i', 'dub.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', 'out.mp4']);
    if (code !== 0) code = await ff.exec(['-i', inName, '-i', 'dub.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-shortest', 'out.mp4']);
    if (code !== 0) throw new Error('unir');
    const out = await ff.readFile('out.mp4');
    const mp4 = new Blob([out.buffer], { type: 'video/mp4' });
    ['out.mp4', 'dub.wav', inName].forEach(n => ff.deleteFile(n).catch(() => { }));
    link('dubMp4', mp4, base + '.mp4');
    $('dubVideo').src = $('dubMp4').href; $('dubVideo').hidden = false;
    $('dubDl').hidden = false; bar('dubBar2', 100);
    st.textContent = '¡Listo! Tu video ya habla en español.' + (failed ? ' (' + failed + ' frases no se pudieron doblar.)' : '');
  } catch (e) {
    console.error(e);
    st.textContent = e.message === 'voces'
      ? 'No se pudieron crear las voces. Esta parte funciona en Microsoft Edge: abre la página ahí e inténtalo otra vez.'
      : e.message === 'unir'
        ? 'Se creó el audio, pero no se pudo unir con el video. Descarga el MP3 y los subtítulos y únelos en tu editor.'
        : 'Algo falló: ' + (e.message || e);
    if ($('dubMp3').href && e.message === 'unir') $('dubDl').hidden = false;
  } finally { $('dubMake').disabled = false; setTimeout(() => $('dubBar2').hidden = true, 1200); }
};

// Al cerrar la página se borra todo
window.addEventListener('pagehide', e => { if (!e.persisted) { urls.forEach(u => URL.revokeObjectURL(u)); segs = []; audioBuf = null; } });
