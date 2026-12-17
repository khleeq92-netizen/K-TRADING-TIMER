// K Trading Timer — alert tones synthesised with Web Audio.

let ctx = null;

/** 'alarm': three rising double-beeps (~2.4 s). 'chime': one soft two-note chime. */
export async function playTone(kind = 'alarm') {
  ctx = ctx || new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const start = ctx.currentTime + 0.05;
  const notes =
    kind === 'chime'
      ? [[880, 0, 0.35], [1318.5, 0.18, 0.6]]
      : [0, 0.8, 1.6].flatMap((t) => [[988, t, 0.16], [1318.5, t + 0.2, 0.22]]);
  let end = start;
  for (const [freq, at, len] of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t0 = start + at;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + len + 0.05);
    end = Math.max(end, t0 + len + 0.05);
  }
  await new Promise((r) => setTimeout(r, (end - ctx.currentTime) * 1000));
}
