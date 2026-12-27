// Beat tracking (runs in a Web Worker). Input: mono samples + sample rate. Output: tempo + beat times.
// Onset strength = spectral flux; tempo = autocorrelation with a preference around 120 BPM;
// beats = dynamic-programming beat tracker (Ellis 2007).
"use strict";

function makeFFT(N) {
  const levels = Math.log2(N) | 0;
  const rev = new Uint32Array(N);
  for (let i = 0; i < N; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float32Array(N / 2), sin = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
  return function fft(re, im) {
    for (let i = 0; i < N; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = -re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

function analyse(x, sr) {
  const N = 2048, H = 512;
  const nF = Math.max(0, Math.floor((x.length - N) / H) + 1);
  if (nF < 50) return { bpm: 0, beats: [] };
  const fft = makeFFT(N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float32Array(N), im = new Float32Array(N), prev = new Float32Array(N / 2);
  const onset = new Float32Array(nF);
  const kMax = Math.min(N / 2, Math.round((8000 * N) / sr));
  // Kick drums usually mark the beat, so low-frequency changes count extra.
  const kLow = Math.round((250 * N) / sr), lowWeight = 15;
  for (let f = 0; f < nF; f++) {
    const o = f * H;
    for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let flux = 0;
    for (let k = 1; k < kMax; k++) {
      const lm = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const d = lm - prev[k];
      if (d > 0) flux += k < kLow ? d * lowWeight : d;
      prev[k] = lm;
    }
    onset[f] = flux;
  }
  const fps = sr / H;

  // Remove slow trend (local mean over ~1 s), keep positive part, normalise.
  const w = Math.round(fps / 2);
  const env = new Float32Array(nF);
  let acc = 0;
  for (let i = 0; i < nF + w; i++) {
    if (i < nF) acc += onset[i];
    if (i - 2 * w - 1 >= 0) acc -= onset[i - 2 * w - 1];
    const c = i - w;
    if (c >= 0 && c < nF) {
      const n = Math.min(nF, c + w + 1) - Math.max(0, c - w);
      env[c] = Math.max(0, onset[c] - acc / n);
    }
  }
  let mean = 0; for (const v of env) mean += v; mean /= nF;
  let sd = 0; for (const v of env) sd += (v - mean) ** 2; sd = Math.sqrt(sd / nF) || 1;
  for (let i = 0; i < nF; i++) env[i] /= sd;

  // Tempo: autocorrelation over 60–200 BPM, weighted toward ~120 BPM.
  const lagMin = Math.floor((60 / 200) * fps), lagMax = Math.ceil((60 / 60) * fps);
  const ac = new Float32Array(lagMax + 2);
  for (let L = lagMin - 1; L <= lagMax + 1; L++) {
    let s = 0;
    for (let i = L; i < nF; i++) s += env[i] * env[i - L];
    ac[L] = s / (nF - L);
  }
  let best = lagMin, bestScore = -Infinity;
  for (let L = lagMin; L <= lagMax; L++) {
    const bpm = (60 * fps) / L;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    const sc = ac[L] * prior;
    if (sc > bestScore) { bestScore = sc; best = L; }
  }
  const a = ac[best - 1], b = ac[best], c = ac[best + 1];
  const shift = a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
  const period = best + Math.max(-0.5, Math.min(0.5, shift));
  const bpm = (60 * fps) / period;

  // Dynamic-programming beat tracking.
  const tight = 100;
  const score = new Float32Array(nF), back = new Int32Array(nF).fill(-1);
  for (let t = 0; t < nF; t++) {
    const lo = Math.max(0, Math.floor(t - 2 * period)), hi = Math.floor(t - period / 2);
    let m = 0, arg = -1;
    for (let p = lo; p <= hi; p++) {
      const sc = score[p] - tight * Math.log((t - p) / period) ** 2;
      if (arg < 0 || sc > m) { m = sc; arg = p; }
    }
    score[t] = env[t] + (arg >= 0 ? m : 0);
    back[t] = arg;
  }
  let end = nF - 1, endScore = -Infinity;
  for (let t = Math.max(0, Math.floor(nF - 2 * period)); t < nF; t++) if (score[t] > endScore) { endScore = score[t]; end = t; }
  const frames = [];
  for (let t = end; t >= 0; t = back[t]) frames.push(t);
  frames.reverse();
  // A sound starting at time T raises the flux most when it is ~3/4 into the analysis window.
  const beats = frames.map((f) => (f * H + 0.75 * N) / sr);
  return { bpm, beats };
}

// ---------------------------------------------------------------- best part
// The catchiest part of a song is usually loud and repeated (the chorus). Score every possible window by
// loudness + how closely its chords/melody (chroma) recur elsewhere in the song; return the top few.
function bestParts(x, sr, beats, len) {
  const N = 4096, H = Math.round(sr * 0.25), fps = sr / H;
  const nF = Math.max(0, Math.floor((x.length - N) / H) + 1);
  const W = Math.max(4, Math.round(len * fps));
  if (nF < W + 4) return [];
  const fft = makeFFT(N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float32Array(N), im = new Float32Array(N);
  const kLo = Math.max(1, Math.round((55 * N) / sr)), kHi = Math.min(N / 2, Math.round((5000 * N) / sr));
  const pc = new Int8Array(N / 2);
  for (let k = kLo; k < kHi; k++) pc[k] = (((Math.round(12 * Math.log2((k * sr) / N / 440)) + 69) % 12) + 12) % 12;
  const chroma = new Float32Array(nF * 12), energy = new Float32Array(nF);
  for (let f = 0; f < nF; f++) {
    const o = f * H;
    let e = 0;
    for (let i = 0; i < N; i++) { const v = x[o + i]; e += v * v; re[i] = v * win[i]; im[i] = 0; }
    energy[f] = Math.log10(Math.sqrt(e / N) + 1e-5);
    fft(re, im);
    const c = chroma.subarray(f * 12, f * 12 + 12);
    for (let k = kLo; k < kHi; k++) c[pc[k]] += Math.sqrt(Math.hypot(re[k], im[k]));
    let n = 0; for (let j = 0; j < 12; j++) n += c[j] * c[j];
    n = Math.sqrt(n) || 1; for (let j = 0; j < 12; j++) c[j] /= n;
  }
  // Repetition: best match of window i with any window at least half a window away (diagonal sums).
  const nW = nF - W + 1, rep = new Float32Array(nW), minLag = Math.max(2, Math.round(W / 2));
  const sim = new Float32Array(nF);
  for (let l = minLag; l < nF - W + 1; l++) {
    const m = nF - l;
    for (let i = 0; i < m; i++) {
      let d = 0; const a = i * 12, b = (i + l) * 12;
      for (let j = 0; j < 12; j++) d += chroma[a + j] * chroma[b + j];
      sim[i] = d;
    }
    let acc = 0;
    for (let i = 0; i < m; i++) {
      acc += sim[i];
      if (i >= W) acc -= sim[i - W];
      if (i >= W - 1) {
        const s = i - W + 1, v = acc / W;
        if (v > rep[s]) rep[s] = v;
        if (s + l < nW && v > rep[s + l]) rep[s + l] = v;
      }
    }
  }
  // Loudness: window mean of log energy.
  const loud = new Float32Array(nW);
  let acc = 0;
  for (let i = 0; i < nF; i++) { acc += energy[i]; if (i >= W) acc -= energy[i - W]; if (i >= W - 1) loud[i - W + 1] = acc / W; }
  const z = (a) => {
    let m = 0; for (const v of a) m += v; m /= a.length;
    let sd = 0; for (const v of a) sd += (v - m) ** 2; sd = Math.sqrt(sd / a.length) || 1;
    return (v) => (v - m) / sd;
  };
  // Section start: louder just after the cut than just before it (the chorus kicking in).
  const P = new Float64Array(nF + 1);
  for (let i = 0; i < nF; i++) P[i + 1] = P[i] + energy[i];
  const K = Math.max(2, Math.round(4 * fps));
  const mean = (a, b) => (P[Math.min(nF, b)] - P[Math.max(0, a)]) / Math.max(1, Math.min(nF, b) - Math.max(0, a));
  const jump = new Float32Array(nW);
  for (let i = 0; i < nW; i++) jump[i] = i < 1 ? 0 : mean(i, i + K) - mean(i - K, i);
  const zr = z(rep), zl = z(loud), zj = z(jump), dur = x.length / sr;
  const score = (i) => {
    const t = i / fps;
    const intro = t < dur * 0.08 ? 0.8 : 0;          // songs rarely open with the hook
    const outro = t + len > dur * 0.97 ? 0.8 : 0;    // or end on it
    return zl(loud[i]) + 1.2 * zr(rep[i]) + 0.5 * zj(jump[i]) - intro - outro;
  };
  // Candidate starts: on beats when we have them (clean cuts), else every frame.
  const starts = [];
  if (beats && beats.length > 8) { for (const b of beats) { const i = Math.round(b * fps); if (i >= 0 && i < nW) starts.push({ t: b, i }); } }
  if (starts.length < 3) for (let i = 0; i < nW; i++) starts.push({ t: i / fps, i });
  starts.forEach((c) => (c.score = score(c.i)));
  starts.sort((a, b) => b.score - a.score);
  const picks = [];
  for (const c of starts) {
    if (picks.every((p) => Math.abs(p.t - c.t) >= len * 0.75)) picks.push(c);
    if (picks.length === 3) break;
  }
  const snapEnd = (t) => {
    if (!beats || beats.length < 8) return t;
    let best = t, d = Infinity;
    for (const b of beats) { const dd = Math.abs(b - t); if (dd < d) { d = dd; best = b; } }
    return d < 1 ? best : t;
  };
  return picks.map((p) => ({ start: p.t, end: Math.min(dur, snapEnd(p.t + len)), score: p.score }));
}

self.onmessage = (e) => {
  const { x, sr, token, type } = e.data;
  let out;
  try {
    out = type === "best" ? { parts: bestParts(x, sr, e.data.beats, e.data.len) } : analyse(x, sr);
  } catch (err) { out = { bpm: 0, beats: [], parts: [], error: String(err) }; }
  self.postMessage({ ...out, token, type });
};
