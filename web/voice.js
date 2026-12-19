/* Voice to notes for humming and singing, with an auto-tune step. No DOM here.
 *
 * 1. Track the pitch of the voice frame by frame (YIN).
 * 2. Clean the pitch line: fix octave slips, smooth out wobble.
 * 3. Auto-tune: find how sharp or flat the singer is overall and shift everything back,
 *    then snap each note to the nearest semitone, leaning towards notes in the song's key.
 * 4. Cut the line into notes where the pitch settles on a new note or the voice re-starts.
 */
const Voice = (() => {
  const SR = 16000, WIN = 512, HOP = 128, FMIN = 65, FMAX = 1000;
  const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10];
  const median = a => { const s = Float64Array.from(a).sort(); const n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
  const pct = (a, q) => { const s = Float64Array.from(a).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

  // YIN pitch tracker. x: mono Float32Array at SR. Returns per-frame midi pitch (NaN when unvoiced), clarity and loudness.
  function track(x, onProgress) {
    const tauMin = Math.floor(SR / FMAX), tauMax = Math.ceil(SR / FMIN);
    const n = Math.max(0, Math.floor((x.length - WIN - tauMax) / HOP) + 1);
    const midi = new Float32Array(n).fill(NaN), ap = new Float32Array(n).fill(1), rms = new Float32Array(n);
    const d = new Float64Array(tauMax + 1);
    for (let f = 0; f < n; f++) {
      const o = f * HOP;
      let e = 0;
      for (let j = 0; j < WIN; j++) e += x[o + j] * x[o + j];
      rms[f] = Math.sqrt(e / WIN);
      if (e < 1e-7) continue;
      for (let tau = 1; tau <= tauMax; tau++) {
        let s = 0;
        for (let j = 0; j < WIN; j++) { const v = x[o + j] - x[o + j + tau]; s += v * v; }
        d[tau] = s;
      }
      // cumulative mean normalised difference
      let run = 0, best = -1;
      for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; d[tau] = run ? d[tau] * tau / run : 1; }
      for (let tau = tauMin; tau < tauMax; tau++) {
        if (d[tau] < 0.2) { while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++; best = tau; break; }
      }
      if (best < 0) { let m = 1; for (let tau = tauMin; tau < tauMax; tau++) if (d[tau] < m) { m = d[tau]; best = tau; } }
      const a = d[best - 1], b = d[best], c = d[best + 1];
      const den = a - 2 * b + c, t = den > 0 ? best + 0.5 * (a - c) / den : best;
      ap[f] = b;
      midi[f] = 69 + 12 * Math.log2(SR / t / 440);
      if (onProgress && f % 400 === 0) onProgress(f / n);
    }
    return { midi, ap, rms, n };
  }

  // Which frames are voice: clear enough pitch and loud enough over the room noise.
  function voiced(tr) {
    const { midi, ap, rms, n } = tr;
    // the quietest frames are usually room noise, but a hum can fill the whole recording, so cap the gate
    const floor = pct(rms, 0.05), loud = pct(rms, 0.95);
    const gate = Math.max(loud * 0.06, Math.min(floor * 2.5, loud * 0.3), 1e-4);
    const v = new Uint8Array(n);
    for (let i = 0; i < n; i++) v[i] = ap[i] < 0.3 && rms[i] > gate && isFinite(midi[i]) ? 1 : 0;
    // bridge tiny gaps, drop tiny islands
    const bridge = 3, island = 4;
    for (let i = 0; i < n; i++) if (!v[i]) { let j = i; while (j < n && !v[j]) j++; if (i > 0 && j < n && j - i <= bridge && Math.abs(midi[i - 1] - midi[j]) < 1.5) for (let k = i; k < j; k++) { v[k] = 1; midi[k] = midi[i - 1] + (midi[j] - midi[i - 1]) * (k - i + 1) / (j - i + 1); } i = j; }
    for (let i = 0; i < n; i++) if (v[i]) { let j = i; while (j < n && v[j]) j++; if (j - i < island) for (let k = i; k < j; k++) v[k] = 0; i = j; }
    return v;
  }

  // Fix octave slips against the local median, then median-smooth.
  function smooth(midi, v) {
    const n = midi.length, out = Float32Array.from(midi);
    for (let i = 0; i < n; i++) {
      if (!v[i]) continue;
      const w = [];
      for (let k = Math.max(0, i - 12); k <= Math.min(n - 1, i + 12); k++) if (v[k]) w.push(midi[k]);
      const m = median(w);
      if (Math.abs(out[i] - m) > 8) out[i] += 12 * Math.round((m - out[i]) / 12);
    }
    const sm = Float32Array.from(out);
    for (let i = 0; i < n; i++) {
      if (!v[i]) { sm[i] = NaN; continue; }
      const w = [];
      for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) if (v[k]) w.push(out[k]);
      sm[i] = median(w);
    }
    return sm;
  }

  // Average over about one vibrato cycle (~120 ms), so a wide vibrato doesn't look like note changes.
  function steadyLine(m, v, half = 7) {
    const n = m.length, out = new Float32Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (!v[i]) continue;
      let s = 0, c = 0;
      for (let k = i; k >= Math.max(0, i - half) && v[k]; k--) { s += m[k]; c++; }
      for (let k = i + 1; k <= Math.min(n - 1, i + half) && v[k]; k++) { s += m[k]; c++; }
      out[i] = s / c;
    }
    return out;
  }

  // How far off concert pitch the singer is, in semitones (-0.5..0.5), from the steady parts.
  function tuningOffset(m, v) {
    let cx = 0, cy = 0;
    for (let i = 2; i < m.length - 2; i++) {
      if (!v[i] || !v[i - 2] || !v[i + 2]) continue;
      if (Math.abs(m[i + 2] - m[i - 2]) > 0.25) continue; // skip slides
      const a = 2 * Math.PI * (m[i] - Math.round(m[i]));
      cx += Math.cos(a); cy += Math.sin(a);
    }
    return cx || cy ? Math.atan2(cy, cx) / (2 * Math.PI) : 0;
  }

  // Cut the line into notes. Returns [{a, b, pitch (float, tuned), onset}] in frames.
  function segment(m, v, rms) {
    const n = m.length, notes = [], ms = steadyLine(m, v);
    const HOLD = 6, MIN_LEN = 9, DIP = 0.72; // a dip to 72% of the loudness around it counts as singing the note again // ~50 ms to accept a new note, ~70 ms shortest note
    const env = Float32Array.from(rms, (_, i) => (rms[Math.max(0, i - 1)] + rms[i] + rms[Math.min(n - 1, i + 1)]) / 3);
    for (let i = 0; i < n; i++) {
      if (!v[i]) continue;
      let j = i; while (j < n && v[j]) j++;
      // split a voiced run where the voice dips and comes back (re-sung same note)
      const cuts = [i];
      for (let k = i + 6; k < j - 6; k++) {
        if (env[k] > env[k - 1] || env[k] > env[k + 1]) continue;
        let pl = 0, pr = 0;
        for (let q = Math.max(i, k - 12); q < k; q++) pl = Math.max(pl, env[q]);
        for (let q = k + 1; q < Math.min(j, k + 12); q++) pr = Math.max(pr, env[q]);
        if (env[k] < DIP * Math.min(pl, pr) && k - cuts[cuts.length - 1] >= MIN_LEN) cuts.push(k);
      }
      cuts.push(j);
      for (let c = 0; c + 1 < cuts.length; c++) {
        const a0 = cuts[c], b0 = cuts[c + 1];
        // walk the pitch: switch note once it has sat on a new semitone for HOLD frames
        let start = a0, cur = Math.round(median(Array.from(ms.subarray(a0, Math.min(b0, a0 + 2 * HOLD)))));
        let k = a0;
        while (k < b0) {
          if (Math.abs(ms[k] - cur) > 0.55) {
            let q = k; const w = [];
            while (q < b0 && Math.abs(ms[q] - cur) > 0.55 && w.length < HOLD) w.push(ms[q++]);
            const nxt = Math.round(median(w));
            if (w.length >= HOLD && nxt !== cur) {
              // the averaged line lags: put the cut where the raw pitch is closer to the new note
              let cut = k;
              for (let r = Math.max(start + 1, k - 8); r <= k; r++) if (Math.abs(m[r] - nxt) < Math.abs(m[r] - cur)) { cut = r; break; }
              notes.push({ a: start, b: cut, onset: start === a0 });
              start = cut; cur = nxt; k = q; continue;
            }
          }
          k++;
        }
        notes.push({ a: start, b: b0, onset: start === a0 });
      }
      i = j;
    }
    // pitch of each note: median of its middle, so slides in and out don't count
    for (const nt of notes) {
      const len = nt.b - nt.a, trim = Math.floor(len * 0.2);
      nt.pitch = median(Array.from(ms.subarray(nt.a + trim, nt.b - trim || nt.b)));
      let e = 0; for (let q = nt.a; q < nt.b; q++) e = Math.max(e, rms[q]); nt.loud = e;
    }
    // too-short pieces: glue them onto a neighbour that is continuous with them, else drop
    const out = [];
    for (const nt of notes) {
      const prev = out[out.length - 1];
      if (nt.b - nt.a < MIN_LEN) { if (prev && prev.b === nt.a && !nt.onset) prev.b = nt.b; continue; }
      out.push(nt);
    }
    return out;
  }

  // Singers drift sharp or flat over a song. Re-centre each note on the tuning of the notes around it.
  function retune(notes, reach = 4) {
    const dev = notes.map(n => n.pitch - Math.round(n.pitch));
    return notes.map((n, i) => {
      let cx = 0, cy = 0;
      for (let k = Math.max(0, i - reach); k <= Math.min(notes.length - 1, i + reach); k++) {
        const w = Math.min(40, notes[k].b - notes[k].a) * (k === i ? 0.5 : 1), a = 2 * Math.PI * dev[k];
        cx += w * Math.cos(a); cy += w * Math.sin(a);
      }
      const off = Math.atan2(cy, cx) / (2 * Math.PI);
      return { ...n, pitch: n.pitch - off, drift: off };
    });
  }

  function keyOf(ps) {
    const h = new Array(12).fill(0);
    for (const [p, w] of ps) h[((p % 12) + 12) % 12] += w;
    let best = { tonic: 0, scale: MAJ, score: -1 };
    for (let t = 0; t < 12; t++) for (const sc of [MAJ, MIN]) {
      let s = 0; for (const iv of sc) s += h[(t + iv) % 12];
      if (s > best.score) best = { tonic: t, scale: sc, score: s };
    }
    const tot = h.reduce((a, b) => a + b, 0) || 1;
    best.fit = best.score / tot; // share of singing that sits in the key
    return best;
  }

  // The auto-tune step: snap to semitones, preferring notes in the key.
  function snap(notes) {
    // A singer can sit so far between two notes that rounding can't tell which was meant. Try small
    // shifts of the whole tune and keep the one where the notes sit closest to semitones and best fit a key.
    let shift = 0, bestSc = -1e9;
    for (let d = -0.45; d <= 0.451; d += 0.05) {
      let dev = 0, tot = 0;
      const rough = notes.map(n => { const w = n.b - n.a, x = n.pitch - d; dev += w * (x - Math.round(x)) ** 2; tot += w; return [Math.round(x), w]; });
      const sc = keyOf(rough).fit - 4 * dev / (tot || 1) - 0.05 * Math.abs(d);
      if (sc > bestSc) { bestSc = sc; shift = d; }
    }
    for (const n of notes) n.pitch -= shift;
    const rough = notes.map(n => [Math.round(n.pitch), (n.b - n.a)]);
    const key = keyOf(rough);
    const useKey = notes.length >= 6 && key.fit > 0.8;
    const inKey = p => key.scale.includes(((p - key.tonic) % 12 + 12) % 12);
    for (const n of notes) {
      let p = Math.round(n.pitch);
      if (useKey && !inKey(p)) {
        const up = p + 1, dn = p - 1;
        const cand = [up, dn].filter(inKey).sort((x, y) => Math.abs(n.pitch - x) - Math.abs(n.pitch - y))[0];
        if (cand != null && Math.abs(n.pitch - cand) < 0.8) p = cand;
      }
      n.p = p;
    }
    // join neighbours that landed on the same note without the voice re-starting
    const out = [];
    for (const n of notes) {
      const prev = out[out.length - 1];
      if (prev && prev.p === n.p && !n.onset && n.a - prev.b <= 2) { prev.b = n.b; prev.loud = Math.max(prev.loud, n.loud); continue; }
      out.push(n);
    }
    return { notes: out, key, useKey };
  }

  // Main entry: mono audio at 16 kHz -> notes {p, s, d, v}, plus what the auto-tune did.
  function transcribe(x, onProgress) {
    const tr = track(x, onProgress);
    const v = voiced(tr);
    const m = smooth(tr.midi, v);
    const off = tuningOffset(steadyLine(m, v), v);
    for (let i = 0; i < m.length; i++) if (v[i]) m[i] -= off;
    const segs = retune(segment(m, v, tr.rms));
    const { notes, useKey } = snap(segs);
    const loud = Math.max(1e-6, ...notes.map(n => n.loud));
    const fr = HOP / SR, lat = WIN / 2 / SR;
    const out = notes.map(n => ({ p: n.p, s: Math.max(0, n.a * fr + lat), d: (n.b - n.a) * fr, v: Math.min(1, 0.35 + 0.65 * n.loud / loud) }));
    return { notes: out, cents: Math.round(off * 100), snappedToKey: useKey };
  }

  return { SR, track, voiced, smooth, steadyLine, tuningOffset, segment, retune, snap, transcribe };
})();
if (typeof module !== 'undefined') module.exports = Voice;
