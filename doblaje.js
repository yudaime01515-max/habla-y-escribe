// 🌎 Traducir video: video en otro idioma → doblado al español (voz de hombre o mujer) + subtítulos.
// Trabaja por capítulos de 10 minutos y al final los une en un solo video.
import { synthChunk, listVoices } from './edgevoz.js';
import { memGet, memPut, transcribe, stopLocal, getFFmpeg, mountFile, audioPiece, decodeMp3 } from './transcribir.js';
import { clusterSpeakers } from './speakers.js';
import { startTranslator } from './traductor.js';

const $ = id => document.getElementById(id);
const toast = m => { const t = $('toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); };
const WHISPER_LANG = { zh: 'chinese', en: 'english', ja: 'japanese', ko: 'korean', pt: 'portuguese', fr: 'french', de: 'german', it: 'italian', ru: 'russian', ar: 'arabic', hi: 'hindi', tr: 'turkish', id: 'indonesian', vi: 'vietnamese', th: 'thai', nl: 'dutch' };
const RATE = 24000, BLOCK = 600;
let segs = [], total = 0, videoFile = null, stopFlag = false, chars = [], allVoices = [];
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } } };

/* ---------- Motor: Turbo en la nube o en tu PC ---------- */
const ALT_DUB={cloudflare:['Cloudflare','https://dash.cloudflare.com/','Workers AI: cuota diaria gratuita compartida. Introduce un token con permiso Workers AI y tu Account ID.'],deepgram:['Deepgram','https://console.deepgram.com/','El plan de prueba tiene crédito inicial; verifica el saldo antes de procesar.'],assemblyai:['AssemblyAI','https://www.assemblyai.com/dashboard/','El plan de prueba tiene crédito inicial; verifica el saldo antes de procesar.']};
const altKeys={};
export function wireEngine(selId, boxId, keyId) {
  const sel = $(selId), box = $(boxId), key = $(keyId);
  key.value = store.get('hye-groq', '');
  sel.value = store.get(selId==='dubModel'?'hye-dub-engine-v2':'hye-engine', store.get('hye-engine',key.value ? 'groq' : 'Xenova/whisper-base'));
  if (!sel.value) sel.value = 'Xenova/whisper-base';
  const isDub=selId==='dubModel'; let prior='';
  const upd = () => { box.hidden = sel.value !== 'groq';
    if(isDub){const alt=ALT_DUB[sel.value]; $('dubAltBox').hidden=!alt;store.set('hye-dub-engine-v2',sel.value);
      if(alt){if(prior!==sel.value){$('dubAltKey').value=altKeys[sel.value]||'';prior=sel.value;}$('dubAltLabel').textContent='Clave API de '+alt[0];$('dubAccountBox').hidden=sel.value!=='cloudflare';$('dubAltHelp').replaceChildren(document.createTextNode(alt[2]+' '));const a=document.createElement('a');a.href=alt[1];a.target='_blank';a.rel='noopener';a.textContent='Panel oficial de '+alt[0];$('dubAltHelp').append(a);}
    }if(!ALT_DUB[sel.value])store.set('hye-engine',sel.value); };
  sel.addEventListener('change', () => { upd(); if(!ALT_DUB[sel.value])document.querySelectorAll('.engineSel').forEach(s => { if (s !== sel && !(s.id==='dubModel'&&ALT_DUB[s.value])) { s.value = sel.value; s.dispatchEvent(new Event('sync')); } }); });
  if(isDub)$('dubAltKey').addEventListener('input',()=>{if(ALT_DUB[sel.value])altKeys[sel.value]=$('dubAltKey').value.trim();});
  sel.addEventListener('sync', upd);
  key.addEventListener('input', () => { store.set('hye-groq', key.value.trim()); document.querySelectorAll('.groqKey').forEach(k => { if (k !== key) k.value = key.value; }); });
  upd();
}
export function engineOpts(selId, keyId) {
  const v = $(selId).value, key = $(keyId).value.trim();
  if (v === 'groq') { if (!key) throw new Error('falta-clave'); return { engine: 'groq', key }; }
  if(selId==='dubModel'&&ALT_DUB[v]){const altKey=$('dubAltKey').value.trim(),account=$('dubAccount').value.trim();if(!altKey)throw new Error('Pega la clave de '+ALT_DUB[v][0]);if(v==='cloudflare'&&!/^[a-f0-9]{32}$/i.test(account))throw new Error('Introduce el Account ID válido de Cloudflare');return {engine:v,key:altKey,account};}
  return { engine: 'local', model: v };
}
wireEngine('dubModel', 'dubKeyBox', 'dubKey');

