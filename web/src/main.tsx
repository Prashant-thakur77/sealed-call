import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/archivo/wdth.css";
import { PROGRAM_ID } from "../../client/index.ts";
import { explorer, me, sol, start, useChain } from "./chain.ts";
import { startGame } from "./game.ts";
import { CallPage, CallerPage, Home, Lost, Proof, ReplayPage, Seal, StampBook, Wallet } from "./pages.tsx";
import { play, setSound, soundOn } from "./sound.ts";
import { Postmark, StampToast } from "./Stamps.tsx";
import { Link, Out } from "./ui.tsx";

function usePath() {
  const [p, set] = useState(location.pathname);
  useEffect(() => { const f = () => set(location.pathname); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  return p;
}
function Speaker() {
  const [on, set] = useState(soundOn);
  return <button className="speaker" aria-pressed={on} aria-label="Sound" title={on ? "Sound on" : "Sound off"} onClick={() => { setSound(!on); set(!on); if (!on) setTimeout(() => play("tick"), 40); }}><svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M4 12h6l8-7v22l-8-7H4z" fill="currentColor" />{on ? <path d="M22 11q4 5 0 10M25.500 7q7 9 0 18" /> : <path d="m22 12 8 8m0-8-8 8" />}</svg></button>;
}
/** The name, as big as it goes. Tap it anywhere to postmark it. */
function Wordmark() {
  const [marks, set] = useState<{ x: number; y: number; r: number; k: number }[]>([]), n = useRef(0);
  const add = (x: number, y: number) => { play("stamp"); set((m) => [...m, { x, y, r: ((n.current * 47) % 60) - 30, k: n.current++ }].slice(-24)); };
  return (
    <button className="wordmark" aria-label="Sealed Call. Press to postmark it" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(), key = e.detail === 0; add(key ? 120 + ((n.current * 283) % 960) : ((e.clientX - b.left) / b.width) * 1200, key ? 40 + ((n.current * 71) % 70) : ((e.clientY - b.top) / b.height) * 150); }}>
      <svg viewBox="0 0 1200 150" aria-hidden="true"><text x="600" y="124" textAnchor="middle" textLength="1160" lengthAdjust="spacingAndGlyphs">SEALED CALL</text>{marks.map((m) => <g key={m.k} className="mark"><Postmark x={m.x} y={m.y} turn={m.r} /></g>)}</svg>
    </button>
  );
}
function App() {
  const path = usePath(), s = useChain(), [, a, b] = path.split("/");
  useEffect(() => { start(); startGame(); }, []);
  useEffect(() => { document.title = a === "seal" ? "Seal a call" : a === "proof" ? "Sealed Call proof" : a === "wallet" ? "Your play money" : a === "stamps" ? "Your stamp book" : "Sealed Call"; }, [a]);
  const page = a === "seal" ? <Seal /> : a === "proof" ? <Proof /> : a === "wallet" ? <Wallet /> : a === "replay" ? <ReplayPage /> : a === "call" && b ? <CallPage key={b} address={b} /> : a === "caller" && b ? <CallerPage key={b} who={b} /> : a === "stamps" ? <StampBook /> : a ? <Lost /> : <Home />;
  return (
    <>
      <a className="skip" href="#main">Skip to the call</a>
      <header><Link to="/" className="logo"><img src="/icon.svg" alt="" width="34" height="34" /><span>Sealed Call</span></Link>
        <nav><Link to="/seal">Seal a call</Link><Link to="/stamps">Stamps</Link><Link to={`/caller/${me.publicKey.toBase58()}`}>My record</Link><Link to="/proof">Proof</Link></nav>
        <Speaker /><Link to="/wallet" className="purse">{s.vaultOnRollup && s.vault !== null ? `${sol(s.vault)} SOL` : "Play money"}</Link>
      </header>
      <main id="main">{page}</main>
      <div className="airmail" />
      <footer><Wordmark /><p>Devnet only. No real money, no advice.</p><p className="links"><Out href={explorer("address", PROGRAM_ID.toBase58())}>Program</Out><Out href="https://github.com/Prashant-thakur77/sealed-call">Code</Out><Link to="/proof">Proof</Link></p></footer>
      <StampToast />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
