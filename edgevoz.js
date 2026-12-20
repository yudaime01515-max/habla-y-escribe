// Voces naturales de Microsoft Edge (Alex, Camila…) generadas rápido, sin esperar en tiempo real.
// Adaptado del proyecto libre edge-tts (rany2/edge-tts, licencia LGPL/GPL). Solo funciona dentro de Microsoft Edge.
const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM = '143.0.3650.75';
const GEC_VERSION = '2-' + CHROMIUM;
const WSS = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=' + TOKEN;

/* ---------- Código de acceso (Sec-MS-GEC v2), copia exacta del de edge-tts ---------- */
const M = 0xFFFFFFFFn, B = BigInt;
const SHA_INIT = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19].map(B);
const SHA_STATE = [0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2].map(B);
const SHA_SCHED = [0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564].map(B);
const K = [0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967, 0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070, 0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2].map(B);
const SHA_ADJ = 0xC9DC06A7n;
const K_BLOCK = [...K.slice(0, 14), SHA_ADJ, ...K.slice(15)];
const SIG0_ADJ = 0x059C0B80n, SIG1_ADJ = 0x000B92C0n;
const CS64_COEF = [[0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF], [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6], [0xF0A5B9D5, 0x82B2C1FB], [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61], [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167]].map(([a, b]) => [B(a), B(b)]);
const CS64_FACTOR = 0x82893933n, CS64_ADJ0 = 0xF2F90B1An, CS64_ADJ1 = 0x0B1A0000n;

const rol16 = v => { v &= M; return ((v << 16n) | (v >> 16n)) & M; };
const sigma0 = v => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M;
const sigma1 = v => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M;
const rotr = (x, n) => ((x >> n) | (x << (32n - n))) & M;
const S1 = e => rotr(e, 6n) ^ rotr(e, 11n) ^ rotr(e, 25n);
const S0 = a => rotr(a, 2n) ^ rotr(a, 13n) ^ rotr(a, 22n);