/* ---------- Voces ---------- */
const FALLBACK = [['es-PE-AlexNeural', 'Male'], ['es-MX-JorgeNeural', 'Male'], ['es-CO-GonzaloNeural', 'Male'], ['es-CL-LorenzoNeural', 'Male'], ['es-AR-TomasNeural', 'Male'], ['es-ES-AlvaroNeural', 'Male'], ['es-US-AlonsoNeural', 'Male'],
  ['es-PE-CamilaNeural', 'Female'], ['es-MX-DaliaNeural', 'Female'], ['es-CO-SalomeNeural', 'Female'], ['es-CL-CatalinaNeural', 'Female'], ['es-AR-ElenaNeural', 'Female'], ['es-ES-ElviraNeural', 'Female'], ['es-US-PalomaNeural', 'Female']].map(([id, gender]) => ({ id, gender, lang: id.slice(0, 5) }));
const country = l => { try { return new Intl.DisplayNames(['es'], { type: 'region' }).of(l.split('-')[1]); } catch (e) { return l; } };
function fillVoices(list) {
  const es = list.filter(v => v.lang.startsWith('es-') || /Multilingual/.test(v.id));
  allVoices = es;
  const opt = v => `<option value="${v.id}">${v.id.split('-').slice(2).join('-').replace(/Neural$/, '').replace(/Multilingual/, ' (multilingüe)')} · ${/Multilingual/.test(v.id) ? 'multilingüe' : country(v.lang)}</option>`;
  $('dubMale').innerHTML = es.filter(v => v.gender === 'Male').map(opt).join('');
  $('dubFemale').innerHTML = es.filter(v => v.gender === 'Female').map(opt).join('');
  $('dubMale').value = store.get('hye-dub-m', 'es-PE-AlexNeural'); if (!$('dubMale').value) $('dubMale').selectedIndex = 0;
  $('dubFemale').value = store.get('hye-dub-f', 'es-PE-CamilaNeural'); if (!$('dubFemale').value) $('dubFemale').selectedIndex = 0;
}
const vLabel = v => v.id.split('-').slice(2).join('-').replace(/Neural$/, '').replace(/Multilingual/, ' (multilingüe)') + ' · ' + (/Multilingual/.test(v.id) ? 'multilingüe' : country(v.lang)) + (v.gender === 'Female' ? ' 👩' : ' 👨');
fillVoices(FALLBACK);
listVoices().then(fillVoices).catch(() => { });
$('dubMale').onchange = () => store.set('hye-dub-m', $('dubMale').value);
$('dubFemale').onchange = () => store.set('hye-dub-f', $('dubFemale').value);
$('dubBg').oninput = () => $('dubBgV').textContent = $('dubBg').value === '0' ? '0% (se quita)' : $('dubBg').value + '%';

/* ---------- Archivo ---------- */
const drop = $('dubDrop'), fileIn = $('dubFile');
const jobKey = f => [f.name, f.size, f.lastModified].join('|');
const saveJob = () => { if (videoFile && segs.length) memPut('trab', [[jobKey(videoFile), { segs, total, from: $('dubFrom').value, chars }]]); };
const showName = async () => {
  videoFile = fileIn.files[0] || null; $('dubName').textContent = videoFile ? ('✔ ' + videoFile.name + ' · ' + (videoFile.size / 1048576).toFixed(1) + ' MB') : '';
  const b = $('dubResume'); b.hidden = true;
  if (!videoFile) return;
  const job = await memGet('trab', jobKey(videoFile), 30);
  if (!job || !job.segs || !job.segs.length) return;
  b.textContent = '♻️ Ya traduciste este video (' + job.segs.length + ' frases). Abrir esa traducción sin esperar';
  b.hidden = false;
  b.onclick = () => {
    segs = job.segs; total = job.total; if (job.from) $('dubFrom').value = job.from;
    const oldNames = job.chars || []; chars = oldNames;
    makeChars(); renderTable(); $('dubReview').hidden = false; b.hidden = true; showFix();
    $('dubState').textContent = '¡Listo! Abrí tu traducción guardada: ' + segs.length + ' frases. Revísalas abajo y luego crea el video doblado.';
    $('dubReview').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
};
fileIn.onchange = showName;
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (!f) return; const dt = new DataTransfer(); dt.items.add(f); fileIn.files = dt.files; showName(); });

const fmt = (x, sep = ',') => { x = Math.max(0, x); const h = Math.floor(x / 3600), m = Math.floor(x % 3600 / 60), s = Math.floor(x % 60), ms = Math.round((x % 1) * 1000); const p = (n, l = 2) => String(n).padStart(l, '0'); return p(h) + ':' + p(m) + ':' + p(s) + sep + p(Math.min(ms, 999), 3); };
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const bar = (id, pct) => { $(id).hidden = false; if (pct != null) $(id).firstElementChild.style.width = pct + '%'; };
$('dubStop').onclick = () => { stopFlag = true; stopLocal(); $('dubState').textContent = 'Parando…'; };

/* ---------- Que la PC no se duerma mientras trabaja ---------- */
let wake = null, wakeWant = 0;
async function keepAwake(on) {
  wakeWant = Math.max(0, wakeWant + (on ? 1 : -1));
  try {
    if (wakeWant && !wake && 'wakeLock' in navigator && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => wake = null); }
    if (!wakeWant && wake) { await wake.release(); wake = null; }
  } catch (e) { }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeWant && !wake) { wakeWant--; keepAwake(true); } });

