// Trabajador aparte: saca la "huella de voz" de cada frase para saber qué personaje habla.
import { AutoProcessor, AutoModel, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
env.allowLocalModels = false;
const ID = 'onnx-community/wespeaker-voxceleb-resnet34-LM';
let proc = null, model = null;

async function load(post) {
  if (model) return;
  const files = {};
  const progress_callback = p => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = [p.loaded, p.total];
      let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
      post({ type: 'download', loaded: l, total: t });
    }
  };
  proc = await AutoProcessor.from_pretrained(ID, { progress_callback });
  // con la tarjeta de video si se puede (mucho más rápido); si no, con el procesador
  let gpu = false;
  try { gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { }
  if (gpu) { try { model = await AutoModel.from_pretrained(ID, { progress_callback, dtype: 'fp32', device: 'webgpu' }); return; } catch (e) { } }
  model = await AutoModel.from_pretrained(ID, { progress_callback, dtype: 'fp32' });
}

self.onmessage = async ({ data }) => {
  if (data.type !== 'embed') return;
  try {
    await load(m => self.postMessage(m));
    const { pcm, spans, id } = data; // spans: [[a,b],...] en segundos dentro de pcm (16 kHz)
    const out = [];
    for (const [a, b] of spans) {
      let s = Math.floor(a * 16000), e = Math.floor(b * 16000);
      if (e - s < 16000 * 0.7) { out.push(null); continue; } // muy corta: se decide luego
      if (e - s > 16000 * 3) { const mid = (s + e) >> 1; s = mid - 16000 * 1.5; e = mid + 16000 * 1.5; } // basta con 3 s del centro de la frase
      const inputs = await proc(pcm.slice(s, e));
      const res = await model(inputs);
      const t = res.embeddings || res.last_hidden_state || Object.values(res)[0];
      const v = Float32Array.from(t.data);
      let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
      out.push(Array.from(v, x => x / n));
    }
    self.postMessage({ type: 'done', id, embs: out });
  } catch (e) {
    self.postMessage({ type: 'error', id: data.id, message: (e && e.message) || String(e) });
  }
};
