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
      model: 'llama-3.3-70b-versatile', temperature: 0.2,
      messages: [
        { role: 'system', content: 'Eres traductor de doblaje para telenovelas y series. Traduce del ' + (NAMES[from] || from) + ' al español latino neutro, natural y con la emoción del original. Responde SOLO con las líneas numeradas, una por línea, mismo número, sin comentarios.' },
        { role: 'user', content: numbered }
      ]
    };
    for (let tries = 0; tries < 6; tries++) {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) {
        const txt = (await r.json()).choices[0].message.content || '';
        const map = {}; txt.split('\n').forEach(l => { const m = l.match(/^\s*(\d+)[.)]\s*(.*)$/); if (m) map[+m[1]] = m[2].trim(); });
        return texts.map((t, i) => map[i + 1] ?? '');
      }
      if (r.status === 429 || r.status >= 500) { const w = +(r.headers.get('retry-after') || 5); if (w > 60) throw new Error('groq cansado ' + w + ' s'); onStatus('⏳ Groq pide una pausa, sigo en ' + Math.ceil(w) + ' s…'); await new Promise(z => setTimeout(z, w * 1000 + 300)); continue; }
      throw new Error('groq ' + r.status);
    }
    throw new Error('groq sin respuesta');
  };

  let using = '', note = '';
  // Traduce una lista de frases con lo mejor disponible
  // Recuerda lo ya traducido (30 días): si cierras la página, no se traduce de nuevo
  async function translateMany(texts, { force = false, noLocal = false } = {}) {
    if (!texts.length) return [];
    const keys = texts.map(x => from + '|' + x);
    const got = force ? texts.map(() => null) : await memGetMany('tr', keys, 30);
    const miss = texts.map((x, i) => got[i] == null ? i : -1).filter(i => i >= 0);
    if (!miss.length) { using = using || 'memoria'; return got; }
    const fresh = await translateRaw(miss.map(i => texts[i]), noLocal);
    const save = [];
    // lo de la IA en la página es flojo: no se guarda, para mejorarlo luego
    const good = using !== 'IA en la página';
    miss.forEach((i, k) => { got[i] = fresh[k]; if (good && fresh[k] && fresh[k] !== texts[i]) save.push([keys[i], fresh[k]]); });
    memPut('tr', save);
    return got;
  }
  async function translateRaw(texts, noLocal = false) {
    if (!texts.length) return [];
    if (!chromeReady && !chromeFailed && chrome) {
      // espera un poco al traductor del navegador (solo la primera vez)
      await Promise.race([chrome, new Promise(r => setTimeout(r, 20000))]);
    }
    if (chromeReady) {
      // El traductor del navegador es el bueno. Si UNA frase lo traba, se salta solo esa;
      // si se traba con todas (se cansó), espera y reintenta.
      let t = await chrome; using = 'navegador';
      // si una frase traba al traductor, se crea uno nuevo (el trabado se tira)
      const renew = async () => { try { t.destroy && t.destroy(); } catch (e) { } try { const n = await Promise.race([Translator.create({ sourceLanguage: from, targetLanguage: 'es' }), new Promise((_, ko) => setTimeout(() => ko(new Error('x')), 15000))]); t = n; chrome = Promise.resolve(n); } catch (e) { console.warn('no se pudo renovar el traductor', e); } };
      const out = new Array(texts.length).fill(null), tries = new Array(texts.length).fill(0);
      const tr1 = x => Promise.race([t.translate(x.length > 600 ? x.slice(0, 600) : x), new Promise((_, ko) => setTimeout(() => ko(new Error('lento')), 20000))]);
      for (let round = 0; round < 6; round++) {
        const todo = out.map((x, k) => x == null && tries[k] < 2 ? k : -1).filter(k => k >= 0);
        if (!todo.length) break;
        let next = 0, okN = 0, badN = 0; const fresh = [];
        const one = async () => { while (next < todo.length) { const k = todo[next++]; const was = tries[k]; try { out[k] = (await tr1(texts[k])).trim(); okN++; } catch (e) { tries[k]++; badN++; if (!was) fresh.push(k); } } };
        await Promise.all([one(), one(), one(), one()]);
        if (!badN) break;
        await renew();
        if (okN || !fresh.length) { round--; continue; }   // frases sueltas trabadas: 2 intentos y se saltan
        // falló todo, incluso frases nuevas: el traductor se cansó → esperar y reintentar
        const wait = [5, 10, 20, 40, 60, 60][round];
        note = '⏳ el traductor se cansó, sigo en ' + wait + ' s';
        fresh.forEach(k => tries[k] = 0);
        await new Promise(z => setTimeout(z, wait * 1000)); note = '';
      }
      const miss = out.map((x, k) => x == null ? k : -1).filter(k => k >= 0);
      if (miss.length && key) {
        try { const g = []; const mt = miss.map(k => texts[k]); for (let i = 0; i < mt.length; i += 40) g.push(...await groq(mt.slice(i, i + 40))); miss.forEach((k, j) => { if (g[j]) out[k] = g[j]; }); } catch (e) { console.warn('Groq no pudo', e); }
      }
      return out.map(x => x ?? '');                 // las que no salieron quedan vacías: el botón "Mejorar" las rehace
    }
    if (key) {
      try {
        using = 'Groq';
        const out = []; for (let i = 0; i < texts.length; i += 40) out.push(...await groq(texts.slice(i, i + 40)));
        if (out.some(Boolean)) return out.map((x, i) => x || texts[i]);
      } catch (e) { console.warn('Groq traducción falló', e); }
    }
    // la IA dentro de la página solo si este navegador no trae traductor
    if (noLocal || chrome) throw new Error('sin-traductor-bueno');
    using = 'IA en la página';
    return local(texts);
  }
  return { translateMany, get using() { return using; }, get note() { return note; } };
}
