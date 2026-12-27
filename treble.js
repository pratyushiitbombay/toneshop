// Treble the cat and the moving icon: drawing only (who moves when is decided in mascot.js / the website's index.html).
// The website has its own copy, site-next/treble.js: keep the two files the same.
const Treble = (() => {
  // Frames per move. Dances run on beats (one loop = LOOP beats), the rest on seconds.
  const COLS = 8, N = { groove: 16, hyper: 16, sway: 24, bang: 16, spin: 24, chill: 16, sing: 24, robot: 16, phone: 16, listen: 24, cheer: 20, nap: 24 };
  const LOOP = { groove: 2, hyper: 2, sway: 4, bang: 2, spin: 4, chill: 2, sing: 4, robot: 2, phone: 2 }, SECS = { listen: 3.2, cheer: 1.5, nap: 4.4 }, STILL = 4;
  const BARS = [[178, 405, 283, 617], [313, 318, 421, 692], [449, 210, 569, 772], [597, 318, 705, 692], [737, 405, 841, 617]], TAU = Math.PI * 2;
  const sheets = {};
  const load = (url) => { if (!sheets[url]) { const im = sheets[url] = new Image(); im.src = url; } return sheets[url]; };
  const ready = (im) => im.complete && im.naturalWidth > 0;

  // Where second `t` of a song falls between its beats: 12.5 = halfway from beat 12 to beat 13. Null = no clear beat.
  function beatAt(times, t) {
    const n = times ? times.length : 0; if (n < 9) return null;
    const gap = (times[n - 1] - times[0]) / (n - 1);
    if (t <= times[0]) return (t - times[0]) / gap;
    if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / gap;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
    return lo + (t - times[lo]) / (times[hi] - times[lo]);
  }
  // Beat position for dancing: above 150 a minute a nod on every beat is a blur, so nod on every second one, as people do. (Not when hyper.)
  const danceBeat = (act, b, bpm) => (bpm > 150 && act !== "hyper" ? b / 2 : b);
  // One frame of a move. Dances: `at` = beats. The others: `at` = seconds since the move began. null = sit still.
  function cat(cv, url, act, at) {
    const im = load(url); if (!ready(im)) return false;
    const n = N[act], w = im.naturalWidth / COLS, h = im.naturalHeight / Math.ceil(n / COLS), turn = LOOP[act] ? at / LOOP[act] : at / SECS[act];
    const k = at == null ? (act === "groove" ? STILL : 0) : Math.floor((((turn % 1) + 1) % 1) * n) % n, key = url + k;
    if (cv._key === key) return true;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const x = cv.getContext("2d"); x.clearRect(0, 0, w, h); x.drawImage(im, (k % COLS) * w, Math.floor(k / COLS) * h, w, h, 0, 0, w, h);
    cv._key = key; return true;
  }
  // How tall each bar is at this beat (1 = as in the icon): a kick on every beat, strongest in the middle, with some life in between.
  function levels(b) {
    if (b == null) return [1, 1, 1, 1, 1];
    const p = ((b % 1) + 1) % 1, kick = Math.pow(Math.max(0, 1 - p * 1.35), 1.7), off = Math.pow(Math.max(0, 1 - ((p + .5) % 1) * 2.2), 2);
    return BARS.map((_, i) => .60 + .20 * (.5 + .5 * Math.sin(b * TAU * [.5, .75, .25, 1, .5][i] + i * 1.9)) + [.55, .8, 1, .8, .55][i] * .40 * kick + (i % 2 ? .20 : .06) * off);
  }
  // The icon (rounded square filling the canvas) with the bars at these heights. Same colours as tools/icon/make_icon.mjs.
  function icon(cv, url, lv, light) {
    const im = load(url); if (!ready(im)) return false;
    const x = cv.getContext("2d"), k = cv.width / 904; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height); x.setTransform(k, 0, 0, k, -58 * k, (cv.height - 886 * k) / 2 - 52 * k);
    const g = x.createLinearGradient(0, 52, 0, 938); (light ? ["#ffffff", "#f1f2f4", "#d9dce1"] : ["#222224", "#18181a", "#0e0f0f"]).forEach((c, i) => g.addColorStop([0, .55, 1][i], c));
    x.beginPath(); x.roundRect(58, 52, 904, 886, 190); x.fillStyle = g; x.fill();
    const q = im.naturalWidth / 1024;
    BARS.forEach(([a, b, c, d], i) => {   // three slices, so the round ends keep their shape
      const w = c - a, h0 = d - b, cap = w / 2, h = Math.max(w, Math.min(790, h0 * lv[i])), y = (b + d) / 2 - h / 2, cut = (sy, sh, dy, dh) => x.drawImage(im, a * q, sy * q, w * q, sh * q, a, dy, w, dh);
      cut(b, cap, y, cap + 1); if (h > w) cut(b + cap, h0 - w, y + cap, h - w + 1); cut(d - cap, cap, y + h - cap, cap);
    });
    return true;
  }
  return { beatAt, danceBeat, cat, levels, icon, load };
})();
