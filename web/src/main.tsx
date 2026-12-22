import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/archivo/wdth.css";
import "./style.css";
import { PROGRAM_ID } from "../../client/index.ts";
import { explorer, me, sol, start, useChain } from "./chain.ts";
import { CallPage, CallerPage, Home, Proof, ReplayPage, Seal, Wallet } from "./pages.tsx";
import { Link, Out } from "./ui.tsx";

function usePath() {
  const [p, set] = useState(location.pathname);
  useEffect(() => { const f = () => set(location.pathname); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  return p;
}
function App() {
  const path = usePath(), s = useChain(), [, a, b] = path.split("/");
  useEffect(start, []);
  useEffect(() => { document.title = a === "seal" ? "Seal a call" : a === "proof" ? "Sealed Call proof" : a === "wallet" ? "Your play money" : "Sealed Call"; }, [a]);
  const page = a === "seal" ? <Seal /> : a === "proof" ? <Proof /> : a === "wallet" ? <Wallet /> : a === "replay" ? <ReplayPage /> : a === "call" && b ? <CallPage key={b} address={b} /> : a === "caller" && b ? <CallerPage key={b} who={b} /> : <Home />;
  return (
    <>
      <a className="skip" href="#main">Skip to the call</a>
      <header><Link to="/" className="logo"><img src="/icon.svg" alt="" width="34" height="34" /><span>Sealed Call</span></Link>
        <nav><Link to="/seal">Seal a call</Link><Link to={`/caller/${me.publicKey.toBase58()}`}>My record</Link><Link to="/proof">Proof</Link></nav>
        <Link to="/wallet" className="purse">{s.vaultOnRollup && s.vault !== null ? `${sol(s.vault)} SOL` : "Play money"}</Link>
      </header>
      <main id="main">{page}</main>
      <footer><p>Devnet only. No real money, no advice.</p><p className="links"><Out href={explorer("address", PROGRAM_ID.toBase58())}>Program</Out><Out href="https://github.com/Prashant-thakur77/sealed-call">Code</Out><Link to="/proof">Proof</Link></p></footer>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
