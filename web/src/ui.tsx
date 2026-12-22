import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { COINS, DRAW, FADE, TAIL, payoutOf, prizeOf, tailedBy, type Market, type MarketHead } from "../../client/index.ts";
import { back, checkReceipt, explorer, getPlayMoney, isHouse, lamports, loadMarket, me, nameOf, now, recall, rescue, saveToSolana, sol, tryToRead, useChain, type State } from "./chain.ts";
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

function useMarket(address: string): [Market | undefined, State, boolean] {
  const s = useChain(), m = s.full.get(address), [missing, setMissing] = useState(false);
  // Right after sealing, the rollup may need a moment to pick the account up, so ask a few times before giving up.
  useEffect(() => {
    if (m) return;
    let on = true, tries = 0; setMissing(false);
    const ask = async () => { const found = await loadMarket(address).catch(() => null); if (!on || found) return; if (found === false && ++tries >= 4) return setMissing(true); setTimeout(() => on && ask(), 1500); };
    ask(); return () => { on = false; };
  }, [address, !m]);
  return [m, s, missing];
}

export const paidTo = (m: Market, who: string) => {
  const mine = m.positions.filter((p) => p.owner.toBase58() === who);
  const put = mine.reduce((n, p) => n + p.amount, 0n), won = mine.reduce((n, p) => n + payoutOf(m, p), 0n) + (m.caller.toBase58() === who ? m.callerCut : 0n) + (m.second.state >= DRAW.drawn && m.second.winner.toBase58() === who ? m.second.prize : 0n);
  return { mine, put, won, net: won - put };
};

/** What this caller did before: the count, and a dot for each of the last five calls. */
function Form({ m }: { m: MarketHead }) {
  const s = useChain(), done = [...s.heads.values()].filter((x) => x.caller.equals(m.caller) && x.status === 3 && x.receiptsOk && (x.outcome === 1 || x.outcome === 2) && !x.address.equals(m.address)).sort((a, b) => b.settledTs - a.settledTs);
  if (!done.length) return <p className="form">{s.loaded ? "First call. No record yet." : "\u00a0"}</p>;
  return <p className="form"><b>{done.filter((x) => x.outcome === 1).length} of {done.length}</b> calls hit so far. Last {Math.min(5, done.length)}: <span className="dots" role="img" aria-label={done.slice(0, 5).map((x) => (x.outcome === 1 ? "hit" : "miss")).join(", ")}>{done.slice(0, 5).map((x) => <i key={x.address.toBase58()} className={x.outcome === 1 ? "yes" : ""} />)}</span></p>;
}

/** A game for the watching minute: all three coins since the bell, drawn the same way, and a free guess. */
function Which({ m, address }: { m: Market; address: string }) {
  const s = useChain(), [guess, setGuess] = useGuess(address);
  const pts = s.history.filter((h) => h.t >= m.lockTs - 1).slice(-400);
  return (
    <div className="which">
      {COINS.map((c, i) => {
        const line = pts.map((h) => h.p[i]), from = m.bellPrices[i] / 1e8 || line[0], move = from ? (line.at(-1)! / from - 1) * 100 : 0, wide = Math.max(0.03, ...line.map((v) => Math.abs(v / from - 1) * 100)) * 1.1;
        return (
          <div className="which-row" key={c.id}>
            <b>{c.symbol}</b>
            <svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="200" y1="20" y2="20" /><polyline points={line.map((v, j) => `${((j / Math.max(20, line.length - 1)) * 200).toFixed(1)},${(20 - ((v / from - 1) * 100 / wide) * 18).toFixed(1)}`).join(" ")} /></svg>
            <span className="which-move">{move >= 0 ? "+" : ""}{move.toFixed(3)}%</span>
            {[0, 1].map((side) => { const on = guess === `${i}${side}`; return <button key={side} className={on ? "chip on" : "chip"} aria-pressed={on} aria-label={`Guess ${c.symbol} ${side ? "down" : "up"}`} onClick={() => setGuess(`${i}${side}`)}>{side ? "Down" : "Up"}</button>; })}
          </div>
        );
      })}
      <p className="hint">Guessing is free. All three coins since the bell, from the prices the clock wrote down for everyone.</p>
    </div>
  );
}
function useGuess(address: string): [string, (g: string) => void] {
  const key = `sealed-call:guess:${address}`, read = () => { try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; } };
  const [g, set] = useState(read); useEffect(() => set(read()), [address]);
  return [g, (x) => { set(x); try { sessionStorage.setItem(key, x); } catch { /* not essential */ } }];
}

