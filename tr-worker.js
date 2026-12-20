// Trabajador aparte: traduce al español con IA dentro del navegador (respaldo del traductor de Chrome/Edge).
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
env.allowLocalModels = false;
const NLLB = { en: 'eng_Latn', zh: 'zho_Hans', ja: 'jpn_Jpan', ko: 'kor_Hang', pt: 'por_Latn', fr: 'fra_Latn', de: 'deu_Latn', it: 'ita_Latn', ru: 'rus_Cyrl', ar: 'arb_Arab', hi: 'hin_Deva', tr: 'tur_Latn', id: 'ind_Latn', vi: 'vie_Latn', th: 'tha_Thai', nl: 'nld_Latn' };
let tr = null, kind = '';
async function load(from, post) {
  const files = {};
  const progress_callback = p => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = [p.loaded, p.total];
      let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
      post({ type: 'download', loaded: l, total: t });
    }
  };
  const want = from === 'en' ? 'opus' : 'nllb';
  if (tr && kind === want) return;
  if (want === 'opus') tr = await pipeline('translation', 'Xenova/opus-mt-en-es', { progress_callback });
  else tr = await pipeline('translation', 'Xenova/nllb-200-distilled-600M', { progress_callback });
  kind = want;
}
self.onmessage = async ({ data }) => {
  if (data.type !== 'tr') return;
  try {
    await load(data.from, m => self.postMessage(m));
    const out = [];
    for (const t of data.texts) {
      if (!t.trim()) { out.push(''); continue; }
      const r = kind === 'opus' ? await tr(t) : await tr(t, { src_lang: NLLB[data.from] || 'eng_Latn', tgt_lang: 'spa_Latn' });
      out.push((r[0] && r[0].translation_text || '').trim());
    }
    self.postMessage({ type: 'done', id: data.id, out });
  } catch (e) { self.postMessage({ type: 'error', id: data.id, message: (e && e.message) || String(e) }); }
};