function rounds(state, w, first = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const k = first === 14 ? K_BLOCK : K;
  for (let i = first; i < 64; i++) {
    const t1 = h + S1(e) + (g ^ (e & (f ^ g))) + k[i] + w[i];
    const t2 = S0(a) + ((a & b) | (c & (a | b)));
    h = g; g = f; f = e; e = (d + t1) & M; d = c; c = b; b = a; a = (t1 + t2) & M;
  }
  return [a, b, c, d, e, f, g, h];
}
function expand(w, first = 16) {
  for (let i = first; i < 64; i++) {
    const x = w[i - 2], y = w[i - 15];
    const s1 = ((x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n));
    const s0 = ((y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n));
    w.push((s1 + w[i - 7] + s0 + w[i - 16]) & M);
  }
}
const beInt = bytes => bytes.reduce((v, x) => (v << 8n) | B(x), 0n);
function shaInit(data) {
  const w = new Array(14).fill(0n);
  w.push(beInt(data.slice(0, 3))); w.push(beInt(data.slice(3, 7)));
  for (let i = 16; i < 30; i++) {
    let v = SHA_SCHED[i - 16];
    if (i - 2 >= 14) v += i === 16 ? (sigma1(w[i - 2]) ^ SIG1_ADJ) : sigma1(w[i - 2]);
    if (i - 7 >= 14) v += w[i - 7];
    if (i - 15 >= 14) v += i === 29 ? (sigma0(w[i - 15]) ^ SIG0_ADJ) : sigma0(w[i - 15]);
    w.push(v & M);
  }
  w.push((sigma1(w[28]) + w[23] + sigma0(w[15]) + w[14] + SHA_ADJ - K[14]) & M);
  expand(w, 31);
  const work = rounds(SHA_STATE, w, 14);
  return SHA_INIT.map((x, i) => (x + work[i]) & M);
}
function shaDigest(data) {
  const length = 57 + data.length;
  const padLen = ((55 - length) % 64 + 64) % 64;
  const rest = [...data.slice(7), 0x80, ...new Array(padLen).fill(0)];
  const bits = B(length * 8);
  for (let i = 7; i >= 0; i--) rest.push(Number((bits >> B(i * 8)) & 0xFFn));
  let state = shaInit(data);
  for (let o = 0; o < rest.length; o += 64) {
    const w = [];
    for (let j = 0; j < 16; j++) w.push(beInt(rest.slice(o + j * 4, o + j * 4 + 4)));
    expand(w);
    const work = rounds(state, w);
    state = state.map((x, i) => (x + work[i]) & M);
  }
  const out = [];
  state.forEach(v => { for (let i = 3; i >= 0; i--) out.push(Number((v >> B(i * 8)) & 0xFFn)); });
  return out;
}
const leWord = (b, o) => B(b[o]) | (B(b[o + 1]) << 8n) | (B(b[o + 2]) << 16n) | (B(b[o + 3]) << 24n);
function cs64(data, digest) {
  let ka = leWord(digest, 0) | 1n, kb = leWord(digest, 4) | 1n;
  const factors = [(ka * CS64_FACTOR) & M, (kb * CS64_FACTOR) & M];
  const terms = CS64_COEF.map(([c], i) => (c * factors[i % 2]) & M);
  const offsets = CS64_COEF.map(([, o]) => o);
  let bytes = [0, ...data]; while (bytes.length % 4) bytes.push(0);
  const words = []; for (let i = 0; i < bytes.length; i += 4) words.push(leWord(bytes, i));
  if (words.length % 2) words.push(0n);
  words.forEach((word, i) => {
    let term = word * (i % 2 === 0 ? ka : kb);
    let off = rol16(word) * (i % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn);
    if (i === 0) { term += CS64_ADJ0 * factors[0]; off += CS64_ADJ1; }
    terms.push(term & M); offsets.push(off & M);
  });
  let swapAcc = 0n, swapLast = 0n, st = 0n, acc = 0n;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16((offsets[i] + x) & M), q = (t * 0x76F50F34n) & M;
    swapAcc += (rol16(q) * 0xC3EFEA97n + q) & M;
    t = rol16((offsets[i + 1] + y) & M); q = (t * 0x1881CE3Cn) & M;
    swapLast = (rol16(q) * 0x35BD1EC9n + q) & M;
    swapAcc = (swapAcc + swapLast) & M;
    st = (st * ka + x) & M;
    st = (rol16(st) * 0xCF98B111n) & M; st = (rol16(st) * 0x87085B9Fn) & M;
    st = (rol16(st) * 0x12CEB96Dn) & M; st = (rol16(st) * 0x257E1D83n) & M;
    acc += st;
    t = (st * kb + y) & M; t = (rol16(t) * 0xA27416F5n) & M; t = (rol16(t) * 0xD38396FFn) & M;
    st = (rol16((rol16(t) * 0x7C932B89n) & M) * 0xBFA49F69n) & M;
    acc = (acc + st) & M;
  }
  return [swapLast ^ st, swapAcc ^ acc];
}
const hex = arr => arr.map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
const le32 = v => [0, 8, 16, 24].map(s => Number((v >> B(s)) & 0xFFn));
let skew = 0;
export function secMsGec(unix) {
  let ticks = Math.floor((unix ?? Date.now() / 1000 + skew) + 11644473600);
  ticks -= ticks % 300;
  const str = (B(ticks) * 10000000n).toString() + TOKEN;
  const data = [...new TextEncoder().encode(str)];
  const dig = shaDigest(data);
  const [a, b] = cs64(data, dig);
  return hex([...le32(a), ...le32(b)]) + '-' + hex(dig);
}

/* ---------- Conexión con el servicio de voces ---------- */
const uuid = () => crypto.randomUUID().replace(/-/g, '');
const jsDate = () => new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, (_, w, d, m, y, t) => `${w} ${m} ${d} ${y} ${t} GMT+0000 (Coordinated Universal Time)`);
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const isEdge = () => /Edg\//.test(navigator.userAgent);

function voiceName(short) {
  const m = short.match(/^([a-z]{2,3})-([A-Z]{2})-(.+)$/);
  return m ? `Microsoft Server Speech Text to Speech Voice (${m[1]}-${m[2]}, ${m[3]})` : short;
}

