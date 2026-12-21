// Agrupa las frases por personaje usando la "huella de voz" de cada una.
const dot = (x, y) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * y[i]; return s; };
const norm = v => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map(x => x / n); };

export function clusterSpeakers(segs, T = 0.55, minDur = 3) {
  const n = segs.length, dur = i => segs[i].b - segs[i].a;
  const strong = [], weak = [];
  for (let i = 0; i < n; i++) (segs[i].emb && dur(i) >= 1.6 ? strong : weak).push(i);
  // 1) pre-grupos muy seguros (para que sea rápido con videos largos)
  let G = [];
  for (const i of strong) {
    let best = -1, bg = null;
    for (const g of G) { const v = dot(segs[i].emb, g.c); if (v > best) { best = v; bg = g; } }
    if (bg && best > 0.75) { bg.m.push(i); bg.sum = bg.sum.map((x, k) => x + segs[i].emb[k]); bg.c = norm(bg.sum); }
    else G.push({ m: [i], sum: segs[i].emb.slice(), c: segs[i].emb.slice() });
  }
  // 2) unir grupos por parecido promedio (enlace promedio, Lance-Williams)
  const k = G.length, S = Array.from({ length: k }, () => new Float32Array(k));
  for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) {
    let s = 0; for (const i of G[a].m) for (const j of G[b].m) s += dot(segs[i].emb, segs[j].emb);
    S[a][b] = S[b][a] = s / (G[a].m.length * G[b].m.length);
  }
  const alive = new Array(k).fill(true), size = G.map(g => g.m.length);
  while (true) {
    let best = -9, ba = -1, bb = -1;
    for (let a = 0; a < k; a++) if (alive[a]) for (let b = a + 1; b < k; b++) if (alive[b] && S[a][b] > best) { best = S[a][b]; ba = a; bb = b; }
    if (ba < 0 || best < T) break;
    for (let c = 0; c < k; c++) if (alive[c] && c !== ba && c !== bb) S[ba][c] = S[c][ba] = (size[ba] * S[ba][c] + size[bb] * S[bb][c]) / (size[ba] + size[bb]);
    G[ba].m = G[ba].m.concat(G[bb].m); size[ba] += size[bb]; alive[bb] = false;
  }
  let C = G.filter((g, i) => alive[i]).map(g => g.m);
  // 3) personajes con muy poco tiempo se juntan al más parecido
  const tdur = c => c.reduce((s, i) => s + dur(i), 0);
  // en videos largos, un "personaje" con poquísimo tiempo casi siempre es un pedazo de otro:
  // se exige más tiempo (≈1% del total hablado) y como máximo 16 personajes
  const totalSpeech = C.reduce((s, c) => s + tdur(c), 0);
  minDur = Math.max(minDur, totalSpeech * 0.01);
  let big = C.filter(c => tdur(c) >= minDur).sort((x, y) => tdur(y) - tdur(x)).slice(0, 16);
  if (!big.length) big = C.length ? [C.flat()] : [[]];
  const avgSim = (i, c) => { if (!segs[i].emb || !c.length) return -1; let s = 0; for (const j of c) s += dot(segs[i].emb, segs[j].emb); return s / c.length; };
  const lab = new Array(n).fill(-1);
  big.forEach((c, k) => c.forEach(i => lab[i] = k));
  const rest = [...C.filter(c => !big.includes(c)).flat(), ...weak].sort((a, b) => a - b);
  const best = i => { let b = -1, bv = -9; big.forEach((c, k) => { const v = avgSim(i, c); if (v > bv) { bv = v; b = k; } }); return [b, bv]; };
  for (const i of rest) { const [b] = best(i); lab[i] = b; }
  // 4) frases cortitas pegadas a otra: se quedan con el personaje vecino si se parece casi igual
  for (let pass = 0; pass < 2; pass++) for (const i of rest.slice().reverse()) {
    const [, bv] = best(i);
    for (const j of [i + 1, i - 1]) {
      if (j < 0 || j >= n || lab[j] < 0) continue;
      const gap = j > i ? segs[j].a - segs[i].b : segs[i].a - segs[j].b;
      if (gap < 0.3 && (!segs[i].emb || avgSim(i, big[lab[j]]) >= bv - 0.12)) { lab[i] = lab[j]; break; }
    }
  }
  // frases sin huella (muy cortas): el personaje más cercano en el tiempo que sea del mismo sexo
  const cg = big.map(c => { const f = c.map(i => segs[i].f0).filter(Boolean).sort((a, b) => a - b); return f.length ? (f[Math.floor(f.length / 2)] > 165 ? 'F' : 'M') : ''; });
  for (let i = 0; i < n; i++) {
    if (segs[i].emb) continue;
    const want = segs[i].f0 ? (segs[i].f0 > 165 ? 'F' : 'M') : '';
    let bestJ = -1, bestD = 1e9;
    for (let j = 0; j < n; j++) {
      if (j === i || !segs[j].emb || lab[j] < 0) continue;
      if (want && cg[lab[j]] && cg[lab[j]] !== want) continue;
      const d = Math.abs(segs[j].a - segs[i].a); if (d < bestD) { bestD = d; bestJ = j; }
    }
    if (bestJ >= 0) lab[i] = lab[bestJ];
  }
  for (let i = 0; i < n; i++) if (lab[i] < 0) lab[i] = i ? lab[i - 1] : 0;
  // 5) ordenar personajes por cuánto hablan y sacar hombre/mujer de cada uno
  const chars = big.map((_, k) => {
    const idx = []; for (let i = 0; i < n; i++) if (lab[i] === k) idx.push(i);
    const f0s = idx.map(i => segs[i].f0).filter(Boolean).sort((a, b) => a - b);
    const f0 = f0s.length ? f0s[Math.floor(f0s.length / 2)] : 0;
    const longest = idx.slice().sort((a, b) => dur(b) - dur(a))[0];
    return { k, idx, time: idx.reduce((s, i) => s + dur(i), 0), gender: f0 > 165 ? 'F' : 'M', sample: longest };
  }).filter(c => c.idx.length).sort((a, b) => b.time - a.time);
  const remap = new Map(chars.map((c, i) => [c.k, i]));
  segs.forEach((s, i) => s.spk = remap.get(lab[i]) ?? 0);
  return chars.map((c, i) => ({ id: i, gender: c.gender, lines: c.idx.length, time: c.time, sample: c.sample }));
}
