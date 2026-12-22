import { useEffect, useState, type ReactNode } from "react";
import { PublicKey } from "@solana/web3.js";
import { decodeMarket } from "../../client/index.ts";
import { sol } from "./chain.ts";
import { Envelope, callText, price } from "./Envelope.tsx";
import recorded from "./recorded.json";

const real = decodeMarket(new PublicKey(recorded.address), Uint8Array.from(atob(recorded.data), (c) => c.charCodeAt(0)));
/** A real settled call played back in 20 seconds. Works with no network at all, and says it's a recording. */
export function Replay({ headline }: { headline?: ReactNode }) {
  const [t, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => (x + 0.25) % 26), 250); return () => clearInterval(i); }, []);
  const status = t < 8 ? 0 : t < 16 ? 1 : 3, left = status === 0 ? 8 - t : 16 - t;
  const m = { ...real, status, outcome: status === 3 ? real.outcome : 0, receiptsOk: status === 3, ticks: Math.floor(t * 4) };
  return (
    <div className="table">
      <div className="env-wrap"><Envelope m={m} left={left} share={left / 8} from="a recorded caller" /></div>
      <div className="table-side">
        {headline}
        <p className="tag">Recorded on devnet, 22 December 2026. Played faster than it happened.</p>
        <p className="state">{status === 0 ? "The call is sealed. Nobody can read it. Followers tail it or fade it." : status === 1 ? "The bell rang. Everyone has the same price, and the clock checks the target every second." : `It was ${callText(real)}: ${price(real.entryPrice)} to ${price(real.exitPrice)}. It hit, so Tail split the ${sol(real.fadePool)} SOL Fade pool.`}</p>
      </div>
    </div>
  );
}
