'use strict';
/* Suoni dei giochi di casa: tutti sintetizzati al momento con Web Audio (nessun file da scaricare).
   Suoni.play(nome, opzioni) · Suoni.on() · Suoni.toggle() · Suoni.button(el) per il pulsante 🔊/🔇.
   La scelta "audio spento" vale per tutti i giochi dello stesso sito ed è ricordata sul dispositivo. */
// eslint-disable-next-line no-redeclare, no-unused-vars
var Suoni = (() => {
  const KEY = 'giochi_audio_off';
  let ctx = null; let out = null; let noiseBuf = null; let off = false;
  const buttons = [];
  try { off = localStorage.getItem(KEY) === '1'; } catch (e) { /* memoria non disponibile */ }

  function ready() {
    if (off) return null;
    try {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
        out = ctx.createGain(); out.gain.value = 0.9;
        out.connect(comp); comp.connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) { ctx = null; }
    return ctx && ctx.state === 'running' ? ctx : null;
  }
  // i browser accendono l'audio solo dopo un tocco
  const unlock = () => { if (!off && (!ctx || ctx.state !== 'running')) ready(); };
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock);

  /* --- mattoncini --- */
  function env(g, t0, vol, attack, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }
  // nota: f → f2 (glissato), filtro facoltativo, vibrato facoltativo
  function tone(o) {
    const t0 = ctx.currentTime + (o.at || 0); const dur = o.dur || 0.2;
    const osc = ctx.createOscillator(); const g = ctx.createGain();
    osc.type = o.type || 'triangle';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + (o.glide || dur));
    if (o.detune) osc.detune.value = o.detune;
    if (o.vib) {
      const lfo = ctx.createOscillator(); const lg = ctx.createGain();
      lfo.frequency.value = o.vib; lg.gain.value = o.vibDepth || 8;
      lfo.connect(lg); lg.connect(osc.frequency); lfo.start(t0); lfo.stop(t0 + dur + 0.05);
    }
    let node = osc;
    if (o.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; f.Q.value = o.q || 0.7; node.connect(f); node = f; }
    env(g, t0, o.vol || 0.2, o.attack || 0.008, dur);
    node.connect(g); g.connect(out);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  function noise(o) {
    const t0 = ctx.currentTime + (o.at || 0); const dur = o.dur || 0.1;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = o.filter || 'bandpass';
    f.frequency.setValueAtTime(o.f || 2000, t0);
    if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t0 + dur);
    f.Q.value = o.q || 1;
    const g = ctx.createGain(); env(g, t0, o.vol || 0.2, o.attack || 0.004, dur);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(t0, Math.random() * 0.5); src.stop(t0 + dur + 0.05);
  }
  const notes = (fs, step, o) => fs.forEach((f, i) => tone(Object.assign({}, o, { f, at: (o.at || 0) + i * step })));
  const chord = (fs, o) => fs.forEach((f) => tone(Object.assign({}, o, { f })));
  // "ottoni": due seghe un po' stonate tra loro dentro un filtro
  const brass = (f, at, dur, vol) => { tone({ f, at, dur, vol, type: 'sawtooth', lp: 2200, attack: 0.03 }); tone({ f, at, dur, vol: vol * 0.7, type: 'sawtooth', lp: 2200, attack: 0.03, detune: 9 }); };
  function drumroll(at, dur, vol) {
    for (let t = 0; t < dur; t += 0.036) noise({ at: at + t, dur: 0.05, vol: vol * (0.55 + 0.45 * t / dur) * (0.8 + Math.random() * 0.4), f: 1700, q: 0.8 });
  }
  const cymbal = (at, vol) => noise({ at, dur: 1.1, vol, filter: 'highpass', f: 5500, q: 0.5, attack: 0.002 });

  /* --- la libreria --- */
  const S = {
    click: () => { tone({ f: 1250, dur: 0.045, vol: 0.07, type: 'sine' }); noise({ dur: 0.02, vol: 0.05, f: 4000 }); },
    tick: (o) => { noise({ dur: 0.022, vol: (o && o.vol) || 0.22, f: 2600, q: 3 }); tone({ f: 1900, dur: 0.018, vol: 0.04, type: 'square' }); },
    roll: () => tone({ f: 900 + Math.random() * 500, dur: 0.035, vol: 0.06, type: 'square', lp: 2500 }),
    countdown: (o) => { const last = o && o.n <= 3; tone({ f: last ? 1175 : 880, dur: last ? 0.16 : 0.1, vol: last ? 0.26 : 0.16, type: 'sine' }); },
    go: () => { tone({ f: 300, f2: 1300, dur: 0.22, vol: 0.12, type: 'sine' }); chord([523, 659, 784], { at: 0.2, dur: 0.45, vol: 0.13, type: 'triangle' }); },
    buzzer: () => { tone({ f: 138, dur: 0.75, vol: 0.22, type: 'sawtooth', lp: 1400, attack: 0.01 }); tone({ f: 146, dur: 0.75, vol: 0.22, type: 'sawtooth', lp: 1400, attack: 0.01 }); },
    stop: () => {
      for (let i = 0; i < 3; i++) tone({ f: 1050, f2: 620, at: i * 0.2, dur: 0.18, vol: 0.2, type: 'square', lp: 3200 });
      noise({ at: 0.6, dur: 0.35, vol: 0.3, filter: 'lowpass', f: 900 }); tone({ f: 98, at: 0.6, dur: 0.35, vol: 0.3, type: 'sine' });
    },
    letter: () => { tone({ f: 1568, dur: 0.9, vol: 0.18, type: 'sine' }); tone({ f: 2093, dur: 0.6, vol: 0.09, type: 'sine', at: 0.01 }); tone({ f: 3136, dur: 0.35, vol: 0.05, type: 'sine', at: 0.02 }); noise({ dur: 0.5, vol: 0.05, filter: 'highpass', f: 7000 }); },
    ok: () => { tone({ f: 988, dur: 0.16, vol: 0.18, type: 'triangle' }); tone({ f: 1480, at: 0.11, dur: 0.32, vol: 0.18, type: 'triangle' }); },
    blip: () => tone({ f: 1320, dur: 0.07, vol: 0.07, type: 'sine' }),
    ko: () => { tone({ f: 220, f2: 150, dur: 0.42, vol: 0.2, type: 'sawtooth', lp: 900 }); tone({ f: 225, f2: 155, dur: 0.42, vol: 0.12, type: 'sawtooth', lp: 900 }); },
    vote: () => { noise({ dur: 0.04, vol: 0.12, f: 900, q: 2 }); tone({ f: 330, dur: 0.07, vol: 0.12, type: 'sine' }); },
    save: () => tone({ f: 660, f2: 1100, dur: 0.12, vol: 0.13, type: 'sine' }),
    whoosh: () => noise({ dur: 0.38, vol: 0.16, f: 350, f2: 3200, q: 1.3, attack: 0.12 }),
    pop: () => tone({ f: 520, f2: 1250, dur: 0.08, vol: 0.13, type: 'sine', glide: 0.05 }),
    join: () => notes([784, 1175], 0.08, { dur: 0.14, vol: 0.12, type: 'sine' }),
    ready: () => notes([880, 1320], 0.07, { dur: 0.12, vol: 0.12, type: 'triangle' }),
    turn: () => notes([1047, 1319, 1568], 0.075, { dur: 0.16, vol: 0.16, type: 'sine' }),
    book: () => { tone({ f: 1318, dur: 0.7, vol: 0.2, type: 'sine' }); tone({ f: 2636, dur: 0.4, vol: 0.07, type: 'sine' }); },
    ding: (o) => { const n = Math.min((o && o.n) || 1, 8); const gap = (o && o.gap) || 0.18; for (let i = 0; i < n; i++) { tone({ f: 1320, at: i * gap, dur: 0.45, vol: 0.17, type: 'sine' }); tone({ f: 2640, at: i * gap, dur: 0.2, vol: 0.05, type: 'sine' }); } },
    coins: (o) => { const n = Math.min((o && o.n) || 4, 10); for (let i = 0; i < n; i++) { tone({ f: i % 2 ? 2093 : 1568, at: i * 0.065, dur: 0.12, vol: 0.09, type: 'square', lp: 4000 }); } },
    spin: () => noise({ dur: 0.6, vol: 0.14, f: 500, f2: 2400, q: 1, attack: 0.05 }),
    bankrupt: () => { [[392, 370], [370, 349], [349, 330], [330, 247]].forEach(([a, b], i) => tone({ f: a, f2: b, at: i * 0.38, dur: i === 3 ? 0.95 : 0.34, vol: 0.2, type: 'sawtooth', lp: 1300, vib: i === 3 ? 6 : 0, vibDepth: 6 })); },
    jolly: () => { for (let i = 0; i < 7; i++) tone({ f: 1568 * Math.pow(1.122, i), at: i * 0.045, dur: 0.16, vol: 0.08, type: 'sine' }); },
    reveal: () => { drumroll(0, 0.7, 0.16); cymbal(0.72, 0.12); },
    drumroll: (o) => { const d = (o && o.dur) || 1.2; drumroll(0, d, 0.16); cymbal(d + 0.02, 0.14); },
    score: (o) => { const n = Math.min((o && o.n) || 5, 12); for (let i = 0; i < n; i++) tone({ f: 880 + i * 60, at: i * 0.05, dur: 0.06, vol: 0.06, type: 'square', lp: 3000 }); },
    fanfare: () => {
      [392, 523, 659].forEach((f, i) => brass(f, i * 0.13, 0.14, 0.09));
      brass(784, 0.42, 0.22, 0.1); brass(659, 0.66, 0.12, 0.09);
      [523, 659, 784, 1047].forEach((f) => brass(f, 0.8, 1.1, 0.06));
      cymbal(0.8, 0.1);
    },
    applause: (o) => {
      const dur = (o && o.dur) || 2.2;
      for (let i = 0; i < dur * 70; i++) {
        const at = Math.random() * dur; const fade = at > dur - 0.6 ? (dur - at) / 0.6 : 1;
        noise({ at, dur: 0.03 + Math.random() * 0.03, vol: (0.05 + Math.random() * 0.08) * fade, f: 1500 + Math.random() * 2500, q: 1.5 });
      }
    },
    lose: () => notes([523, 440, 392], 0.18, { dur: 0.3, vol: 0.12, type: 'triangle' }),
    info: () => tone({ f: 660, dur: 0.12, vol: 0.12, type: 'sine' })
  };

  function paint() { buttons.forEach((b) => { b.textContent = off ? '🔇' : '🔊'; b.setAttribute('aria-label', off ? 'Accendi i suoni' : 'Spegni i suoni'); b.setAttribute('aria-pressed', off ? 'false' : 'true'); }); }
  return {
    play(name, opt) { try { if (S[name] && ready()) S[name](opt); } catch (e) { /* audio non disponibile */ } },
    on() { return !off; },
    toggle() {
      off = !off;
      try { localStorage.setItem(KEY, off ? '1' : '0'); } catch (e) { /* ignorato */ }
      if (off && ctx) ctx.suspend().catch(() => {}); else { ready(); this.play('ready'); }
      paint();
      return !off;
    },
    // collega un pulsante 🔊/🔇
    button(b) { if (!b) return; buttons.push(b); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); this.toggle(); }); paint(); }
  };
})();
