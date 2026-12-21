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

  let using = '';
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
      // El traductor del navegador es el bueno: si se traba, espera y reintenta (no se pasa a la IA floja)
      const t = await chrome; using = 'navegador';
      const out = new Array(texts.length).fill(null);
      for (let round = 0; round < 6; round++) {
        let next = 0, failed = false;
        const todo = out.map((x, k) => x == null ? k : -1).filter(k => k >= 0);
        const one = async () => {
          while (next < todo.length && !failed) {
            const k = todo[next++];
            try { out[k] = (await Promise.race([t.translate(texts[k]), new Promise((_, ko) => setTimeout(() => ko(new Error('lento')), 30000))])).trim(); }
            catch (e) { failed = true; }
          }
        };
        await Promise.all([one(), one(), one(), one()]);
        if (!failed && out.every(x => x != null)) return out;
        const wait = [5, 10, 20, 40, 60, 60][round];
        onStatus('⏳ El traductor del navegador se cansó, sigo en ' + wait + ' s…');
        await new Promise(z => setTimeout(z, wait * 1000));
      }
      if (out.some(x => x != null) && !key) return out.map((x, k) => x ?? texts[k]);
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
  return { translateMany, get using() { return using; } };
}
