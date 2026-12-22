import { useEffect, useId, useState, type ReactNode } from "react";
import { STAMPS, seen, useFresh, type StampId } from "./game.ts";
import { play } from "./sound.ts";
import { Link } from "./ui.tsx";

const B = "#1b2ad6", I = "#0a0f3d", Y = "#ffd21f", R = "#e0301a", W = "#fff", P = "#e4e7ff";
const line = { fill: "none", stroke: I, strokeWidth: 5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
/** Every picture is drawn on a 100 by 100 field, flat colour and one thick ink line. */
const ART: Record<string, { ground: string; art: ReactNode }> = {
  post: { ground: Y, art: <><path d="M8 36h14M4 50h18M8 64h14" {...line} /><path d="M30 28h58v44H30z" fill={W} {...{ stroke: I, strokeWidth: 5, strokeLinejoin: "round" }} /><path d="m31 30 28 24 28-24" {...line} /></> },
  bluff: { ground: R, art: <><path d="M18 20h42v58H18z" transform="rotate(-12 40 50)" fill={W} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M42 24h42v58H42z" transform="rotate(10 62 52)" fill={I} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="m54 42 18 22m0-22L54 64" {...line} stroke={Y} strokeWidth="7" /></> },
  company: { ground: B, art: <><circle cx="36" cy="50" r="25" fill={Y} stroke={I} strokeWidth="5" /><circle cx="66" cy="50" r="25" fill={W} stroke={I} strokeWidth="5" /><path d="M24 46v2M38 46v2M24 58q7 7 14 0M60 46v2M76 46v2M60 58q8 7 16 0" {...line} /></> },
  second: { ground: P, art: <><path d="M80 34A36 36 0 1 0 86 56" {...line} stroke={R} strokeWidth="8" /><path d="m84 16-2 20-19-4" {...line} stroke={R} strokeWidth="8" /><path d="M32 40h36v26H32z" fill={W} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="m33 42 17 13 17-13" {...line} /></> },
  xray: { ground: I, art: <><path d="M6 50q44-46 88 0-44 46-88 0Z" fill={W} /><circle cx="50" cy="50" r="19" fill={R} /><circle cx="50" cy="50" r="8" fill={I} /><path d="M50 6v10M22 13l5 9M78 13l-5 9" {...line} stroke={Y} /></> },
  first: { ground: Y, art: <><path d="m34 58-10 34 14-7 9 11 7-32M66 58l10 34-14-7-9 11-7-32" fill={B} stroke={I} strokeWidth="5" strokeLinejoin="round" /><circle cx="50" cy="40" r="31" fill={R} stroke={I} strokeWidth="5" /><path d="m41 32 11-8v33M42 57h20" {...line} stroke={W} strokeWidth="8" /></> },
  three: { ground: B, art: <>{[[28, 64], [72, 64], [50, 34]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="21" fill={R} stroke={I} strokeWidth="5" /><path d={`m${x - 8} ${y} 6 7 11-13`} {...line} stroke={W} /></g>)}</> },
  nosy: { ground: R, art: <><circle cx="43" cy="42" r="28" fill={P} stroke={I} strokeWidth="6" /><path d="m64 64 26 26" {...line} strokeWidth="11" /><path d="M43 27a8 8 0 0 0-5 14l-4 17h18l-4-17a8 8 0 0 0-5-14Z" fill={I} /></> },
  signed: { ground: P, art: <><path d="m34 60-8 34 24-12 24 12-8-34" fill={Y} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M50 8c10 0 12 6 20 9s13 9 12 19 4 13-3 21-11 13-20 13-18 4-26-3-14-10-14-20-1-15 6-22S40 8 50 8Z" fill={R} stroke={I} strokeWidth="5" /><path d="M35 34h30v20H35zl15 12 15-12" {...line} stroke={W} strokeWidth="4" /></> },
  delivered: { ground: B, art: <><path d="M44 58h12v36H44z" fill={I} /><path d="M12 62V40a18 18 0 0 1 18-18h40a18 18 0 0 1 18 18v22Z" fill={R} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M30 22a18 18 0 0 1 18 18v22" {...line} /><path d="M74 44V8h16v12H75" fill={Y} stroke={I} strokeWidth="5" strokeLinejoin="round" /></> },
  sides: { ground: Y, art: <><path d="M50 8v86" {...line} strokeWidth="8" /><path d="M20 18h54l14 13-14 13H20z" fill={W} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M80 50H26L12 63l14 13h54z" fill={I} stroke={I} strokeWidth="5" strokeLinejoin="round" /></> },
  bell: { ground: R, art: <><path d="M20 72q10-8 10-30a20 20 0 0 1 40 0q0 22 10 30Z" fill={Y} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M42 80a9 9 0 0 0 16 0M50 21v-9M12 30q-6 12 0 24M88 30q6 12 0 24" {...line} /></> },
  open: { ground: B, art: <><path d="M12 48 50 14l38 34v42H12z" fill={P} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M24 22h52v46H24z" fill={W} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="m38 42 9 10 17-19" {...line} stroke={R} strokeWidth="8" /><path d="M12 50 42 72q8 6 16 0L88 50v40H12z" fill={Y} stroke={I} strokeWidth="5" strokeLinejoin="round" /></> },
  lost: { ground: P, art: <><path d="M14 26h72v50H14z" fill={W} stroke={I} strokeWidth="5" strokeLinejoin="round" /><path d="M66 42H36M46 32 34 42l12 10" {...line} stroke={R} strokeWidth="7" /><path d="M28 64h30" {...line} /></> },
  "Momentum bot": { ground: Y, art: <g transform="skewX(-12) translate(12 0)"><path d="M-2 34h16M-8 50h20M-2 66h16" {...line} /><rect x="24" y="20" width="56" height="58" rx="10" fill={R} stroke={I} strokeWidth="5" /><rect x="34" y="34" width="46" height="16" fill={W} /><path d="M52 38v8M70 38v8" {...line} strokeWidth="7" /><path d="M42 64h28" {...line} /></g> },
  "Contrarian bot": { ground: B, art: <g transform="rotate(180 50 50)"><path d="M50 22V10" {...line} /><circle cx="50" cy="8" r="6" fill={Y} /><rect x="18" y="22" width="64" height="58" rx="10" fill={P} stroke={I} strokeWidth="5" /><path d="M36 44v7M64 44v7" {...line} strokeWidth="8" /><path d="M30 35l14 4M70 35l-14 4M36 68q14-9 28 0" {...line} /></g> },
  "Coinflip bot": { ground: R, art: <><path d="M50 12a38 38 0 0 1 0 76Z" fill={I} /><path d="M50 12a38 38 0 0 0 0 76Z" fill={Y} /><circle cx="50" cy="50" r="38" fill="none" stroke={I} strokeWidth="5" /><path d="M36 40v8" {...line} strokeWidth="8" /><path d="m59 39 10 10m0-10L59 49" {...line} stroke={W} /><path d="M32 63q9 9 18 6" {...line} /><path d="M50 69q10-6 18-4" {...line} stroke={W} /></> },
  someone: { ground: P, art: <><circle cx="50" cy="36" r="20" fill={B} stroke={I} strokeWidth="5" /><path d="M14 92q4-34 36-34t36 34Z" fill={Y} stroke={I} strokeWidth="5" strokeLinejoin="round" /></> },
};
export const faceOf = (name: string) => (ART[name] ? name : "someone");

const DOTS = [...Array.from({ length: 10 }, (_, i) => [i * 13.33, 0]), ...Array.from({ length: 10 }, (_, i) => [i * 13.33, 146]), ...Array.from({ length: 12 }, (_, i) => [0, i * 13.27]), ...Array.from({ length: 12 }, (_, i) => [120, i * 13.27])];
/** The perforated stamp itself, as SVG content on a 120 by 146 field, so it can also sit inside the envelope drawing. */
export function StampArt({ art, off, value }: { art: string; off?: boolean; value?: string }) {
  const id = `perf-${useId().replace(/[^a-z0-9]/gi, "")}`, a = ART[art] ?? ART.someone;
  return (
    <g>
      <mask id={id}><rect width="120" height="146" fill="#fff" />{DOTS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4.4" fill="#000" />)}</mask>
      <g mask={`url(#${id})`}>
        <rect width="120" height="146" fill={W} />
        <rect x="10" y="10" width="100" height="126" fill={off ? P : a.ground} />
        {off ? <path d="M42 62a18 18 0 1 1 26 16q-8 4-8 13M60 104v1" fill="none" stroke="#6b75cf" strokeWidth="9" strokeLinecap="round" /> : <><svg x="17" y="17" width="86" height="86" viewBox="0 0 100 100">{a.art}</svg><path d="M10 110h100v26H10z" fill={I} /><text x="60" y="129" textAnchor="middle" fill={W} className="stamp-value">{value ?? "SEALED"}</text></>}
      </g>
    </g>
  );
}
export const Stamp = ({ art, off, value, className = "" }: { art: string; off?: boolean; value?: string; className?: string }) => <svg className={`postage ${className}`} viewBox="0 0 120 146" aria-hidden="true"><StampArt art={art} off={off} value={value} /></svg>;

/** Round cancellation mark with the date in it. */
export const Postmark = ({ text = "SEALED CALL", x = 0, y = 0, turn = 0 }: { text?: string; x?: number; y?: number; turn?: number }) => {
  const id = `ring-${useId().replace(/[^a-z0-9]/gi, "")}`, day = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short" }).toUpperCase();
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`} fill="none" stroke="currentColor" strokeWidth="3">
      <circle r="46" /><circle r="27" /><path d="M50-18q12-8 24 0t24 0 24 0M52 0q12-8 24 0t24 0 24 0M50 18q12-8 24 0t24 0 24 0" />
      <path id={id} d="M-33 0a33 33 0 1 1 66 0a33 33 0 1 1-66 0" stroke="none" />
      <text className="postmark-text" stroke="none" fill="currentColor"><textPath href={`#${id}`} startOffset="6">{text} · {text}</textPath></text>
      <text y="5" textAnchor="middle" className="postmark-day" stroke="none" fill="currentColor">{day}</text>
    </g>
  );
};

/** A new stamp lands on the page, whatever page that is. */
export function StampToast() {
  const id = useFresh()[0];
  useEffect(() => { if (!id) return; const a = setTimeout(() => play("stamp"), 2000), b = setTimeout(() => seen(id), 8000); return () => { clearTimeout(a); clearTimeout(b); }; }, [id]);
  const s = STAMPS.find((x) => x.id === id);
  return <div className="toasts" role="status">{s && <Link key={id} to="/stamps" className="toast"><Stamp art={s.id} /><span><b>New stamp: {s.name}</b>See your stamp book</span></Link>}</div>;
}

const SCRAPS = Array.from({ length: 42 }, (_, i) => { const a = (i / 42) * Math.PI * 2 + (i % 5) * 0.2, d = 32 + ((i * 37) % 40); return { "--x": `${Math.cos(a) * d}cqw`, "--y": `${Math.sin(a) * d * 0.7 - 14}cqw`, "--r": `${(i * 97) % 720 - 360}deg`, "--d": `${(i % 7) * 22}ms`, background: [Y, R, W, P][i % 4], width: 8 + (i % 4) * 4, height: 10 + (i % 3) * 6 } as React.CSSProperties; });
/** Torn paper, thrown from the envelope when you win. */
export const Scraps = () => { const [on, set] = useState(true); useEffect(() => { const t = setTimeout(() => set(false), 2600); return () => clearTimeout(t); }, []); return on ? <div className="scraps" aria-hidden="true">{SCRAPS.map((s, i) => <i key={i} style={s} />)}</div> : null; };
export type { StampId };
