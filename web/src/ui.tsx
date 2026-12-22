import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { COINS, FADE, TAIL, payoutOf, type Market, type MarketHead } from "../../client/index.ts";
import { back, checkReceipt, claim, explorer, getPlayMoney, isHouse, lamports, loadMarket, me, nameOf, now, recall, refreshMoney, rescue, saveToSolana, sol, tryToRead, useChain, type State } from "./chain.ts";
import { Envelope, callText, clock, pct, price } from "./Envelope.tsx";

export const go = (to: string) => { history.pushState(null, "", to); dispatchEvent(new PopStateEvent("popstate")); scrollTo(0, 0); };
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a href={to} className={className} onClick={(e: MouseEvent) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(to); }}>{children}</a>;
}
export const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;
export function useNow(every = 250) { const [t, set] = useState(now()); useEffect(() => { const i = setInterval(() => set(now()), every); return () => clearInterval(i); }, [every]); return t; }
export const errorText = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  const code = m.match(/custom program error: 0x([0-9a-f]+)/i)?.[1];
  const known: Record<number, string> = { 6007: "Betting has closed on this call.", 6008: "The bell has already rung.", 6014: "That's more than your balance. Pick a smaller stake.", 6016: "This call is full.", 6021: "No Tail room left. Followers can tail up to half the caller's bond.", 6005: "The target is too small for this coin right now. Raise it a little." };
  if (code && known[parseInt(code, 16)]) return known[parseInt(code, 16)];
  if (/failed to fetch|networkerror/i.test(m)) return "Can't reach the devnet. Check your connection and try again.";
  return m.length > 180 ? `${m.slice(0, 180)}…` : m;
};

/** Seconds left in the current phase, and how much of it that is (1 to 0). */
export function phase(m: MarketHead, t: number) {
  if (m.status === 0) return { left: m.bellTs - t, share: (m.bellTs - t) / Math.max(1, m.bellTs - m.createdTs) };
  const end = m.bellTs + m.horizonSecs;
  return { left: end - t, share: (end - t) / m.horizonSecs };
}
export const isStalled = (m: MarketHead, t: number) => m.status < 3 && t > m.bellTs + m.horizonSecs + 181;

function useMarket(address: string | null): [Market | undefined, State] {
  const s = useChain();
  const m = address ? s.full.get(address) : undefined;
  useEffect(() => { if (address && !m) loadMarket(address).catch(() => {}); }, [address, !m]);
  return [m, s];
}

