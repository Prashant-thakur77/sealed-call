import { COINS, LONG, type MarketHead } from "../../client/index.ts";
import { Postmark, StampArt } from "./Stamps.tsx";

export const clock = (s: number) => { const t = Math.max(0, Math.ceil(s)); return t >= 3600 ? `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
export const price = (p: bigint | number) => { const n = typeof p === "bigint" ? Number(p) / 1e8 : p, d = n > 10_000 ? 0 : n > 1_000 ? 2 : 3; return n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); };
export const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
export const callText = (m: MarketHead) => `${COINS[m.revealedCoin].symbol} ${m.revealedSide === LONG ? "up" : "down"} ${pct(m.revealedTargetBps)}`;

const waves = (y: number, flip: number) => Array.from({ length: 16 }, (_, i) => `${i ? "" : `M-10 ${y}`} q10 ${flip * 11} 20 0 t20 0`).join("");
/** The tint printed inside bank envelopes so nobody can read through the paper. */
export const Tint = ({ id }: { id: string }) => (
  <pattern id={id} width="80" height="22" patternUnits="userSpaceOnUse">
    <path d={`${waves(6, 1)}`} fill="none" stroke="#1b2ad6" strokeWidth="1.6" />
    <path d={`${waves(6, -1)}`} fill="none" stroke="#1b2ad6" strokeWidth="1.6" />
    <path d={`${waves(17, 1)}`} fill="none" stroke="#1b2ad6" strokeWidth="2.6" />
    <path d="M0 11.5h80" stroke="#1b2ad6" strokeWidth="1" strokeDasharray="5 5" />
  </pattern>
);

const R = 96, C = 2 * Math.PI * R;
export function Envelope({ m, left, share, from, face, tense }: { m: MarketHead; left: number; share: number; from: string; face?: string; tense?: boolean }) {
  const call = m.receiptsOk ? callText(m) : "", settled = m.status === 3, watching = m.status === 1 || m.status === 2, opened = settled && m.sealed && m.receiptsOk;
  const hit = m.outcome === 1;
  const label = settled ? `Opened: ${opened ? callText(m) : "refunded"}` : watching ? `Sealed call from ${from}, being watched, ${clock(left)} left` : `Sealed call from ${from}, bell in ${clock(left)}`;
  return (
    <svg className={`env ${opened ? "opened" : settled ? "void" : watching ? "watching" : "sealed"}${tense ? " tense" : ""}`} viewBox="0 0 600 545" role="img" aria-label={label}>
      <defs>
        <Tint id="tint" />
        <clipPath id="pocket"><path d="M46 90H554a16 16 0 0 1 16 16V434a16 16 0 0 1-16 16H46a16 16 0 0 1-16-16V106a16 16 0 0 1 16-16Z" /></clipPath>
      </defs>
      <g className="env-shift">
        <path d="M58 452H594V120l-20-10V436Z" fill="#0d1790" opacity=".55" />
        <g clipPath="url(#pocket)"><rect x="30" y="90" width="540" height="360" fill="#e4e7ff" /><rect x="30" y="90" width="540" height="360" fill="url(#tint)" /></g>
        <g className="flap-back"><path d="M36 92 288 286q12 9 24 0L564 92Z" fill="#e4e7ff" /><path d="M36 92 288 286q12 9 24 0L564 92Z" fill="url(#tint)" /></g>
        <g className="letter">
          <rect x="66" y="112" width="468" height="318" rx="6" fill="#fff" stroke="#c9ceff" strokeWidth="2" />
          {opened && (
            <g className="letter-ink" textAnchor="middle">
              <text x="300" y="186" className="big" style={{ fontSize: Math.min(56, 590 / call.length) }}>{call}</text>
              <text x="300" y="228" className="mid">{price(m.entryPrice)} at the bell, {price(m.exitPrice)} at the end</text>
            </g>
          )}
        </g>
        <g clipPath="url(#pocket)">
          <path d="M30 90 292 292q8 6 16 0L570 90V450H30Z" fill="#fff" />
          <path d="M30 92 292 292q8 6 16 0L570 92" stroke="#c3c9ff" strokeWidth="3" fill="none" />
          <path d="M30 450 262 262M570 450 338 262" stroke="#d5d9ff" strokeWidth="3" fill="none" />
        </g>
        <g className="flap-front"><path d="M46 90H554q22 2 8 14L314 296q-14 10-28 0L38 104Q24 92 46 90Z" fill="#fff" stroke="#c3c9ff" strokeWidth="3" /></g>
        {face && <g className="franked"><g transform="translate(476 330) rotate(3) scale(.68)"><StampArt art={face} value={m.mode === 1 ? "FLASH" : "SEALED"} /></g><g color="#0a0f3d" opacity=".8"><Postmark x={452} y={352} turn={-14} /></g></g>}
        {settled ? (
          <g className="stamp" textAnchor="middle"><g transform="translate(300 388) rotate(-5)">
            <rect x="-168" y="-40" width="336" height="80" rx="10" fill={hit ? "#ffd21f" : m.outcome === 3 ? "#e4e7ff" : "#0a0f3d"} />
            <text y="17" className="stamp-text" fill={hit || m.outcome === 3 ? "#0a0f3d" : "#fff"}>{hit ? "Call hit" : m.outcome === 3 ? "Refunded" : "Call missed"}</text>
          </g></g>
        ) : (
          <g className="seal" textAnchor="middle" transform="translate(300 268)">
            <circle r="112" fill="#0d1790" opacity=".16" cx="4" cy="8" />
            <circle r="112" fill={watching ? "#0a0f3d" : "#e0301a"} />
            <circle r={R} fill="none" stroke="#fff" strokeOpacity=".28" strokeWidth="9" />
            <circle r={R} fill="none" stroke={watching ? "#ffd21f" : "#fff"} strokeWidth="9" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, Math.max(0, share)))} transform="rotate(-90)" className="ring" />
            {watching && <circle key={m.ticks} r={R} className="tick" />}
            <text y="16" className="time">{m.sealed ? clock(left) : "…"}</text>
            <text y="50" className="seal-label">{watching ? "still sealed" : m.sealed ? "to the bell" : "sealing"}</text>
          </g>
        )}
      </g>
    </svg>
  );
}