export function Share({ address, text, label }: { address: string; text: string; label: string }) {
  const [said, setSaid] = useState(""), url = `${location.origin}/call/${address}`;
  const run = async () => {
    try { if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text, url }); else { await navigator.clipboard.writeText(`${text} ${url}`); setSaid("Link copied"); setTimeout(() => setSaid(""), 2500); } } catch { /* closed the share sheet */ }
  };
  return <><button className="chip" onClick={run}>{said || label}</button><Out href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`}>Post on X</Out></>;
}

/** The table: one envelope, two buttons, and what happened. */
export function Table({ address, headline, onNext }: { address: string; headline?: ReactNode; onNext?: () => void }) {
  const [m, s, missing] = useMarket(address);
  const t = useNow();
  const [stake, setStake] = useState(0.05), [busy, setBusy] = useState(""), [note, setNote] = useState(""), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null), played = !!m && m.status === 3 && m.positions.some((p) => p.owner.equals(me.publicKey));
  // Bring the result into view if the page has been scrolled past it.
  useEffect(() => { if (played && box.current && box.current.getBoundingClientRect().top < 0) box.current.parentElement!.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [played, address]);
  const mine = m?.positions.filter((p) => p.owner.equals(me.publicKey)) ?? [];
  useEffect(() => { setNote(""); setError(""); }, [address]);
  const play = useCallback(async (side: number, amount: bigint) => {
    if (!m) return;
    setError(""); setNote("");
    try {
      if (!s.vaultOnRollup) await getPlayMoney(setBusy);
      setBusy(side === TAIL ? "Tailing" : "Fading");
      const { ms } = await back(m.address, side, amount);
      setNote(`You're in. ${side === TAIL ? "Tailed" : "Faded"} ${sol(amount)} SOL in ${ms} ms, no fee.`);
    } catch (e) { setError(errorText(e)); } finally { setBusy(""); }
  }, [m, s.vaultOnRollup]);

  if (!m && missing) return <div className="table"><div className="env-wrap placeholder" /><div className="table-side"><h1 className="small">There's no call at this address.</h1><p>The link may be cut short, or the call was made on an older version.</p><Link to="/" className="cta">See the open call</Link></div></div>;
  if (!m) return <div className="table"><div className="table-side">{headline}<p>{s.online ? "Finding this call on the rollup…" : "Can't reach the rollup. Retrying."}</p></div><div className="env-wrap placeholder" /></div>;
  const { left, share } = phase(m, t);
  const tails = m.tailPool - m.bond, room = m.bond / 2n - tails, add = lamports(stake), tailAdd = room < add ? (room / 1_000_000n) * 1_000_000n : add, full = tailAdd < lamports(0.005);
  const open = m.status === 0 && m.sealed && left > 0, ownCall = m.caller.equals(me.publicKey), my = recall(address);
  const fadeCut = (m.fadePool * 9n) / 10n;
  const tailHit = tailAdd + (fadeCut * tailAdd) / (m.tailPool + tailAdd);
  const fadeWin = add + ((tails + m.bond / 2n) * add) / (m.fadePool + add);
  const total = Number(m.tailPool + m.fadePool) || 1;
  const { won, put, net } = paidTo(m, me.publicKey.toBase58()), over = m.status === 3 && put > 0n;
  const guessing = (m.status === 1 || m.status === 2) && !isStalled(m, t) && !ownCall;
  const gain = (back: bigint, put: bigint) => `+${Math.round((Number(back - put) / Number(put)) * 100)}%`;
  const saved = m.outcome === 2 && m.second.state >= DRAW.drawn && m.second.winner.equals(me.publicKey);
  const verdict = net > 0n ? `You won ${sol(net)} SOL.` : net === 0n ? (saved ? "Saved by the draw." : "You broke even.") : `You lost ${sol(-net)} SOL.`, said = net === 0n && saved ? "the draw saved me" : verdict.replace("You", "I").replace(/\.$/, "");
  const paid = mine.every((p) => p.claimed) && !(saved && m.second.state === DRAW.drawn);
  const status = <p className="live" role="status">{busy ? <span className="busy">{busy}…</span> : note}</p>, joining = open && !ownCall;
  return (
    <div className={over ? "table over" : "table"} ref={box}>
      <div className="env-wrap"><Envelope m={m} left={left} share={share} from={nameOf(m.caller)} /></div>
      <div className="table-side">
        {over ? <><h1 className={net > 0n || (saved && net === 0n) ? "verdict-won" : ""}>{verdict}</h1><p className="who">{ownCall ? `Your call ${m.outcome === 1 ? "hit" : m.outcome === 2 ? "missed" : "was refunded"}.` : `You ${mine[0].side === TAIL ? "tailed" : "faded"}, and the call ${m.outcome === 1 ? "hit" : m.outcome === 2 ? "missed" : "was refunded"}.`} {won === 0n ? "" : paid ? `${sol(won)} is back in your balance.` : `Paying ${sol(won)} into your balance…`}</p></> : guessing ? <><h1 className="small">Which one is in the envelope?</h1><Which m={m} address={address} /></> : headline}
        {over && <div className="chips after">{onNext ? <button className="cta" onClick={onNext}>Next call</button> : <Link to="/" className="cta">Next call</Link>}<Share address={address} label="Share this envelope" text={`${ownCall ? "I sealed" : mine[0].side === TAIL ? "I tailed" : "I faded"} a call nobody could read. It was ${callText(m)}, and ${said}${net === 0n ? "" : " of devnet play money"}.`} /></div>}
        <p className="who">Called by <Link to={`/caller/${m.caller.toBase58()}`}>{ownCall ? "you" : nameOf(m.caller)}</Link>{isHouse(m.caller) && !/bot$/.test(nameOf(m.caller)) ? " (bot)" : ""}, with {sol(m.bond)} SOL of {ownCall ? "your" : "their"} own on it.</p>
        {!ownCall && <Form m={m} />}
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
              <button className="tail" disabled={!!busy || full} onClick={() => play(TAIL, tailAdd)}>
                <strong>Tail it</strong><span>{full ? "The Tail side is full" : `${tailAdd < add ? `Last ${sol(tailAdd)} of room: ` : ""}${m.fadePool > 0n ? `${sol(tailHit)} back if it hits, ${gain(tailHit, tailAdd)}` : "Pays more as people fade"}`}</span>
              </button>
              <button className="fade" disabled={!!busy} onClick={() => play(FADE, add)}>
                <strong>Fade it</strong><span>{sol(fadeWin)} back if it misses, {gain(fadeWin, add)}</span>
              </button>
            </div>
            {status}
            <p className="hint">These amounts move until the bell, as people join.</p>
            {prizeOf(m.bond, tails + tailAdd) > 0n && <p className="hint">If it misses, a draw gives one person who tailed their stake back.</p>}
            {!s.vaultOnRollup && !busy && <p className="hint">First tap makes a throwaway wallet with free devnet SOL. No extension, about 10 seconds.</p>}
          </>
        )}
        {m.status === 0 && !m.sealed && <p className="state">The caller is sealing this one. Betting opens in a moment.</p>}
        {m.sealed && m.status < 3 && ownCall && <p className="state">This is your call{my ? `: ${COINS[my.coin].symbol} ${my.side ? "down" : "up"} ${pct(my.targetBps)}. Only this browser remembers it` : ""}. Now nobody can change it, including you.</p>}
        {(m.status === 1 || m.status === 2) && ownCall && my && m.bellPrices[my.coin] > 0 && <PriceLine m={m} coin={my.coin} side={my.side} bps={my.targetBps} live />}
        {open && ownCall && <div className="chips"><Share address={address} label="Copy the link" text="I sealed a crypto call. Nobody can read it until it settles, and I can't change it. Tail me or fade me:" /></div>}
        {m.status === 0 && left <= 0 && !isStalled(m, t) && <p className="state">The bell is ringing…</p>}
        {(m.status === 1 || m.status === 2) && <p className="state">Everyone got the same price at the bell. The clock checks the target every second. If it's touched, the envelope opens early.</p>}

        {isStalled(m, t) && <p className="state">This call's clock stopped. <button className="text" onClick={() => rescue(m.address).catch((e) => setError(errorText(e)))}>Refund everyone</button></p>}
        {mine.length > 0 && m.status < 3 && !ownCall && <p className="mine">Your stake: {mine.map((p) => `${p.side === TAIL ? "Tail" : "Fade"} ${sol(p.amount)}`).join(", ")} SOL</p>}
        {m.status === 3 && <Result m={m} address={address} />}
        {!joining && status}
        {error && <p className="error" role="alert">{error}</p>}
        <Snoop m={m} />
      </div>
    </div>
  );
}