/** The table: one envelope, two buttons, and what happened. */
export function Table({ address, headline }: { address: string; headline?: ReactNode }) {
  const [m, s] = useMarket(address);
  const t = useNow();
  const [stake, setStake] = useState(0.05), [busy, setBusy] = useState(""), [note, setNote] = useState(""), [error, setError] = useState("");
  const claimed = useRef<string>("");
  const mine = m?.positions.filter((p) => p.owner.equals(me.publicKey)) ?? [];
  useEffect(() => { setNote(""); setError(""); }, [address]);
  useEffect(() => {
    if (!m || m.status !== 3 || !mine.some((p) => !p.claimed) || claimed.current === address) return;
    claimed.current = address;
    claim(m.address).then(refreshMoney).catch((e) => { claimed.current = ""; setError(errorText(e)); });
  }, [m?.status, mine.length]);
  const play = useCallback(async (side: number) => {
    if (!m) return;
    setError(""); setNote("");
    try {
      if (!s.vaultOnRollup) await getPlayMoney(setBusy);
      setBusy(side === TAIL ? "Tailing" : "Fading");
      const { ms } = await back(m.address, side, lamports(stake));
      setNote(`You're in. ${side === TAIL ? "Tailed" : "Faded"} ${stake} SOL in ${ms} ms, no fee.`);
    } catch (e) { setError(errorText(e)); } finally { setBusy(""); }
  }, [m, s.vaultOnRollup, stake]);

  if (!m) return <div className="table"><div className="table-side">{headline}<p>{s.online ? "Finding this call on the rollup…" : "Can't reach the rollup. Retrying."}</p></div><div className="env-wrap placeholder" /></div>;
  const { left, share } = phase(m, t);
  const tails = m.tailPool - m.bond, room = m.bond / 2n - tails, add = lamports(stake);
  const open = m.status === 0 && m.sealed && left > 0, ownCall = m.caller.equals(me.publicKey), my = recall(address);
  const fadeCut = (m.fadePool * 9n) / 10n;
  const tailHit = add + (fadeCut * add) / (m.tailPool + add);
  const fadeWin = add + ((tails + m.bond / 2n) * add) / (m.fadePool + add);
  const total = Number(m.tailPool + m.fadePool) || 1;
  const won = mine.reduce((n, p) => n + payoutOf(m, p), 0n) + (ownCall ? m.callerCut : 0n), put = mine.reduce((n, p) => n + p.amount, 0n);
  return (
    <div className="table">
      <div className="env-wrap"><Envelope m={m} left={left} share={share} from={nameOf(m.caller)} /></div>
      <div className="table-side">
        {headline}
        <p className="who">Called by <Link to={`/caller/${m.caller.toBase58()}`}>{ownCall ? "you" : nameOf(m.caller)}</Link>{isHouse(m.caller) && !/bot$/.test(nameOf(m.caller)) ? " (bot)" : ""}, with {sol(m.bond)} SOL of {ownCall ? "your" : "their"} own on it.</p>
        <div className="pools" aria-label="Money on each side">
          <div className="pool-bar"><i style={{ width: `${(Number(m.tailPool) / total) * 100}%` }} /></div>
          <div className="pool-key"><span><b>{sol(m.tailPool)}</b> says it hits</span><span><b>{sol(m.fadePool)}</b> says it misses</span></div>
        </div>
        {open && !ownCall && (
          <>
            <div className="chips" role="group" aria-label="Stake in SOL">
              {[0.01, 0.05, 0.1].map((v) => <button key={v} className={v === stake ? "chip on" : "chip"} aria-pressed={v === stake} onClick={() => setStake(v)}>{v} SOL</button>)}
            </div>
            <div className="sides">
              <button className="tail" disabled={!!busy || room < add} onClick={() => play(TAIL)}>
                <strong>Tail it</strong><span>{room < add ? `Only ${sol(room > 0n ? room : 0n)} of Tail room left` : `${sol(tailHit)} back if the call hits`}</span>
              </button>
              <button className="fade" disabled={!!busy} onClick={() => play(FADE)}>
                <strong>Fade it</strong><span>{sol(fadeWin)} back if it misses</span>
              </button>
            </div>
            {!s.vaultOnRollup && !busy && <p className="hint">First tap makes a throwaway wallet with free devnet SOL. No extension, about 10 seconds.</p>}
          </>
        )}
        {m.status === 0 && !m.sealed && <p className="state">The caller is sealing this one. Betting opens in a moment.</p>}
        {open && ownCall && <p className="state">This is your call{my ? `: ${COINS[my.coin].symbol} ${my.side ? "down" : "up"} ${pct(my.targetBps)}. Only this browser remembers it` : ""}. Now nobody can change it, including you.</p>}
        {m.status === 0 && left <= 0 && !isStalled(m, t) && <p className="state">The bell is ringing…</p>}
        {(m.status === 1 || m.status === 2) && <p className="state">Everyone got the same price at the bell. The clock checks the target every second: {Math.max(0, m.ticks)} checks so far. If it's touched, the envelope opens early.</p>}
        {isStalled(m, t) && <p className="state">This call's clock stopped. <button className="text" onClick={() => rescue(m.address).catch((e) => setError(errorText(e)))}>Refund everyone</button></p>}
        {mine.length > 0 && m.status < 3 && !ownCall && <p className="mine">Your stake: {mine.map((p) => `${p.side === TAIL ? "Tail" : "Fade"} ${sol(p.amount)}`).join(", ")} SOL</p>}
        {m.status === 3 && <Result m={m} put={put} won={won} paid={mine.every((p) => p.claimed)} />}
        <p className="live" role="status">{busy ? <span className="busy">{busy}…</span> : note}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <Snoop m={m} />
      </div>
    </div>
  );
}

function Result({ m, put, won, paid }: { m: Market; put: bigint; won: bigint; paid: boolean }) {
  const [r, set] = useState<Awaited<ReturnType<typeof checkReceipt>> | null>(null), [saved, setSaved] = useState("");
  useEffect(() => { set(null); if (m.receiptsOk) checkReceipt(m).then(set).catch(() => {}); }, [m.address.toBase58()]);
  const net = won - put;
  return (
    <div className="result">
      {m.outcome === 3 ? <p className="state">No fair result, so everyone got their stake back.</p>
        : <p className="state">It was {callText(m)}. {m.refund ? "Nobody took the other side, so all stakes went back." : m.outcome === 1 ? "The price touched the target. Tail takes the Fade pool." : "The price never touched the target. Fade splits the Tail stakes and half the caller's bond. The other half goes to the house pot."}</p>}
      {put > 0n && <p className={net >= 0n ? "mine up" : "mine"}>{net > 0n ? `You won ${sol(net)} SOL.` : net === 0n ? "You broke even." : `You lost ${sol(-net)} SOL.`} {won === 0n ? "" : paid ? `${sol(won)} is back in your balance.` : `Paying ${sol(won)} into your balance…`}</p>}
      {m.receiptsOk && (r ? <p className="receipt">{r.ok ? "Receipt checks out: the opened call matches the fingerprint Solana has held since before the first bet." : "Receipt does not match."}</p> : <p className="receipt">Checking the receipt against Solana…</p>)}
      {m.receiptsOk && <PriceLine m={m} />}
      <p className="links">
        <Link to={`/call/${m.address.toBase58()}`}>Full record</Link>
        {saved.startsWith("ok:") ? <Out href={explorer("tx", saved.slice(3), "rollup")}>Saved. See it</Out> : <button className="text" disabled={saved === "…"} onClick={() => { setSaved("…"); saveToSolana(m).then((x) => setSaved(`ok:${x}`)).catch(() => setSaved("Try saving again")); }}>{saved === "…" ? "Saving…" : saved || "Save the record to Solana"}</button>}
      </p>
    </div>
  );
}

/** The price of the called coin, drawn only once the envelope is open. */
function PriceLine({ m }: { m: Market }) {
  const s = useChain();
  const pts = s.history.filter((h) => h.t >= m.lockTs - 1 && h.t <= m.endTs + 3).map((h) => ({ t: h.t, p: h.p[m.revealedCoin] }));
  if (pts.length < 8) return null;
  const entry = Number(m.entryPrice) / 1e8, target = entry * (1 + ((m.revealedSide ? -1 : 1) * m.revealedTargetBps) / 10_000);
  const vals = [...pts.map((p) => p.p), entry, target], lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.12 || 1;
  const x = (t: number) => ((t - m.lockTs) / Math.max(1, m.endTs - m.lockTs)) * 400, y = (p: number) => 110 - ((p - lo + pad) / (hi - lo + 2 * pad)) * 100;
  return (
    <figure className="line">
      <svg viewBox="0 -4 400 122" preserveAspectRatio="none" role="img" aria-label={`${COINS[m.revealedCoin].symbol} from the bell to the end`}>
        <line x1="0" x2="400" y1={y(target)} y2={y(target)} className="target" /><line x1="0" x2="400" y1={y(entry)} y2={y(entry)} className="entry" />
        <polyline points={pts.map((p) => `${Math.max(0, Math.min(400, x(p.t))).toFixed(1)},${y(p.p).toFixed(1)}`).join(" ")} />
      </svg>
      <figcaption>{COINS[m.revealedCoin].symbol} from the bell to the end. Dashed: target {price(target)}. Thin: entry {price(entry)}.</figcaption>
    </figure>
  );
}

/** Judge it yourself: ask for the sealed account and see what comes back. */
export function Snoop({ m }: { m: MarketHead }) {
  const [r, set] = useState<Awaited<ReturnType<typeof tryToRead>> | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => { set(null); setErr(""); }, [m.address.toBase58(), m.status === 3]);
  const run = () => { setBusy(true); setErr(""); tryToRead(m.call).then(set).catch((e) => setErr(errorText(e))).finally(() => setBusy(false)); };
  return (
    <div className="snoop">
      <button className="text" disabled={busy} onClick={run}>{busy ? "Asking the network…" : m.status === 3 ? "Read the opened call from the network" : "Try to read the sealed call"}</button>
      {err && <p className="error">{err}</p>}
      {r && (
        <div className="terminal" tabIndex={0} role="region" aria-label="Raw answers from the network">
          <p><b>You asked</b> {r.request}</p>
          <p><b>The rollup, not signed in</b> {r.rollup}</p>
          <p><b>The rollup, signed in as you</b> {r.mine}</p>
          <p><b>Solana holds</b> {r.commitment ? `only this fingerprint: ${r.commitment}` : "nothing yet"}</p>
          <p className="verdict">{r.hidden ? "Nothing. The rollup won't admit the account exists." : "Open to everyone, now that the call has settled."}</p>
        </div>
      )}
    </div>
  );
}

export function Row({ m, t }: { m: MarketHead; t: number }) {
  const { left } = phase(m, t);
  return (
    <Link to={`/call/${m.address.toBase58()}`} className="row">
      <span className={`dot s${m.status} o${m.outcome}`} aria-hidden="true" />
      <span className="row-call">{m.status === 3 ? (m.receiptsOk ? callText(m) : "Refunded") : "Sealed"}</span>
      <span className="row-who">{nameOf(m.caller)}</span>
      <span className="row-pool">{sol(m.tailPool + m.fadePool, 2)} SOL</span>
      <span className="row-state">{m.status === 3 ? (m.outcome === 1 ? "Hit" : m.outcome === 2 ? "Missed" : "Refunded") : isStalled(m, t) ? "Stalled" : m.status === 0 ? (left > 0 ? `Bell in ${clock(left)}` : "Bell") : `${clock(left)} left`}</span>
    </Link>
  );
}
