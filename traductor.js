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

  const sleep = ms => new Promise(z => setTimeout(z, ms));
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

  // Groq: varios modelos gratis, cada uno con su propio límite diario. Se van turnando.
  const MODELS = [
    { id: 'openai/gpt-oss-120b', extra: { reasoning_effort: 'low', include_reasoning: false } },
    { id: 'qwen/qwen3.8-27b', extra: { reasoning_effort: 'none', reasoning_format: 'hidden' } },
    { id: 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low', include_reasoning: false } },
    { id: 'llama-3.3-70b-versatile', extra: {} },
  ].map(m => ({ ...m, busyUntil: 0, dead: false }));
  const SYS = 'Eres traductor de doblaje para telenovelas, series y manhwas. Traduce del ' + (NAMES[from] || from) + ' al español latino neutro. La traducción debe ser FIEL y COMPLETA: cada línea con todo su contenido y su sentido, sin resumir, sin acortar, sin omitir, sin agregar y sin suavizar nada. Conserva los nombres propios. Responde SOLO con las líneas numeradas, una por línea, mismo número, sin comentarios.';
  const parse = (txt, n) => {
    txt = txt.replace(/<think>[\s\S]*?<\/think>/g, '');
    const map = {}; let last = 0;
    // si una traducción viene en 2 líneas, la segunda se une a la anterior (no se pierde)
    txt.split('\n').forEach(l => { const m = l.match(/^\s*(\d+)[.)]\s*(.*)$/); if (m && +m[1] >= 1 && +m[1] <= n) { last = +m[1]; map[last] = m[2].trim(); } else if (last && l.trim()) map[last] += ' ' + l.trim(); });
    return Array.from({ length: n }, (_, i) => map[i + 1] ?? '');
  };
  const groqWith = async (m, texts) => {
    const numbered = texts.map((t, i) => (i + 1) + '. ' + t.replace(/\n/g, ' ')).join('\n');
    const body = { model: m.id, temperature: 0.1, messages: [{ role: 'system', content: SYS }, { role: 'user', content: numbered }], ...m.extra };
    for (let tries = 0; tries < 4; tries++) {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) { const j = await r.json(); return parse((j.choices[0].message.content || ''), texts.length); }
      if (r.status === 429 || r.status >= 500) {
        const w = +(r.headers.get('retry-after') || 5);
        if (w > 20) { m.busyUntil = Date.now() + w * 1000; gnote('Groq ' + m.id.split('/').pop() + ' cansado (' + Math.ceil(w / 60) + ' min)'); throw new Error('ocupado'); }   // este modelo se cansó: que trabaje otro
        await sleep(w * 1000 + 300); continue;
      }
      if (r.status === 401) { gnote('Groq: la clave no sirve'); throw new Error('clave'); }
      let why = ''; try { why = ((await r.json()).error || {}).message || ''; } catch (e) { }
      gnote('Groq ' + m.id.split('/').pop() + ' no disponible (' + r.status + ')'); console.warn('Groq', m.id, r.status, why);
      m.dead = true; throw new Error('modelo ' + m.id + ' ' + r.status);              // no existe o no acepta: se deja
    }
    m.busyUntil = Date.now() + 60000; throw new Error('ocupado');
  };
  // avisos de Groq (se ven debajo de la barra)
  let gmsg = '', gT = 0; const gnote = s => { gmsg = s; gT = Date.now(); };
  const freeModel = () => MODELS.find(m => !m.dead && m.busyUntil < Date.now() && !m.working);
  const groqAlive = () => MODELS.some(m => !m.dead && m.busyUntil < Date.now() + 5 * 60000);
  // compatibilidad: traducir un bloque con el modelo que esté libre
  const groq = async texts => {
    for (let k = 0; k < MODELS.length * 2; k++) {
      const m = freeModel(); if (!m) { if (!groqAlive()) break; await sleep(3000); continue; }
      try { m.working = true; return await groqWith(m, texts); } catch (e) { if (e.message === 'clave') throw e; } finally { m.working = false; }
    }
    throw new Error('groq cansado');
  };

  let using = '', note = '';
  // ---- estado del traductor del navegador (se comparte entre capítulos) ----
  let chromeDead = false, revivals = 0, pauses = 0, consecFails = 0, grouping = true, groupMiss = 0, renewing = null;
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

  // Cola compartida: el navegador toma frases desde ADELANTE y Groq desde ATRÁS, a la vez.
  function makeQueue(texts, idx) { return { texts, idx, head: 0, tail: idx.length, back: [] }; }
  const qLeft = q => q.tail - q.head + q.back.length;
  function takeFront(q) {
    if (q.back.length) return [q.back.shift()];
    if (q.head >= q.tail) return null;
    const u = [];
    if (grouping) while (q.head < q.tail && u.length < 6 && q.texts[q.idx[q.head]].length <= 120 && !q.texts[q.idx[q.head]].includes('\n')) u.push(q.idx[q.head++]);
    if (!u.length) u.push(q.idx[q.head++]);
    return u;
  }
  function takeBack(q, n) { if (q.head >= q.tail) return null; const from = Math.max(q.head, q.tail - n); const u = q.idx.slice(from, q.tail); q.tail = from; return u; }

  // Navegador: 2 a la vez. done(k, texto) avisa cada frase lista.
  async function viaChrome(q, done, shouldStop) {
    if (chromeDead && revivals < 3) { revivals++; chromeDead = false; pauses = 0; consecFails = 0; await renew(); }   // capítulo nuevo: otra oportunidad
    if (chromeDead) return;
    const texts = q.texts;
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
      for (let u; !shouldStop() && !chromeDead && (u = takeFront(q));) {
        for (let attempt = 0; ; attempt++) {
          await visible();
          try { await doUnit(u); consecFails = 0; break; }
          catch (e) {
            if (document.visibilityState === 'hidden') { attempt--; continue; }       // se escondió: no cuenta
            if (u.length > 1) { q.back.push(...u); break; }                          // grupo: se reintenta suelto
            consecFails++;
            if (consecFails >= 4) {
              if (pauses < 2) { pauses++; consecFails = 0; note = '⏳ el traductor se cansó, sigo en 30 s'; await sleep(30000); note = ''; await renew(); }
              else { chromeDead = true; q.back.push(u[0]); break; }
            } else await renew();
            if (attempt >= 1) { done(u[0], ''); break; }                           // 2 intentos y se salta
          }
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }
  // Groq: cada modelo libre trabaja en paralelo, tomando bloques de 40 desde atrás
  async function viaGroq(q, done, shouldStop) {
    const worker = async m => {
      while (!shouldStop() && !m.dead) {
        if (m.busyUntil > Date.now()) { if (!groqAlive()) return; await sleep(Math.min(20000, m.busyUntil - Date.now())); continue; }
        const part = takeBack(q, 40); if (!part) return;
        try { m.working = true; const r = await groqWith(m, part.map(k => q.texts[k])); part.forEach((k, j) => r[j] ? done(k, r[j]) : q.back.push(k)); }
        catch (e) { q.back.push(...part); if (!/ocupado|modelo|clave/.test(e.message)) gnote('Groq falló: ' + (e.message || e).toString().slice(0, 40)); if (e.message === 'clave') return; }
        finally { m.working = false; }
      }
    };
    await Promise.all(MODELS.map(worker));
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
    const q = makeQueue(texts, texts.map((_, k) => k));
    const useChrome = chromeReady, useGroq = !!key && groqAlive();
    using = useChrome && useGroq ? 'navegador + Groq' : useChrome ? 'navegador' : useGroq ? 'Groq' : '';
    const jobs = [];
    if (useChrome) jobs.push(viaChrome(q, done, shouldStop));
    if (useGroq) jobs.push(viaGroq(q, done, shouldStop));
    // cuando uno termina, el otro sigue con lo que quede; si el navegador se rinde, Groq toma el resto y viceversa
    await Promise.all(jobs);
    if (useChrome && !chromeDead && qLeft(q) && !shouldStop()) await viaChrome(q, done, shouldStop);
    if (useGroq && groqAlive() && qLeft(q) && !shouldStop()) await viaGroq(q, done, shouldStop);
    if (shouldStop()) return;
    let left = []; for (let u; (u = takeFront(q));) left.push(...u);
    left = left.filter(k => !seen.has(k));
    if (!left.length) return;
    // la IA dentro de la página solo si este navegador no trae traductor
    if (noLocal || chrome) { if (useChrome || useGroq) { left.forEach(k => done(k, '')); return; } throw new Error('sin-traductor-bueno'); }
    using = 'IA en la página';
    const r = await local(left.map(k => texts[k]));
    left.forEach((k, j) => done(k, r[j] || '', 'IA en la página'));
  }
  return { translateMany, get using() { return using; }, get note() { return [note, Date.now() - gT < 60000 ? gmsg : ''].filter(Boolean).join(' · '); } };
}
