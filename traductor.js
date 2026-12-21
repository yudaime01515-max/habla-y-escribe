import { memGetMany, memPut } from './transcribir.js';
// Traductor al español con 3 opciones, la mejor que esté lista:
// 1) el traductor que trae Chrome/Edge  2) la IA de Groq (si hay clave)  3) IA dentro de la página.
const NAMES = { en: 'inglés', zh: 'chino', ja: 'japonés', ko: 'coreano', pt: 'portugués', fr: 'francés', de: 'alemán', it: 'italiano', ru: 'ruso', ar: 'árabe', hi: 'hindi', tr: 'turco', id: 'indonesio', vi: 'vietnamita', th: 'tailandés', nl: 'neerlandés' };

// Se llama al toque del botón (Chrome exige un clic para bajar su traductor). No espera: devuelve al instante.
export function startTranslator(from, { key, onStatus = () => { } } = {}) {
  let chrome = null, chromeReady = false, chromeFailed = false, chromeFails = 0;
  try {
    if ('Translator' in self) {
      chrome = Translator.create({
        sourceLanguage: from, targetLanguage: 'es',
        monitor(m) { m.addEventListener('downloadprogress', e => onStatus('Bajando el traductor del navegador: ' + Math.round(e.loaded * 100) + '%')); }
      }).then(t => { chromeReady = true; return t; }).catch(() => { chromeFailed = true; return null; });
    } else chromeFailed = true;
  } catch (e) { chromeFailed = true; }

  let worker = null, wid = 0;
  const local = texts => new Promise((ok, ko) => {
    worker = worker || new Worker('tr-worker.js', { type: 'module' });
    const id = ++wid;
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'download') onStatus('Bajando el traductor con IA: ' + (m.loaded / 1048576).toFixed(0) + ' de ' + (m.total / 1048576).toFixed(0) + ' MB (solo la primera vez)');
      else if (m.id !== id) return;
      else if (m.type === 'done') ok(m.out);
      else if (m.type === 'error') ko(new Error(m.message));
    };
    worker.onerror = () => ko(new Error('No se pudo iniciar el traductor con IA'));
    worker.postMessage({ type: 'tr', id, from, texts });
  });

  const groq = async texts => {
    const numbered = texts.map((t, i) => (i + 1) + '. ' + t.replace(/\n/g, ' ')).join('\n');
    const body = {
      model: 'llama-3.3-70b-versatile', temperature: 0.1,
      messages: [
        { role: 'system', content: 'Eres traductor de doblaje para telenovelas y series. Traduce del ' + (NAMES[from] || from) + ' al español latino neutro. La traducción debe ser FIEL y COMPLETA: cada línea con todo su contenido y su sentido, sin resumir, sin acortar, sin omitir, sin agregar y sin suavizar nada. Conserva los nombres propios. Responde SOLO con las líneas numeradas, una por línea, mismo número, sin comentarios.' },
        { role: 'user', content: numbered }
      ]
    };
    for (let tries = 0; tries < 6; tries++) {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) {
        const txt = (await r.json()).choices[0].message.content || '';
        const map = {}; let last = 0;
        // si una traducción viene en 2 líneas, la segunda se une a la anterior (no se pierde)
        txt.split('\n').forEach(l => { const m = l.match(/^\s*(\d+)[.)]\s*(.*)$/); if (m && +m[1] >= 1 && +m[1] <= texts.length) { last = +m[1]; map[last] = m[2].trim(); } else if (last && l.trim()) map[last] += ' ' + l.trim(); });
        return texts.map((t, i) => map[i + 1] ?? '');
      }
      if (r.status === 429 || r.status >= 500) { const w = +(r.headers.get('retry-after') || 5); if (w > 60) throw new Error('groq cansado ' + w + ' s'); onStatus('⏳ Groq pide una pausa, sigo en ' + Math.ceil(w) + ' s…'); await new Promise(z => setTimeout(z, w * 1000 + 300)); continue; }
      throw new Error('groq ' + r.status);
    }
    throw new Error('groq sin respuesta');
  };

  let using = '', note = '';
  // ---- estado del traductor del navegador (se comparte entre capítulos) ----
  let chromeDead = false, revivals = 0, pauses = 0, consecFails = 0, grouping = true, groupMiss = 0, renewing = null;
  const sleep = ms => new Promise(z => setTimeout(z, ms));
  const visible = async () => {
    // si la pestaña está escondida, Edge la duerme: no se cuenta como falla, se espera a que vuelva
    while (typeof document !== 'undefined' && document.visibilityState === 'hidden') { note = '👀 vuelve a esta pestaña para que siga'; await sleep(1000); }
    if (note.startsWith('👀')) note = '';
  };
  const renew = () => renewing || (renewing = (async () => {
    try { const old = await chrome; old && old.destroy && old.destroy(); } catch (e) { }
    try {
      const n = await Promise.race([Translator.create({ sourceLanguage: from, targetLanguage: 'es' }), sleep(15000).then(() => { throw new Error('x'); })]);
      chrome = Promise.resolve(n);
    } catch (e) { console.warn('no se pudo renovar el traductor', e); }
  })().finally(() => renewing = null));
  // una llamada con límite de 20 s (el reloj se limpia al terminar)
  const call = async x => {
    const t = await chrome; let h;
    try { return await Promise.race([t.translate(x), new Promise((_, ko) => { h = setTimeout(() => ko(new Error('lento')), 20000); })]); }
    finally { clearTimeout(h); }
  };
  // texto largo: se parte en pedazos de máximo 400 letras (por puntos, luego comas, luego espacios), sin perder nada
  const pieces = x => {
    const out = []; let rest = x;
    while (rest.length > 400) {
      const head = rest.slice(0, 400);
      let cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '));
      if (cut < 100) cut = head.lastIndexOf(', ');
      if (cut < 100) cut = head.lastIndexOf(' ');
      cut = cut < 100 ? 400 : cut + 1;
      out.push(rest.slice(0, cut)); rest = rest.slice(cut);
    }
    if (rest) out.push(rest);
    return out;
  };
  const trText = async x => { const p = pieces(x); const r = []; for (const s of p) r.push((await call(s)).trim()); return r.join(' ').replace(/\s+/g, ' ').trim(); };

  // Traduce con el navegador frase por frase (2 a la vez). done(k, texto) avisa cada frase lista.
  async function viaChrome(texts, done, shouldStop) {
    if (chromeDead && revivals < 3) { revivals++; chromeDead = false; pauses = 0; consecFails = 0; await renew(); }   // capítulo nuevo: otra oportunidad
    if (chromeDead) return texts.map((_, k) => k);
    using = 'navegador';
    // unidades: grupos de hasta 6 frases cortas (una sola llamada) o frases sueltas
    const units = []; let g = [];
    const flushG = () => { if (g.length) units.push(g); g = []; };
    texts.forEach((x, k) => { if (grouping && x.length <= 120 && !x.includes('\n')) { g.push(k); if (g.length === 6) flushG(); } else { flushG(); units.push([k]); } });
    flushG();
    const left = [];
    let next = 0;
    const doUnit = async u => {
      if (u.length > 1) {
        const r = (await call(u.map(k => texts[k]).join('\n'))).split('\n').map(s => s.trim()).filter(s => s);
        const same = r.filter((s, j) => s === texts[u[j]].trim()).length;   // si vuelven sin traducir, no sirve
        if (r.length === u.length && same * 2 < u.length) { u.forEach((k, j) => done(k, r[j])); return; }
        if (++groupMiss >= 3) grouping = false;
        for (const k of u) done(k, await trText(texts[k]));
        return;
      }
      done(u[0], await trText(texts[u[0]]));
    };
    const worker = async () => {
      while (next < units.length) {
        if (shouldStop()) return;
        if (chromeDead) { left.push(...units[next++]); continue; }
        const u = units[next++];
        for (let attempt = 0; ; attempt++) {
          await visible();
          try { await doUnit(u); consecFails = 0; break; }
          catch (e) {
            if (document.visibilityState === 'hidden') { attempt--; continue; }       // se escondió: no cuenta
            if (u.length > 1) { units.push(...u.map(k => [k])); break; }            // grupo: se reintenta suelto
            consecFails++;
            if (consecFails >= 4) {
              if (pauses < 2) { pauses++; consecFails = 0; note = '⏳ el traductor se cansó, sigo en 30 s'; await sleep(30000); note = ''; await renew(); }
              else { chromeDead = true; left.push(u[0]); break; }
            } else await renew();
            if (attempt >= 1) { done(u[0], ''); break; }                           // 2 intentos y se salta
          }
        }
      }
    };
    await Promise.all([worker(), worker()]);
    while (next < units.length) left.push(...units[next++]);
    return left;
  }

  // Traduce una lista de frases con lo mejor disponible.
  // Recuerda lo ya traducido (30 días) y lo va guardando cada 25 frases.
  async function translateMany(texts, { force = false, noLocal = false, onProgress = () => { }, shouldStop = () => false } = {}) {
    if (!texts.length) return [];
    const keys = texts.map(x => from + '|' + x);
    const got = force ? texts.map(() => null) : await memGetMany('tr', keys, 30);
    const miss = texts.map((x, i) => got[i] == null ? i : -1).filter(i => i >= 0);
    if (texts.length - miss.length) onProgress(texts.length - miss.length);
    if (!miss.length) { using = using || 'memoria'; return got; }
    let pend = [];
    const flush = () => { if (pend.length) { memPut('tr', pend); pend = []; } };
    const seen = new Set();
    const done = (j, val, by = using) => {
      if (seen.has(j)) return; seen.add(j);
      const i = miss[j]; got[i] = val || ''; onProgress(1);
      if (val && by !== 'IA en la página' && val !== texts[i]) { pend.push([keys[i], val]); if (pend.length >= 25) flush(); }
    };
    try { await translateRaw(miss.map(i => texts[i]), { noLocal, done, shouldStop, seen }); }
    finally { flush(); }
    return got.map(x => x ?? '');
  }
  async function translateRaw(texts, { noLocal = false, done, shouldStop, seen }) {
    if (!chromeReady && !chromeFailed && chrome) await Promise.race([chrome, sleep(20000)]);   // espera al traductor del navegador (la 1ª vez)
    let left = texts.map((_, k) => k);
    if (chromeReady) left = await viaChrome(texts, done, shouldStop);
    if (!left.length || shouldStop()) return;
    if (key) {
      try {
        using = 'Groq';
        for (let i = 0; i < left.length && !shouldStop(); i += 40) {
          const part = left.slice(i, i + 40), r = await groq(part.map(k => texts[k]));
          part.forEach((k, j) => done(k, r[j] || ''));
        }
        return;
      } catch (e) { console.warn('Groq traducción falló', e); left = left.filter(k => !seen.has(k)); }
    }
    // la IA dentro de la página solo si este navegador no trae traductor
    if (noLocal || chrome) { if (chromeReady) { left.forEach(k => done(k, '')); return; } throw new Error('sin-traductor-bueno'); }
    using = 'IA en la página';
    const r = await local(left.map(k => texts[k]));
    left.forEach((k, j) => done(k, r[j] || '', 'IA en la página'));
  }
  return { translateMany, get using() { return using; }, get note() { return note; } };
}