function Result({ m, address }: { m: Market; address: string }) {
  const [guess] = useGuess(address), right = guess === `${m.revealedCoin}${m.revealedSide}`;
  const [r, set] = useState<Awaited<ReturnType<typeof checkReceipt>> | null>(null), [saved, setSaved] = useState("");
  useEffect(() => { set(null); if (m.receiptsOk) checkReceipt(m).then(set).catch(() => {}); }, [m.address.toBase58()]);
  return (
    <div className="result">
      {m.outcome === 3 ? <p className="state">No fair result, so everyone got their stake back.</p>
        : <p className="state">It was {callText(m)}. {m.refund ? "Nobody took the other side, so all stakes went back." : m.outcome === 1 ? "The price touched the target. Tail takes the Fade pool." : "The price never touched the target. Fade splits the Tail stakes and half the caller's bond."}</p>}
      {m.second.state > DRAW.none && <Second m={m} />}
      {guess && m.receiptsOk && <p className={right ? "mine up" : "mine"}>{right ? "You guessed it." : `Your guess was wrong: you said ${COINS[+guess[0]].symbol} ${guess[1] === "1" ? "down" : "up"}.`}</p>}
      {m.receiptsOk && (r ? <p className="receipt">{r.ok ? "Receipt checks out: the opened call matches the fingerprint Solana has held since before the first bet." : "Receipt does not match."}</p> : <p className="live"><span className="busy">Checking the receipt against Solana…</span></p>)}
      {m.receiptsOk && <PriceLine m={m} coin={m.revealedCoin} side={m.revealedSide} bps={m.revealedTargetBps} />}
      <p className="links">
        <Link to={`/call/${m.address.toBase58()}`}>Full record</Link>
        {saved.startsWith("ok:") ? <Out href={explorer("tx", saved.slice(3), "rollup")}>Saved. See it</Out> : <button className="text" disabled={saved === "…"} onClick={() => { setSaved("…"); saveToSolana(m).then((x) => setSaved(`ok:${x}`)).catch(() => setSaved("Try saving again")); }}>{saved === "…" ? "Saving…" : saved || "Save the record to Solana"}</button>}
      </p>
    </div>
  );
}

