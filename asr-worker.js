// Trabajador aparte: pasa el audio a texto sin congelar la página.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
env.allowLocalModels = false;
const cache = {};
let stop = false;
self.onmessage = async ({ data }) => {
  if (data.type === 'stop') { stop = true; return; }
  if (data.type !== 'run') return;
  stop = false;
  try {
    const { model, language, pcm } = data;
    if (!cache[model]) {
      const files = {};
      cache[model] = await pipeline('automatic-speech-recognition', model, {
        progress_callback: p => {
          if (p.status === 'progress' && p.total) {
            files[p.file] = [p.loaded, p.total];
            let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
            self.postMessage({ type: 'download', loaded: l, total: t });
          }
        }
      });
    }
    const SEG = 30 * 16000, total = Math.ceil(pcm.length / SEG);
    self.postMessage({ type: 'start', total });
    for (let i = 0; i < total && !stop; i++) {
      const piece = pcm.subarray(i * SEG, Math.min(pcm.length, (i + 1) * SEG));
      const out = await cache[model](piece, { language, task: 'transcribe', return_timestamps: true });
      const off = i * 30, segs = [];
      (out.chunks || [{ timestamp: [0, piece.length / 16000], text: out.text }]).forEach(c => {
        const tt = (c.text || '').trim(); if (!tt) return;
        const a = off + (c.timestamp[0] ?? 0), b = off + (c.timestamp[1] ?? piece.length / 16000);
        segs.push({ a, b: Math.max(b, a + 0.5), t: tt });
      });
      self.postMessage({ type: 'chunk', done: i + 1, total, segs });
      await new Promise(r => setTimeout(r, 0)); // deja leer el mensaje de "parar"
    }
    self.postMessage({ type: 'end', stopped: stop });
  } catch (e) {
    self.postMessage({ type: 'error', message: (e && e.message) || String(e) });
  }
};
