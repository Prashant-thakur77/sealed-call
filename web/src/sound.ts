/** Every sound is made in the browser. Nothing plays before the first tap, and the header button turns it off. */
const KEY = "sealed-call:sound";
let on = (() => { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } })();
let ctx: AudioContext | null = null, out: GainNode;
const wake = () => {
  if (!ctx) { try { ctx = new AudioContext(); out = ctx.createGain(); out.gain.value = 0.5; out.connect(ctx.destination); } catch { return; } }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
};
if (typeof window !== "undefined") for (const e of ["pointerdown", "keydown"]) addEventListener(e, wake, { passive: true });

export const soundOn = () => on;
export const setSound = (v: boolean) => { on = v; try { localStorage.setItem(KEY, v ? "on" : "off"); } catch { /* not essential */ } };

function tone(freq: number, at: number, len: number, vol: number, type: OscillatorType = "sine", to = freq) {
  const o = ctx!.createOscillator(), g = ctx!.createGain(), t = ctx!.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(freq, t); if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.05);
}
function paper(at: number, len: number, vol: number, from: number, to: number) {
  const n = Math.floor(ctx!.sampleRate * len), b = ctx!.createBuffer(1, n, ctx!.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (0.5 + 0.5 * Math.random()) * (1 - i / n);
  const s = ctx!.createBufferSource(), f = ctx!.createBiquadFilter(), g = ctx!.createGain(), t = ctx!.currentTime + at;
  s.buffer = b; f.type = "bandpass"; f.Q.value = 0.8; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len); g.gain.value = vol;
  s.connect(f).connect(g).connect(out); s.start(t);
}
const kit = {
  tick: () => tone(1500, 0, 0.05, 0.12, "triangle"),
  beat: () => { tone(70, 0, 0.16, 0.5, "sine", 45); tone(62, 0.17, 0.18, 0.35, "sine", 40); },
  bell: () => [1, 2, 2.76, 5.4].forEach((r, i) => tone(620 * r, 0, 1.6 / (i + 1), 0.28 / (i + 1))),
  stake: () => { paper(0, 0.09, 0.4, 900, 2600); tone(330, 0.04, 0.1, 0.2, "triangle", 520); },
  cross: () => paper(0, 0.12, 0.3, 3200, 1500),
  open: () => { paper(0, 0.42, 0.8, 700, 4200); tone(90, 0.95, 0.2, 0.7, "sine", 50); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.35, 0.22, "triangle")),
  lose: () => { tone(247, 0, 0.3, 0.2, "triangle", 233); tone(185, 0.22, 0.55, 0.2, "triangle", 160); },
  stamp: () => { tone(120, 0, 0.14, 0.7, "sine", 55); paper(0, 0.06, 0.5, 500, 1200); tone(1319, 0.16, 0.3, 0.12, "triangle"); },
};
export function play(name: keyof typeof kit) {
  if (!on || !ctx || ctx.state !== "running" || document.visibilityState !== "visible") return;
  try { kit[name](); } catch { /* sound is never essential */ }
}