/** After a miss, MagicBlock's VRF draws one of the people who trusted the caller. */
function Second({ m }: { m: Market }) {
  const { state, winner, prize } = m.second, you = state >= DRAW.drawn && winner.equals(me.publicKey), all = prize >= tailedBy(m.positions, winner);
  if (state < DRAW.drawn) return <p className="second"><span className="busy">Drawing one person who tailed. They get their stake back.</span></p>;
  return <p className={you ? "second you" : "second"}>{you ? `The draw picked you. ${all ? "Your" : "Part of your stake,"} ${sol(prize)} SOL${all ? " stake" : ","} comes back, out of the caller's bond.` : <>The draw picked {nameOf(winner)}, who gets {sol(prize)} SOL back out of the caller's bond.</>}</p>;
}

/** The price of the called coin since the bell. Everyone gets it once the envelope is open. The caller, who knows the call, gets it live. */
function PriceLine({ m, coin, side, bps, live }: { m: Market; coin: number; side: number; bps: number; live?: boolean }) {
  const s = useChain(), until = live ? m.bellTs + m.horizonSecs : m.endTs, entry = live ? m.bellPrices[coin] / 1e8 : Number(m.entryPrice) / 1e8, up = side ? -1 : 1;
  const pts = s.history.filter((h) => h.t >= m.lockTs - 1 && h.t <= until + 3).map((h) => ({ t: h.t, p: h.p[coin] }));
  if (pts.length < (live ? 2 : 8)) return null;
  const target = entry * (1 + (up * bps) / 10_000), moved = (pts.at(-1)!.p / entry - 1) * 100 * up;
  const vals = [...pts.map((p) => p.p), entry, target], lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.12 || 1;
  const x = (t: number) => ((t - m.lockTs) / Math.max(1, until - m.lockTs)) * 400, y = (p: number) => 110 - ((p - lo + pad) / (hi - lo + 2 * pad)) * 100;
  return (
    <figure className="line">
      <svg viewBox="0 -4 400 122" preserveAspectRatio="none" role="img" aria-label={`${COINS[coin].symbol} since the bell`}>
        <line x1="0" x2="400" y1={y(target)} y2={y(target)} className="target" /><line x1="0" x2="400" y1={y(entry)} y2={y(entry)} className="entry" />
        <polyline points={pts.map((p) => `${Math.max(0, Math.min(400, x(p.t))).toFixed(1)},${y(p.p).toFixed(1)}`).join(" ")} />
      </svg>
      <figcaption>{live ? <><b>{moved >= 0 ? `${moved.toFixed(3)}% your way` : `${(-moved).toFixed(3)}% against you`}.</b> It has to touch {price(target)}, the dashed line. Only you can see this.</> : `${COINS[coin].symbol} from the bell to the end. Dashed: target ${price(target)}. Thin: entry ${price(entry)}.`}</figcaption>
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