/* ---------- Paso 1: escuchar y traducir, capítulo por capítulo ---------- */
$('dubGo').onclick = async () => {
  if (!videoFile) { toast('Primero elige un video'); return; }
  const from = $('dubFrom').value, st = $('dubState');
  let eng;
  try { eng = engineOpts('dubModel', 'dubKey'); } catch (e) { st.textContent = e.message==='falta-clave'?'⚡ Pega tu clave de Groq.':e.message; (ALT_DUB[$('dubModel').value]?$('dubAltKey'):$('dubKey')).focus(); return; }
  stopFlag = false; $('dubGo').disabled = true; $('dubStop').hidden = false; $('dubReview').hidden = true;
  keepAwake(true);
  // El traductor se prepara al toque del botón (sin esperar: mientras tanto ya empieza a escuchar)
  const translator = startTranslator(from, { key: $('dubKey').value.trim(), onStatus: t => st.textContent = t });
  try {
    segs = [];
    const trQueue = []; let trDone = 0, trTotal = 0;
    // Mientras escucha el capítulo siguiente, va traduciendo el anterior
    let chain = Promise.resolve();
    const translateSegs = list => (chain = chain.then(async () => {
      if (!list.length) return;
      let out = [], counted = 0;
      if (!stopFlag) {
        try { out = await translator.translateMany(list.map(g => g.t), { onProgress: n => { trDone += n; counted += n; }, shouldStop: () => stopFlag }); }
        catch (e) { console.warn('traducción falló', e); }
      }
      const by = translator.using;
      // si se tocó Parar o falló, las que faltan quedan en el original y marcadas para "Mejorar"
      list.forEach((g, k) => { g.es = out[k] || g.t; g.by = out[k] ? by : 'falta'; g.who = g.f0 > 165 ? 'F' : 'M'; });
      trDone += list.length - counted;
    }));
    const res = await transcribe(videoFile, {
      ...eng, language: WHISPER_LANG[from], langCode: from, speakers: $('dubChars').checked,
      onStatus: (t, p) => { st.textContent = t; bar('dubBar', p); },
      shouldStop: () => stopFlag,
      onPiece: list => { trTotal += list.length; trQueue.push(translateSegs(list)); }
    });
    total = res.total;
    st.textContent = 'Terminando de traducir…';
    const tick = setInterval(() => { st.textContent = 'Terminando de traducir… ' + trDone + ' de ' + trTotal + ' frases (traductor: ' + (translator.using || '…') + ')' + (translator.note ? ' · ' + translator.note : ''); }, 1500);
    try { await Promise.all(trQueue); } finally { clearInterval(tick); }
    segs = res.segs;
    if (!segs.length) { st.textContent = stopFlag ? 'Parado.' : 'No encontré voces en ese video.'; return; }
    makeChars();
    renderTable();
    $('dubReview').hidden = false;
    if (!stopFlag) saveJob();
    showFix();
    st.textContent = (stopFlag ? 'Parado. ' : '¡Listo! ') + segs.length + ' frases traducidas (' + Math.max(1, Math.round(total / 60)) + ' min de video, traductor: ' + translator.using + '). Revísalas abajo y luego crea el video doblado.';
    $('dubReview').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    console.error(e);
    st.textContent = e.message === 'clave' ? '⚡ La clave de Groq no es válida. Revísala o saca una nueva en console.groq.com/keys.' : 'No se pudo: ' + (e.message || e);
  } finally { keepAwake(false); $('dubGo').disabled = false; $('dubStop').hidden = true; setTimeout(() => $('dubBar').hidden = true, 800); }
};

