/* Core logic: cleanup of transcribed notes, key and chord detection, arranging at three levels. No DOM here. */
const Core = (() => {
  const SH = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const FL = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
  const MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
  const MIN = [6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17];

  // note: {p: midi pitch, s: start sec, d: duration sec, v: 0..1, h: 'R'|'L'}
  const byStart = (a, b) => a.s - b.s || a.p - b.p;
  const end = n => n.s + n.d;

  function pcHist(notes) {
    const h = new Array(12).fill(0);
    for (const n of notes) h[n.p % 12] += Math.min(n.d, 2);
    return h;
  }

  function corr(a, b) {
    const ma = a.reduce((x, y) => x + y) / 12, mb = b.reduce((x, y) => x + y) / 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
    return num / Math.sqrt(da * db || 1);
  }

  function detectKey(notes) {
    const h = pcHist(notes);
    let best = { tonic: 0, minor: false, r: -2 };
    for (let t = 0; t < 12; t++) {
      const rot = i => h[(i + t) % 12];
      const hh = Array.from({ length: 12 }, (_, i) => rot(i));
      const rM = corr(hh, MAJ), rm = corr(hh, MIN);
      if (rM > best.r) best = { tonic: t, minor: false, r: rM };
      if (rm > best.r) best = { tonic: t, minor: true, r: rm };
    }
    const flatKeys = best.minor ? [2, 7, 0, 5, 10, 3] : [5, 10, 3, 8, 1, 6];
    best.flats = flatKeys.includes(best.tonic);
    best.name = (best.flats ? FL : SH)[best.tonic] + (best.minor ? ' minor' : ' major');
    return best;
  }

  function pname(p, flats) { return (flats ? FL : SH)[p % 12] + (Math.floor(p / 12) - 1); }

  // Beat estimate from onsets: grid search over period and phase.
  function estimateBeat(notes) {
    const on = [];
    for (const n of [...notes].sort(byStart)) if (!on.length || n.s - on[on.length - 1] > 0.05) on.push(n.s);
    if (on.length < 4) return { period: 0.5, phase: on[0] || 0, bpm: 120 };
    const sig = 0.045, N = on.length;
    let best = { score: -1e9, period: 0.5, phase: 0 };
    for (let P = 0.33; P <= 1.2; P += 0.005) {
      for (let k = 0; k < 24; k++) {
        const ph = on[0] + (k / 24) * P;
        let sc = 0;
        for (const t of on) {
          const x = (t - ph) / P, d = (x - Math.round(x)) * P;
          sc += Math.exp(-((d / sig) ** 2));
        }
        sc -= N * (sig * Math.sqrt(Math.PI)) / P; // remove chance matches
        const bpm = 60 / P;
        sc -= 0.002 * N * Math.abs(Math.log2(bpm / 100)) * 10; // mild preference for 70-140
        if (sc > best.score) best = { score: sc, period: P, phase: ph };
      }
    }
    let ph = best.phase;
    while (ph - best.period > -1e-6 && ph > on[0] + 1e-6) ph -= best.period;
    return { period: best.period, phase: ph, bpm: Math.round(60 / best.period) };
  }

  // Chords per window (default two beats). Returns [{s, e, root, minor, name}]
  function detectChords(notes, beat, key, beatsPerWin = 2) {
    if (!notes.length) return [];
    const W = beat.period * beatsPerWin;
    const last = Math.max(...notes.map(end));
    const start = beat.phase - Math.ceil(Math.max(0, beat.phase) / W) * W;
    const diat = key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const isDiat = (r, m) => {
      const rel = (r - key.tonic + 12) % 12;
      if (!diat.includes(rel)) return false;
      if (key.minor) return m ? [0, 5, 7].includes(rel) : [3, 8, 10, 7].includes(rel);
      return m ? [2, 4, 9].includes(rel) : [0, 5, 7].includes(rel);
    };
    const out = [];
    let prev = null;
    for (let w0 = start; w0 < last; w0 += W) {
      const w1 = w0 + W, h = new Array(12).fill(0);
      let low = 999;
      for (const n of notes) {
        const ov = Math.min(w1, end(n)) - Math.max(w0, n.s);
        if (ov > 0) { h[n.p % 12] += ov * (n.v || 0.7); if (n.p < low) low = n.p; }
      }
      if (low < 999) for (const n of notes) if (n.p === low && Math.min(w1, end(n)) > Math.max(w0, n.s)) h[low % 12] *= 1.3;
      const tot = h.reduce((a, b) => a + b, 0);
      if (tot < 0.05) { if (prev) prev.e = w1; continue; }
      let best = null;
      for (let r = 0; r < 12; r++) for (const m of [false, true]) {
        const tones = [r, (r + (m ? 3 : 4)) % 12, (r + 7) % 12];
        let inS = 0;
        for (const t of tones) inS += h[t];
        let sc = inS - 0.6 * (tot - inS) + h[r] * 0.1;
        if (isDiat(r, m)) sc += 0.2 * tot;
        const rel = (r - key.tonic + 12) % 12;
        if (!key.minor && !m && [0, 5, 7].includes(rel)) sc += 0.1 * tot;
        if (key.minor && ((m && [0, 5].includes(rel)) || (!m && rel === 7))) sc += 0.1 * tot;
        if (prev && prev.root === r && prev.minor === m) sc += 0.12 * tot;
        if (!best || sc > best.sc) best = { sc, r, m };
      }
      if (prev && prev.root === best.r && prev.minor === best.m) { prev.e = w1; continue; }
      prev = { s: Math.max(0, w0), e: w1, root: best.r, minor: best.m, name: (key.flats ? FL : SH)[best.r] + (best.m ? 'm' : '') };
      out.push(prev);
    }
    return out;
  }

  // Skyline melody: highest note at each onset, cut at next onset.
  function melody(notes, minDur = 0.08) {
    const s = [...notes].sort(byStart);
    const groups = [];
    for (const n of s) {
      const g = groups[groups.length - 1];
      if (g && n.s - g.s < 0.05) { if (n.p > g.p) Object.assign(g, n, { s: g.s }); }
      else groups.push({ ...n });
    }
    // drop notes that start under a held higher melody note
    const mel = [];
    for (const n of groups) {
      const prev = mel[mel.length - 1];
      if (prev && n.s < end(prev) - 0.03 && n.p < prev.p - 2) continue;
      if (prev && end(prev) > n.s) prev.d = Math.max(0.05, n.s - prev.s);
      mel.push(n);
    }
    return mel.filter(n => n.d >= minDur);
  }

  function fitRange(notes, lo, hi) {
    if (!notes.length) return notes;
    const ps = notes.map(n => n.p).sort((a, b) => a - b);
    const med = ps[Math.floor(ps.length / 2)];
    const mid = (lo + hi) / 2;
    const shift = Math.round((mid - med) / 12) * 12;
    return notes.map(n => {
      let p = n.p + shift;
      while (p < lo) p += 12;
      while (p > hi) p -= 12;
      return { ...n, p };
    });
  }

  // Cleanup for a sung or hummed line: one note at a time, no blips.
  function cleanMono(notes) {
    const s = [...notes].filter(n => n.d >= 0.1).sort(byStart);
    const out = [];
    for (const n of s) {
      const prev = out[out.length - 1];
      if (prev && n.s < end(prev) - 0.04) {
        const wp = prev.d * (prev.v || .5), wn = n.d * (n.v || .5);
        if (wn > wp) { prev.d = Math.max(0.05, n.s - prev.s); if (prev.d < 0.1) out.pop(); out.push({ ...n }); }
        continue;
      }
      if (prev && prev.p === n.p && n.s - end(prev) < 0.02 && Math.min(n.d, prev.d) < 0.22) { prev.d = end(n) - prev.s; continue; }
      out.push({ ...n });
    }
    return out.filter(n => n.d >= 0.1);
  }

  function cleanPoly(notes, minDur = 0.06, minAmp = 0.2) {
    return notes.filter(n => n.d >= minDur && (n.v == null || n.v >= minAmp));
  }

  // Remove short notes that are an octave or twelfth above a louder note starting together (harmonic ghosts).
  function dropGhosts(notes) {
    const s = [...notes].sort(byStart);
    return s.filter(n => !s.some(m => m !== n && Math.abs(m.s - n.s) < 0.06 && [12, 19, 24].includes(n.p - m.p) && (m.v || 1) > (n.v || 1) * 1.1 && n.d < m.d * 0.6));
  }

  function splitHands(notes) {
    return notes.map(n => ({ ...n, h: n.h || (n.p >= 60 ? 'R' : 'L') }));
  }

  function rootIn(r, lo) { let p = lo + ((r - lo) % 12 + 12) % 12; return p; }

  // Arrange a song (song = {notes, source, beat, key, chords}) at a level: 'easy' | 'medium' | 'full'
  function arrange(song, level) {
    const { source, beat, chords } = song;
    const all = song.notes;
    const melSrc = song.melodyNotes || all;
    const mel = fitRange(melody(melSrc), 60, 84).map(n => ({ ...n, h: 'R' }));
    if (level === 'easy') return mel;
    const bpw = song.beatsPerBar || 4;
    if (level === 'medium') {
      const lh = [];
      for (const c of chords) {
        const bar = beat.period * bpw;
        for (let t = c.s; t < c.e - 0.05; t += bar) {
          lh.push({ p: rootIn(c.root, 48), s: t, d: Math.min(bar, c.e - t) * 0.95, v: 0.6, h: 'L' });
        }
      }
      return [...mel, ...lh].sort(byStart);
    }
    // full
    if (source === 'midi' || source === 'piano' || source === 'demo') return splitHands(all).sort(byStart);
    const lh = [];
    for (const c of chords) {
      const r = rootIn(c.root, 43), fifth = r + 7, third = r + (c.minor ? 3 : 4) + 12;
      const pat = [r, fifth, third, fifth];
      let i = 0;
      for (let t = c.s; t < c.e - 0.05; t += beat.period, i++) {
        lh.push({ p: pat[i % 4], s: t, d: Math.min(beat.period, c.e - t) * 0.9, v: i % 4 ? 0.45 : 0.6, h: 'L' });
      }
    }
    return [...mel, ...lh].sort(byStart);
  }

  // Build a song object from raw notes.
  function prepare(raw, source, opts = {}) {
    let notes = raw.map(n => ({ ...n })).sort(byStart);
    if (source === 'hum') notes = cleanMono(notes);
    else if (source === 'song' || source === 'piano') notes = dropGhosts(cleanPoly(notes, source === 'song' ? 0.08 : 0.05, source === 'song' ? 0.3 : 0.2));
    if (notes.length) {
      const t0 = notes[0].s;
      if (source !== 'midi' && source !== 'demo' && t0 > 0.3) notes = notes.map(n => ({ ...n, s: n.s - t0 + 0.2 }));
    }
    const key = detectKey(notes);
    const beat = opts.bpm ? { period: 60 / opts.bpm, phase: opts.phase || 0, bpm: Math.round(opts.bpm) } : estimateBeat(source === 'hum' ? notes : melody(notes));
    const beatsPerBar = opts.beatsPerBar || 4;
    const chords = detectChords(notes, beat, key, beatsPerBar === 3 ? 3 : 2);
    return { notes, source, key, beat, beatsPerBar, chords };
  }

  // ---------- songs split into parts by the laptop server ----------
  const PART_ORDER = ['vocals', 'piano', 'guitar', 'bass', 'other', 'mix'];
  const PART_NAMES = { vocals: 'Vocals', piano: 'Piano', guitar: 'Guitar', bass: 'Bass', other: 'Other', mix: 'Whole mix' };
  const totalDur = ns => ns.reduce((a, n) => a + Math.min(n.d, 2), 0);

  // Lowest note at each onset (the bass line of a part), the mirror of melody().
  function lowLine(notes, minDur = 0.08) {
    const flip = ns => ns.map(n => ({ ...n, p: -n.p }));
    return flip(melody(flip(notes), minDur));
  }

  // res = server result: {parts: {vocals: [{p,s,d,v}], ...}, drums: [onset sec], duration}
  function prepareStems(res, opts = {}) {
    const raw = res.parts || {};
    const parts = {};
    for (const k of PART_ORDER) {
      const ns = (raw[k] || []).map(n => ({ ...n })).sort(byStart);
      if (!ns.length) continue;
      let c;
      if (k === 'vocals') c = cleanMono(ns);
      else if (k === 'bass') c = cleanMono(ns.filter(n => n.p < 67));
      else c = dropGhosts(cleanPoly(ns, 0.06, k === 'piano' ? 0.22 : 0.28));
      if (c.length >= 4) parts[k] = c;
    }
    let drums = (res.drums || []).slice();
    // Start the song shortly before the first pitched note.
    const all = Object.values(parts).flat();
    if (all.length) {
      const t0 = Math.min(...all.map(n => n.s));
      if (t0 > 0.3) {
        const sh = t0 - 0.2;
        for (const k in parts) parts[k] = parts[k].map(n => ({ ...n, s: n.s - sh }));
        drums = drums.map(t => t - sh).filter(t => t > -0.05);
      }
    }
    const notes = Object.entries(parts).filter(([k]) => k !== 'vocals').flatMap(([, v]) => v).sort(byStart);
    const dur = Math.max(1, (res.duration || 0));
    // Melody: the vocal line if there is enough singing, else the top line of the busiest other part.
    let melodyNotes = null, melodyFrom = null;
    if (parts.vocals && totalDur(parts.vocals) > Math.min(20, dur * 0.12)) { melodyNotes = parts.vocals; melodyFrom = 'vocals'; }
    else {
      const cand = ['piano', 'guitar', 'other', 'mix'].filter(k => parts[k]).sort((a, b) => totalDur(parts[b]) - totalDur(parts[a]));
      if (cand.length) { melodyNotes = parts[cand[0]]; melodyFrom = cand[0]; }
      else if (parts.vocals) { melodyNotes = parts.vocals; melodyFrom = 'vocals'; }
    }
    const harmony = notes.length ? notes : (melodyNotes || []);
    const key = detectKey([...harmony, ...(melodyNotes || [])]);
    let beat;
    if (opts.bpm) beat = { period: 60 / opts.bpm, phase: opts.phase || 0, bpm: Math.round(opts.bpm) };
    else {
      const on = drums.map(t => ({ p: 0, s: t, d: 0.1 }));
      if (parts.bass) on.push(...parts.bass);
      beat = estimateBeat(on.length >= 16 ? on : melody([...harmony, ...(melodyNotes || [])]));
    }
    const beatsPerBar = opts.beatsPerBar || 4;
    const chords = detectChords(harmony, beat, key, beatsPerBar === 3 ? 3 : 2);
    return { notes: notes.length ? notes : (melodyNotes || []), source: 'stems', parts, melodyNotes, melodyFrom, key, beat, beatsPerBar, chords, serverId: res.id };
  }

  // One part on its own. Easy: its top line. Medium: top and bottom lines. Full: every note.
  // Vocals stay in the right hand and bass in the left at every level.
  function arrangePart(song, part, level) {
    const ns = (song.parts && song.parts[part]) || [];
    if (!ns.length) return [];
    if (part === 'vocals') return fitRange(melody(ns), 60, 84).map(n => ({ ...n, h: 'R' }));
    if (part === 'bass') return fitRange(level === 'easy' ? lowLine(ns, 0.12) : lowLine(ns), 31, 59).map(n => ({ ...n, h: 'L' }));
    if (level === 'full') return splitHands(ns).sort(byStart);
    const top = melody(ns, level === 'easy' ? 0.12 : 0.08).map(n => ({ ...n, h: 'R' }));
    if (level === 'easy') return fitRange(top, 60, 84);
    const low = lowLine(ns).filter(n => !top.some(m => Math.abs(m.s - n.s) < 0.05 && m.p === n.p)).map(n => ({ ...n, h: 'L' }));
    if (!low.length) return top;
    // Keep the two hands apart: right hand at or above middle C, left hand below.
    return [...fitRange(top, 60, 84), ...fitRange(low, 36, 59)].sort(byStart);
  }

  return { SH, FL, PART_ORDER, PART_NAMES, detectKey, estimateBeat, detectChords, melody, lowLine, cleanMono, cleanPoly, dropGhosts, splitHands, arrange, arrangePart, prepare, prepareStems, pname, fitRange };
})();
if (typeof module !== 'undefined') module.exports = Core;