// Genera un pedazo de texto (máx. ~3000 letras) y devuelve su MP3
export function synthChunk(text, { voice = 'es-PE-AlexNeural', rate = '+0%', pitch = '+0Hz', volume = '+0%', timeout = 30000 } = {}) {
  return new Promise((ok, ko) => {
    const url = `${WSS}&ConnectionId=${uuid()}&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=${GEC_VERSION}`;
    let ws; try { ws = new WebSocket(url); } catch (e) { ko(e); return; }
    ws.binaryType = 'arraybuffer';
    const parts = []; let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; try { ws.close(); } catch (e) { } ko(new Error('El servicio de voces no respondió')); } }, timeout);
    ws.onopen = () => {
      ws.send(`X-Timestamp:${jsDate()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
        '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n');
      const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${voiceName(voice)}'><prosody pitch='${pitch}' rate='${rate}' volume='${volume}'>${esc(text)}</prosody></voice></speak>`;
      ws.send(`X-RequestId:${uuid()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${jsDate()}Z\r\nPath:ssml\r\n\r\n${ssml}`);
    };
    ws.onmessage = ev => {
      if (typeof ev.data === 'string') {
        if (ev.data.includes('Path:turn.end')) { done = true; clearTimeout(timer); ws.close(); parts.length ? ok(new Blob(parts, { type: 'audio/mpeg' })) : ko(new Error('No llegó audio')); }
        return;
      }
      const buf = new Uint8Array(ev.data);
      if (buf.length < 2) return;
      const hl = (buf[0] << 8) | buf[1];
      const head = new TextDecoder().decode(buf.subarray(2, 2 + hl));
      if (/Path:audio/.test(head) && /Content-Type:audio\/mpeg/.test(head)) parts.push(buf.slice(2 + hl));
    };
    ws.onerror = () => { if (!done) { done = true; clearTimeout(timer); ko(new Error('No se pudo conectar con las voces de Edge')); } };
    ws.onclose = () => { if (!done) { done = true; clearTimeout(timer); ko(new Error('Se cortó la conexión')); } };
  });
}

// Parte el texto sin cortar frases
export function splitForEdge(text, max = 2500) {
  const out = []; let cur = '';
  const pieces = text.replace(/\r/g, '').match(/[^.!?…\n]+[.!?…]*["»”)]*\s*|\n+/g) || [text];
  for (let s of pieces) {
    while (s.length > max) { const cut = s.lastIndexOf(' ', max) > 0 ? s.lastIndexOf(' ', max) : max; if (cur.trim()) { out.push(cur.trim()); cur = ''; } out.push(s.slice(0, cut).trim()); s = s.slice(cut); }
    if ((cur + s).length > max && cur.trim()) { out.push(cur.trim()); cur = ''; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// Genera todo el texto, varios pedazos a la vez, y devuelve un solo MP3
export async function synthAll(text, opts = {}, onProgress = () => { }, shouldStop = () => false) {
  const chunks = splitForEdge(text);
  const results = new Array(chunks.length); let next = 0, done = 0;
  const worker = async () => {
    while (next < chunks.length) {
      if (shouldStop()) throw new Error('parado');
      const i = next++; let tries = 0;
      while (true) {
        try { results[i] = await synthChunk(chunks[i], opts); break; }
        catch (e) { if (++tries >= 3 || shouldStop()) throw e; await new Promise(r => setTimeout(r, 1500 * tries)); }
      }
      onProgress(++done, chunks.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.parallel || 3, chunks.length) }, worker));
  return new Blob(results, { type: 'audio/mpeg' });
}

// Lista oficial de todas las voces naturales (más de 300, en todos los idiomas)
export async function listVoices() {
  const url = 'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=' + TOKEN +
    '&Sec-MS-GEC=' + secMsGec() + '&Sec-MS-GEC-Version=' + GEC_VERSION;
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (await r.json()).map(v => ({ id: v.ShortName, lang: v.Locale, gender: v.Gender }));
}