/* ---------- Personajes ---------- */
const PREF = {
  M: ['es-PE-AlexNeural', 'es-MX-JorgeNeural', 'es-CO-GonzaloNeural', 'es-AR-TomasNeural', 'es-CL-LorenzoNeural', 'es-ES-AlvaroNeural', 'es-US-AlonsoNeural', 'es-VE-SebastianNeural', 'es-UY-MateoNeural', 'es-BO-MarceloNeural', 'es-CR-JuanNeural', 'es-DO-EmilioNeural'],
  F: ['es-PE-CamilaNeural', 'es-CL-CatalinaNeural', 'es-MX-DaliaNeural', 'es-CO-SalomeNeural', 'es-AR-ElenaNeural', 'es-ES-ElviraNeural', 'es-US-PalomaNeural', 'es-VE-PaolaNeural', 'es-UY-ValentinaNeural', 'es-BO-SofiaNeural', 'es-CR-MariaNeural', 'es-DO-RamonaNeural']
};
function makeChars() {
  const useChars = $('dubChars').checked && segs.some(g => g.emb);
  $('dubCharsBox').hidden = !useChars;
  if (!useChars) { chars = []; return; }
  const found = clusterSpeakers(segs, +$('dubSep').value / 100);
  const used = { M: [$('dubMale').value], F: [$('dubFemale').value] };
  const pool = g => { const have = new Set(allVoices.map(v => v.id)); return [...used[g], ...PREF[g].filter(x => have.has(x) || !allVoices.length), ...allVoices.filter(v => v.gender === (g === 'F' ? 'Female' : 'Male')).map(v => v.id)]; };
  const old = chars, out = [], taken = new Set();
  found.forEach((c, i) => {
    const prev = old[i], g = c.gender, p = pool(g);
    const voice = (prev && prev.gender === g && prev.voice && !taken.has(prev.voice) && prev.voice) || p.find(v => !taken.has(v)) || p[0];
    taken.add(voice);
    const name = (prev && prev.name && !/^Personaje \d+$/.test(prev.name)) ? prev.name : 'Personaje ' + (i + 1);
    out.push({ ...c, voice, name, tono: prev && prev.gender === g ? prev.tono || '' : '' });
  });
  chars = out;
  segs.forEach(g => g.who = chars[g.spk] ? chars[g.spk].gender : g.who);
  renderChars();
}
const TONOS = [['', 'Normal'], ['nina', 'Niña'], ['nino', 'Niño'], ['anciano', 'Anciano/a'], ['grave', 'Grave']];
const TONO_FX = { nina: { pitch: 35, rate: 8 }, nino: { pitch: 35, rate: 8 }, anciano: { pitch: -10, rate: -8 }, grave: { pitch: -20, rate: 0 } };
function renderChars() {
  const opts = sel => allVoices.map(v => `<option value="${v.id}"${v.id === sel ? ' selected' : ''}>${vLabel(v)}</option>`).join('');
  $('dubCharList').innerHTML = chars.map((c, i) => `<div class="charrow">
    <button class="btn" data-play="${i}" title="Escuchar">▶</button>
    <input data-name="${i}" value="${esc(c.name)}" aria-label="Nombre del personaje ${i + 1}">
    <select data-voice="${i}" aria-label="Voz de ${esc(c.name)}">${opts(c.voice)}</select>
    <select data-tono="${i}" aria-label="Tono de ${esc(c.name)}">${TONOS.map(([v, l]) => `<option value="${v}"${(c.tono || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <span class="small">${c.gender === 'F' ? '👩' : '👨'} ${c.lines} frases · ${Math.round(c.time / 60) || '<1'} min</span></div>`).join('');
  $('dubCharList').querySelectorAll('[data-name]').forEach(x => x.oninput = () => { chars[+x.dataset.name].name = x.value; refreshWhoSelects(); });
  $('dubCharList').querySelectorAll('[data-voice]').forEach(x => x.onchange = () => chars[+x.dataset.voice].voice = x.value);
  $('dubCharList').querySelectorAll('[data-tono]').forEach(x => x.onchange = () => {
    const c = chars[+x.dataset.tono]; c.tono = x.value;
    // para niña, una voz de mujer
    if (x.value === 'nina' && !/(Dalia|Camila|Catalina|Salome|Elena|Elvira|Paloma|Paola|Valentina|Sofia|Maria|Ramona)/.test(c.voice)) { c.voice = allVoices.some(v => v.id === 'es-MX-DaliaNeural') || !allVoices.length ? 'es-MX-DaliaNeural' : (allVoices.find(v => v.gender === 'Female') || {}).id || c.voice; renderChars(); }
  });
  $('dubCharList').querySelectorAll('[data-play]').forEach(b => b.onclick = () => playSample(chars[+b.dataset.play].sample, b));
}
let sampleAudio = null;
async function playSample(i, btn) {
  try {
    btn.textContent = '…';
    const ff = await getFFmpeg(); const path = await mountFile(ff, videoFile);
    const g = segs[i], bytes = await audioPiece(ff, path, g.a, Math.min(8, g.b - g.a + 0.2), 24000, '64k');
    if (sampleAudio) sampleAudio.pause();
    sampleAudio = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' })));
    sampleAudio.onended = () => btn.textContent = '▶';
    await sampleAudio.play(); btn.textContent = '⏸';
  } catch (e) { btn.textContent = '▶'; toast('No se pudo reproducir la muestra'); }
}
// Manhwa o documental con un solo narrador: todos los "personajes" con la misma voz
$('dubOneVoice').onclick = () => { if (!chars.length) return; const v = $('dubMale').value; chars.forEach(c => { c.voice = v; c.tono = ''; }); renderChars(); toast('Listo: todos con la voz ' + v.split('-').slice(2).join('-').replace(/Neural$/, '')); };
$('dubSep').onchange = () => { if (!segs.length) return; makeChars(); renderTable(); toast('Personajes repartidos de nuevo: ' + chars.length); };
function whoOptions(g) {
  if (chars.length) return chars.map((c, k) => `<option value="${k}"${g.spk === k ? ' selected' : ''}>${c.gender === 'F' ? '👩' : '👨'} ${esc(c.name)}</option>`).join('');
  return `<option value="M"${g.who === 'M' ? ' selected' : ''}>👨 Hombre</option><option value="F"${g.who === 'F' ? ' selected' : ''}>👩 Mujer</option>`;
}
function refreshWhoSelects() { $('dubTable').querySelectorAll('select').forEach(s => { const g = segs[+s.dataset.w]; s.innerHTML = whoOptions(g); }); }

function renderTable() {
  const MAX = 400; // con videos muy largos se muestran las primeras frases para no trabar la página
  const rows = segs.slice(0, MAX).map((g, i) => `<tr>
    <td class="tm">${fmt(g.a).slice(0, 8)}</td>
    <td style="width:100%"><div class="orig">${esc(g.t)}</div><textarea data-i="${i}" aria-label="Traducción ${i + 1}">${esc(g.es || '')}</textarea></td>
    <td><select data-w="${i}" aria-label="Quién habla">${whoOptions(g)}</select></td></tr>`).join('');
  $('dubTable').innerHTML = rows + (segs.length > MAX ? `<tr><td colspan="3" class="small">… y ${segs.length - MAX} frases más (se doblan igual; aquí solo se muestran las primeras ${MAX} para que la página no se trabe).</td></tr>` : '');
  $('dubTable').querySelectorAll('textarea').forEach(t => t.oninput = () => segs[+t.dataset.i].es = t.value);
  $('dubTable').querySelectorAll('select').forEach(s => s.onchange = () => { const g = segs[+s.dataset.w]; if (chars.length) { g.spk = +s.value; g.who = chars[g.spk].gender; } else g.who = s.value; });
}

/* ---------- Mejorar las frases que tradujo la IA floja ---------- */
const weak = () => segs.filter(g => g.by === 'IA en la página' || g.by === 'falta' || g.by == null);
function showFix() {
  const n = weak().length, b = $('dubFix');
  b.hidden = !n; b.textContent = '🔁 Mejorar la traducción de ' + n + ' frases (con el traductor del navegador o Groq)';
}
$('dubFix').onclick = async () => {
  const list = weak(); if (!list.length) return;
  const st = $('dubFixState'), b = $('dubFix'); b.disabled = true; stopFlag = false;
  const translator = startTranslator($('dubFrom').value, { key: $('dubKey').value.trim(), onStatus: x => st.textContent = x });
  let done = 0, good = 0;
  try {
    for (let i = 0; i < list.length && !stopFlag; i += 40) {
      const part = list.slice(i, i + 40);
      const out = await translator.translateMany(part.map(g => g.t), { force: true, noLocal: true, onProgress: n => { done += n; st.textContent = 'Mejorando… ' + done + ' de ' + list.length + ' frases (traductor: ' + translator.using + ')' + (translator.note ? ' · ' + translator.note : ''); }, shouldStop: () => stopFlag });
      part.forEach((g, k) => { if (out[k]) { g.es = out[k]; g.by = translator.using; good++; } });
      if (i % 400 === 0) saveJob();
    }
    saveJob(); renderTable();
    const bad = list.length - good;
    st.textContent = '✔ Listo: ' + good + ' frases mejoradas.' + (bad ? ' ' + bad + ' no se pudieron: vuelve a tocar el botón en un rato.' : ' Revísalas y crea el video.');
  } catch (e) {
    console.warn(e); saveJob(); renderTable();
    st.textContent = e.message === 'sin-traductor-bueno' ? '⏳ El traductor del navegador y Groq no responden ahora. Lo mejorado (' + good + ') quedó guardado; vuelve a tocar el botón en un rato.' : 'No se pudo: ' + (e.message || e);
  } finally { b.disabled = false; showFix(); }
};

/* ---------- Paso 2: doblar por capítulos y unir ---------- */
const sg = (n, u) => (n >= 0 ? '+' : '') + Math.round(n) + u;
// Intensidad: imita si en el original gritan, susurran, preguntan o exclaman
function feel(g) {
  let rate = 0, pitch = 0, vol = 0;
  const med = g._med || 0;
  if (med && g.rms) {
    const r = g.rms / med;
    if (r > 1.6) { rate += 7; pitch += 4; vol += 25; } else if (r > 1.25) { rate += 3; pitch += 2; vol += 10; }
    else if (r < 0.55) { rate -= 6; pitch -= 2; vol -= 20; } else if (r < 0.75) { rate -= 3; vol -= 8; }
  }
  const t = (g.es || '').trim();
  if (/[!¡]/.test(t)) { rate += 4; pitch += 3; vol += 10; }
  if (/\?\s*$/.test(t)) pitch += 3;
  if (/(\.\.\.|…)\s*$/.test(t)) rate -= 5;
  const tf = chars.length && chars[g.spk] && TONO_FX[chars[g.spk].tono];
  if (tf) { rate += tf.rate; pitch += tf.pitch; }
  return { rate, pitch, vol };
}
async function clipFor(text, voice, rate, fe = { pitch: 0, vol: 0 }) {
  const blob = await synthChunk(text, { voice, rate: sg(rate, '%'), pitch: sg(fe.pitch, 'Hz'), volume: sg(Math.max(-50, Math.min(50, fe.vol)), '%') });
  return new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
}
function wavBytes(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Uint8Array(buf);
}
const urls = [];
const link = (id, blob, name) => { const u = URL.createObjectURL(blob); urls.push(u); $(id).href = u; $(id).download = name; $(id).hidden = false; };

$('dubMake').onclick = async () => {
  if (!segs.length || !videoFile) return;
  saveJob();
  const st = $('dubState2'), male = $('dubMale').value, female = $('dubFemale').value, bgv = +$('dubBg').value / 100;
  $('dubMake').disabled = true; $('dubDl').hidden = true; $('dubVideo').hidden = true; stopFlag = false;
  // borrar los enlaces del video anterior, para no descargar uno viejo por error
  ['dubMp4', 'dubSrt', 'dubMp3'].forEach(id => { $(id).hidden = true; $(id).removeAttribute('href'); });
  urls.splice(0).forEach(u => URL.revokeObjectURL(u));
  const nB = Math.ceil(total / BLOCK), clips = new Array(segs.length), aac = [];
  // volumen típico de cada personaje, para saber cuándo grita o susurra
  const groups = {}; segs.forEach(g => { const k = chars.length ? 'c' + g.spk : g.who; (groups[k] = groups[k] || []).push(g.rms || 0); });
  const meds = {}; for (const k in groups) { const a = groups[k].filter(Boolean).sort((x, y) => x - y); meds[k] = a.length ? a[Math.floor(a.length / 2)] : 0; }
  segs.forEach(g => g._med = meds[chars.length ? 'c' + g.spk : g.who]);
  let failed = 0, made = 0, cursor = 0, cps = 14.5;
  // Capítulos ya hechos se guardan (si se corta, se sigue desde ahí). La clave cambia si cambias voces, tonos, volumen o traducciones.
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  const dkey = 'dub|' + jobKey(videoFile) + '|' + hash(JSON.stringify([male, female, bgv, $('dubAmb') && $('dubAmb').checked, $('dubMaxRate') && $('dubMaxRate').value, chars.map(c => [c.voice, c.tono || '']), segs.map(g => [g.es, g.spk, g.who])]));
  const saved = (await memGet('trab', dkey, 7)) || { done: [] };
  await keepAwake(true);
  const maxRate = +($('dubMaxRate') ? $('dubMaxRate').value : 35);
  const amb = $('dubAmb') && $('dubAmb').checked ? 0.55 : 0;
  try {
    const ff = await getFFmpeg(t => st.textContent = t);
    const path = await mountFile(ff, videoFile);
    for (let b = 0; b < nB && !stopFlag; b++) {
      const bs = b * BLOCK, be = Math.min(total, bs + BLOCK);
      // ¿este capítulo ya estaba hecho? se usa lo guardado
      const prev = saved.done[b];
      if (prev && prev.aac) {
        aac.push(prev.aac); cursor = prev.cursor; cps = prev.cps || cps;
        prev.frases.forEach(([i, p, rate, dur]) => { segs[i].p = p; segs[i].rate = rate; segs[i]._dur = dur; });
        made += segs.filter(g => g.a >= bs && g.a < be).length;
        st.textContent = 'Capítulo ' + (b + 1) + ' de ' + nB + ': ya estaba hecho ✔'; bar('dubBar2', Math.round(made * 90 / segs.length));
        continue;
      }
      // frases del capítulo anterior (ya guardado) que siguen sonando en este: se vuelven a crear
      if (b && saved.done[b - 1]) for (const [i, p, rate, dur] of saved.done[b - 1].frases) if (p + dur > bs && !clips[i]) {
        const g = segs[i], voice = chars.length && chars[g.spk] ? chars[g.spk].voice : (g.who === 'F' ? female : male), fe = feel(g);
        try { clips[i] = await clipFor((g.es || '').trim(), voice, rate, fe); } catch (e) { }
      }
            // 1) Voces de las frases que empiezan en este capítulo (3 a la vez)
      const idx = segs.map((g, i) => i).filter(i => segs[i].a >= bs && segs[i].a < be);
      // Plan: cada frase busca entrar en su espacio (empieza junto con la boca); si venimos atrasados, se acelera un poco para alcanzar
      { let cur = cursor;
        idx.forEach((i, k) => { const g = segs[i], txt = (g.es || '').trim(); if (!txt) { g.rate = 0; return; }
          const est = txt.length / cps, nextA = (i + 1 < segs.length ? segs[i + 1].a : total);
          const lag = Math.max(0, cur - g.a), room = Math.max(0.5, nextA - g.a - lag);
          g.rate = Math.max(0, Math.min(maxRate, Math.round((est / room - 1) * 100) + 2));
          cur = Math.max(g.a, cur) + est / (1 + g.rate / 100) + 0.06; }); }
      let next = 0; const spoken = { chars: 0, secs: 0 };
      const work = async () => {
        while (next < idx.length && !stopFlag) {
          const i = idx[next++], g = segs[i], text = (g.es || '').trim();
          if (text) {
            const voice = chars.length && chars[g.spk] ? chars[g.spk].voice : (g.who === 'F' ? female : male), fe = feel(g);
            // si una voz falla, se espera 1.5 s y se pide una vez más
            const clip = async (r) => { try { return await clipFor(text, voice, r, fe); } catch (e) { await new Promise(z => setTimeout(z, 1500)); return clipFor(text, voice, r, fe); } };
            try {
              const slot = Math.max(0.5, (i + 1 < segs.length ? segs[i + 1].a : total) - g.a);
              let r = Math.max(-15, Math.min(maxRate + 8, (g.rate || 0) + fe.rate));
              let c = await clip(r);
              if (c.duration > slot * 1.08 && r < maxRate) { r = Math.min(maxRate, Math.ceil((c.duration / slot) * (100 + r)) - 100 + 3); c = await clip(r); }
              clips[i] = c; g.rate = r; g._dur = c.duration;
              spoken.chars += text.length; spoken.secs += c.duration * (1 + r / 100);
            } catch (e) { failed++; if (!made && failed >= 3) throw new Error('voces'); }
          }
          made++;
          st.textContent = 'Capítulo ' + (b + 1) + ' de ' + nB + ': creando voces en español… (' + made + ' de ' + segs.length + ' frases)';
          bar('dubBar2', Math.round(made * 90 / segs.length));
        }
      };
      await Promise.all([work(), work(), work(), work(), work()]);
      if (stopFlag) break;
      // letras por segundo reales de esta voz: se usa en el capítulo siguiente (menos frases creadas dos veces)
      if (spoken.secs > 5) cps = Math.max(9, Math.min(22, spoken.chars / spoken.secs));
      // Acomodar las frases una tras otra (sin encimarse): si una se alarga, la siguiente espera un poquito
      for (const i of idx) { const g = segs[i]; g.p = Math.max(g.a, cursor); if (clips[i]) cursor = g.p + clips[i].duration + 0.06; }
      // 2) Mezcla del capítulo (incluye la cola de frases que vienen del capítulo anterior)
      st.textContent = 'Capítulo ' + (b + 1) + ' de ' + nB + ': mezclando…';
      const len = be - bs, off = new OfflineAudioContext(1, Math.ceil(len * RATE), RATE);
      if (bgv > 0 || amb > 0) {
        const bg = await decodeMp3(await audioPiece(ff, path, bs, len, RATE, '64k'), RATE);
        const s = off.createBufferSource(), gn = off.createGain(); s.buffer = bg; s.connect(gn).connect(off.destination); s.start(0);
        if (bgv > 0) gn.gain.value = bgv;
        else {
          // Efectos y música originales solo cuando nadie habla (se apaga donde hay voz en inglés o en español)
          const iv = [];
          segs.forEach((g, i) => { if (g.b > bs && g.a < be) iv.push([g.a - 0.12 - bs, g.b + 0.12 - bs]);
            const c = clips[i], p = g.p ?? g.a; if (c && p < be && p + c.duration > bs) iv.push([p - 0.05 - bs, p + c.duration + 0.05 - bs]); });
          iv.sort((x, y) => x[0] - y[0]); const m = [];
          for (const v of iv) { if (m.length && v[0] <= m[m.length - 1][1] + 0.25) m[m.length - 1][1] = Math.max(m[m.length - 1][1], v[1]); else m.push(v.slice()); }
          const G = gn.gain; G.setValueAtTime(amb, 0);
          for (const [a0, b0] of m) { const a1 = Math.max(0.01, a0), b1 = Math.min(len, b0); if (b1 <= a1) continue;
            G.setValueAtTime(amb, Math.max(0, a1 - 0.08)); G.linearRampToValueAtTime(0, a1); G.setValueAtTime(0, b1); G.linearRampToValueAtTime(amb, Math.min(len, b1 + 0.15)); }
        }
      }
      segs.forEach((g, i) => {
        const c = clips[i], p = g.p ?? g.a; if (!c || p >= be || p + c.duration <= bs) return;
        const s = off.createBufferSource(); s.buffer = c; s.connect(off.destination);
        if (p >= bs) s.start(p - bs); else s.start(0, bs - p);
      });
      const mix = (await off.startRendering()).getChannelData(0);
      await ff.writeFile('blk.wav', wavBytes(mix, RATE));
      await ff.exec(['-hide_banner', '-i', 'blk.wav', '-c:a', 'aac', '-b:a', '64k', '-f', 'adts', 'blk.aac']);
      const blk = new Blob([await ff.readFile('blk.aac')], { type: 'audio/aac' });
      aac.push(blk);
      // guardar este capítulo terminado
      saved.done[b] = { aac: blk, cursor, cps, frases: idx.filter(i => clips[i]).map(i => [i, segs[i].p, segs[i].rate || 0, clips[i].duration]) };
      memPut('trab', [[dkey, saved]]);
      await ff.deleteFile('blk.wav'); await ff.deleteFile('blk.aac');
      // liberar memoria de las voces ya usadas
      segs.forEach((g, i) => { if (clips[i] && (g.p ?? g.a) + clips[i].duration < be) clips[i] = null; });
    }
    if (stopFlag) { st.textContent = 'Parado. Lo avanzado quedó guardado: al tocar "Crear video doblado" otra vez, sigue desde ahí.'; return; }
    // 3) Unir todos los capítulos + subtítulos
    const srt = segs.map((g, i) => (i + 1) + '\n' + fmt(g.p ?? g.a) + ' --> ' + fmt(Math.max(g.b, (g.p ?? g.a) + 1)) + '\n' + (chars.length && chars[g.spk] && !/^Personaje /.test(chars[g.spk].name) ? '(' + chars[g.spk].name + ') ' : '') + (g.es || '').trim()).join('\n\n') + '\n';
    const base = (videoFile.name.replace(/\.[^.]+$/, '') || 'video') + ' - español';
    link('dubSrt', new Blob([srt], { type: 'text/plain' }), base + '.srt');
    const dubAac = new Blob(aac, { type: 'audio/aac' });
    // el audio no se copia a la memoria de ffmpeg: se "monta" (ahorra mucha memoria en videos largos)
    try { await ff.unmount('/dub'); } catch (e) { }
    await ff.createDir('/dub').catch(() => { });
    await ff.mount('WORKERFS', { files: [new File([dubAac], 'dub.aac')] }, '/dub');
    const DUB = '/dub/dub.aac';
    if (total > 3 * 3600) link('dubMp3', dubAac, base + ' (audio).aac');
    else {
      await ff.exec(['-hide_banner', '-i', DUB, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', 'dub.m4a']);
      link('dubMp3', new Blob([(await ff.readFile('dub.m4a')).buffer], { type: 'audio/mp4' }), base + ' (audio).m4a');
      await ff.deleteFile('dub.m4a').catch(() => { });
    }
    bar('dubBar2', 92);
    if (videoFile.size > 1.2 * 1024 ** 3) {
      $('dubMp4').hidden = true; $('dubDl').hidden = false;
      st.textContent = 'Tu video es muy pesado para unirlo dentro del navegador. Descarga el audio en español y los subtítulos, y únelos al video en CapCut: pon el video, quítale el sonido y agrega este audio desde el segundo 0.';
      return;
    }
    st.textContent = 'Uniendo todos los capítulos con el video…';
    const onP = ({ progress }) => bar('dubBar2', 92 + Math.round(Math.min(1, progress || 0) * 8));
    ff.on('progress', onP);
    let code = await ff.exec(['-hide_banner', '-i', path, '-i', DUB, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'copy', '-bsf:a', 'aac_adtstoasc', '-shortest', '-movflags', '+faststart', 'out.mp4']);
    let ext = 'mp4';
    if (code !== 0) {
      // Videos .webm (VP9) no entran en MP4 sin recodificar: se guardan en .mkv, que acepta todo y se ve en VLC y en Mi Cine
      await ff.deleteFile('out.mp4').catch(() => { });
      code = await ff.exec(['-hide_banner', '-i', path, '-i', DUB, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'copy', '-shortest', 'out.mkv']);
      if (code === 0) ext = 'mkv';
    }
    if (code !== 0 && videoFile.size < 300 * 1024 ** 2) {
      await ff.deleteFile('out.mkv').catch(() => { });
      code = await ff.exec(['-hide_banner', '-i', path, '-i', DUB, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-c:a', 'copy', '-bsf:a', 'aac_adtstoasc', '-shortest', 'out.mp4']);
      ext = 'mp4';
    }
    ff.off('progress', onP);
    try { await ff.unmount('/dub'); } catch (e) { }
    if (code !== 0) throw new Error('unir');
    const out = await ff.readFile('out.' + ext); await ff.deleteFile('out.' + ext).catch(() => { });
    link('dubMp4', new Blob([out.buffer], { type: ext === 'mkv' ? 'video/x-matroska' : 'video/mp4' }), base + '.' + ext);
    $('dubVideo').src = $('dubMp4').href; $('dubVideo').hidden = false;
    $('dubDl').hidden = false; bar('dubBar2', 100);
    memPut('trab', [[dkey, { done: [] }]]);   // terminado bien: se borra lo guardado
    st.textContent = '¡Listo! Tu video ya habla en español (' + nB + ' capítulo' + (nB > 1 ? 's unidos' : '') + ').' + (failed ? ' (' + failed + ' frases no se pudieron doblar.)' : '');
  } catch (e) {
    console.error(e);
    st.textContent = e.message === 'voces'
      ? 'No se pudieron crear las voces. Esta parte funciona en Microsoft Edge: abre la página ahí e inténtalo otra vez.'
      : e.message === 'unir'
        ? 'Se creó el audio en español, pero no se pudo unir con el video. Descarga el audio y los subtítulos y únelos en CapCut.'
        : 'Algo falló: ' + (e.message || e);
    if (e.message === 'unir') { $('dubMp4').hidden = true; $('dubDl').hidden = false; }
  } finally { keepAwake(false); $('dubMake').disabled = false; setTimeout(() => $('dubBar2').hidden = true, 1200); }
};

// Al cerrar la página se borra todo
window.addEventListener('pagehide', e => { if (!e.persisted) { urls.forEach(u => URL.revokeObjectURL(u)); segs = []; } });
