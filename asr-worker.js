// Trabajador aparte: pasa el audio a texto sin congelar la página.
// Usa la tarjeta de video (WebGPU) si se puede; si no, el procesador (WASM).
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
env.allowLocalModels = false;
const cache = {};
let stop = false, gpuOk = null;

async function hasGPU() {
  if (gpuOk !== null) return gpuOk;
  try { gpuOk = !!(self.navigator && navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { gpuOk = false; }
  return gpuOk;
}
// Xenova/whisper-base → onnx-community/whisper-base para la tarjeta de video
const gpuName = m => m.replace(/^Xenova\//, 'onnx-community/');

async function load(model, post) {
  const files = {};
  const progress_callback = dev => p => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = [p.loaded, p.total];
      let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
      post({ type: 'download', loaded: l, total: t, device: dev });
    }
  };
  if (await hasGPU()) {
    try {
      const p = await pipeline('automatic-speech-recognition', gpuName(model), {
        device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback: progress_callback('webgpu')
      });
      return { p, device: 'webgpu' };
    } catch (e) { gpuOk = false; }
  }
  const p = await pipeline('automatic-speech-recognition', model, { progress_callback: progress_callback('wasm') });
  return { p, device: 'wasm' };
}

self.onmessage = async ({ data }) => {
  if (data.type === 'stop') { stop = true; return; }
  if (data.type !== 'run') return;
  stop = false;
  try {
    const { model, language, pcm } = data;
    if (!cache[model]) cache[model] = await load(model, m => self.postMessage(m));
    const SEG = 30 * 16000, total = Math.ceil(pcm.length / SEG);
    self.postMessage({ type: 'start', total, device: cache[model].device });
    for (let i = 0; i < total && !stop; i++) {
      const piece = pcm.subarray(i * SEG, Math.min(pcm.length, (i + 1) * SEG));
      const opts = { task: 'transcribe', return_timestamps: true };
      if (language) opts.language = language;
      let out;
      try { out = await cache[model].p(piece, opts); }
      catch (e) {
        if (cache[model].device !== 'webgpu') throw e;
        // La tarjeta de video falló: seguimos con el procesador
        gpuOk = false; delete cache[model];
        cache[model] = await load(model, m => self.postMessage(m));
        out = await cache[model].p(piece, opts);
      }
      const off = i * 30, segs = [];
      (out.chunks || [{ timestamp: [0, piece.length / 16000], text: out.text }]).forEach(c => {
        const tt = (c.text || '').trim(); if (!tt) return;
        const a = off + (c.timestamp[0] ?? 0), b = off + (c.timestamp[1] ?? piece.length / 16000);
        segs.push({ a, b: Math.max(b, a + 0.5), t: tt });
      });
      self.postMessage({ type: 'chunk', done: i + 1, total, segs, device: cache[model].device });
      await new Promise(r => setTimeout(r, 0));
    }
    self.postMessage({ type: 'end', stopped: stop });
  } catch (e) {
    self.postMessage({ type: 'error', message: (e && e.message) || String(e) });
  }
};
