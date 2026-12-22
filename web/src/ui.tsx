import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { COINS, DRAW, FADE, TAIL, payoutOf, prizeOf, tailedBy, type Market, type MarketHead } from "../../client/index.ts";
import { back, checkReceipt, explorer, getPlayMoney, isHouse, lamports, loadMarket, me, nameOf, now, recall, rescue, saveToSolana, sol, tryToRead, useChain, type State } from "./chain.ts";
import { Envelope, callText, clock, pct, price } from "./Envelope.tsx";
import { MARGIN, award, closest, furthest, lineOf, lockGuess, rankOf, talk, useBook, worth } from "./game.ts";
import { play as sound } from "./sound.ts";
import { Scraps, Stamp, faceOf } from "./Stamps.tsx";
import { flushSync } from "react-dom";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Moves to another page. Where the browser can, the new page folds down over the old one like an envelope flap. */
export const go = (to: string) => {
  const move = () => { history.pushState(null, "", to); dispatchEvent(new PopStateEvent("popstate")); scrollTo(0, 0); };
  if (to === location.pathname || !document.startViewTransition || calm()) return move();
  document.startViewTransition(() => flushSync(move));
};
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a href={to} className={className} onClick={(e: MouseEvent) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(to); }}>{children}</a>;
}
export const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;
export function useNow(every = 250) { const [t, set] = useState(now()); useEffect(() => { const i = setInterval(() => set(now()), every); return () => clearInterval(i); }, [every]); return t; }
export const errorText = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  const hex = m.match(/custom program error: 0x([0-9a-f]+)/i)?.[1], code = hex ? parseInt(hex, 16) : +(m.match(/"Custom":\s*(\d+)/)?.[1] ?? 0);
  const known: Record<number, string> = { 6007: "Betting has closed on this call.", 6008: "The bell has already rung.", 6014: "That's more than your balance. Pick a smaller stake.", 6016: "This call is full.", 6021: "No Tail room left. Followers can tail up to half the caller's bond.", 6005: "The target is too small for this coin right now. Raise it a little." };
  if (known[code]) return known[code];
  if (code || /InstructionError|Simulation failed/i.test(m)) return "The network turned that down. Nothing was taken. Try again.";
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
  return <p className="form"><b>{done.filter((x) => x.outcome === 1).length} of {done.length}</b> calls hit {m.status === 3 ? "before this one" : "so far"}. Last {Math.min(5, done.length)}: <span className="dots" role="img" aria-label={done.slice(0, 5).map((x) => (x.outcome === 1 ? "hit" : "miss")).join(", ")}>{done.slice(0, 5).map((x) => <i key={x.address.toBase58()} className={x.outcome === 1 ? "yes" : ""} />)}</span></p>;
}

/** Crack the envelope. It opens the second the target is touched, so a coin that crosses its line while the envelope stays shut wasn't the one. */
function Crack({ m, address, t }: { m: Market; address: string; t: number }) {
  const s = useChain(), book = useBook(), mine = book.guesses[address], line = lineOf(m, s.vol), far = furthest(m, s.history), house = isHouse(m.caller);
  const pts = s.history.filter((h) => h.t >= m.lockTs - 1).slice(-400), now = worth(m, t);
  const out = COINS.map((_, c) => [0, 1].map((d) => house && !!line && far[c][d] > line[c] * MARGIN)), gone = out.flat().filter(Boolean).length, had = useRef(gone);
  useEffect(() => { if (gone > had.current) sound("cross"); had.current = gone; }, [gone]);
  return (
    <div className="crack">
      <p className="crack-lead">It opens the second its target is touched. {house ? "If a coin goes well past its dashed line, stays there, and nothing happens, it wasn't that one." : "The dashed lines are the smallest targets allowed. A person can pick a bigger one, so nothing gets crossed out for you here."}</p>
      {COINS.map((c, i) => {
        const from = m.bellPrices[i] / 1e8 || pts[0]?.p[i], moves = pts.map((h) => (h.p[i] / from - 1) * 1e4), move = moves.at(-1) ?? 0, edge = line?.[i] ?? 0, wide = Math.max(3, edge * 1.35, ...moves.map((v) => Math.abs(v) * 1.08)), y = (v: number) => 24 - (v / wide) * 22;
        const near = [0, 1].map((d) => edge > 0 && !out[i][d] && (d ? -move : move) > edge * 0.75);
        return (
          <div className={near[0] || near[1] ? "suspect near" : "suspect"} key={c.id}>
            <b>{c.symbol}{edge > 0 && <small>±{pct(edge)}</small>}</b>
            <svg viewBox="0 0 200 48" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="200" y1="24" y2="24" />{edge > 0 && [0, 1].map((d) => <line key={d} className={out[i][d] ? "edge gone" : "edge"} x1="0" x2="200" y1={y(d ? -edge : edge)} y2={y(d ? -edge : edge)} />)}<polyline points={moves.map((v, j) => `${((j / Math.max(20, moves.length - 1)) * 200).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} /></svg>
            <span className="which-move">{move > -0.05 ? "+" : "-"}{Math.abs(move / 100).toFixed(3)}%</span>
            {[0, 1].map((d) => { const g = `${i}${d}`, on = mine?.g === g, x = out[i][d]; return <button key={d} className={`chip${on ? " on" : ""}${x ? " struck" : ""}`} disabled={x && !on} aria-pressed={on} aria-label={`${x ? "Ruled out: " : ""}${c.symbol} ${d ? "down" : "up"}`} onClick={() => lockGuess(m, g)}>{d ? "Down" : "Up"}</button>; })}
          </div>
        );
      })}
      <p className="crack-foot">{mine && out[+mine.g[0]][+mine.g[1]] ? <><b>Your pick is out.</b> Switch now for {now} points.</> : mine ? <><b>{COINS[+mine.g[0]].symbol} {mine.g[1] === "1" ? "down" : "up"} for {mine.points} points.</b> You can switch, for {now}.</> : <><b>Name it now for {now} points.</b> Fewer every second. It's free.</>}</p>
    </div>
  );
}

export function Share({ address, text, label }: { address: string; text: string; label: string }) {
  const [said, setSaid] = useState(""), url = `${location.origin}/call/${address}`;
  const run = async () => {
    try { if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text, url }); else { await navigator.clipboard.writeText(`${text} ${url}`); setSaid("Link copied"); setTimeout(() => setSaid(""), 2500); } } catch { /* closed the share sheet */ }
  };
  return <><button className="chip" onClick={run}>{said || label}</button><Out href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`}>Post on X</Out></>;
}

/** Follows one call while it's on screen: plays its sounds, counts down, and holds the verdict back until the envelope has opened. */
function useDrama(m: Market | undefined, left: number, good: boolean | null) {
  const last = useRef<{ k: string; status: number } | null>(null), [opening, setOpening] = useState(false), [scraps, setScraps] = useState(0);
  const k = m?.address.toBase58() ?? "", status = m?.status ?? -1, sec = Math.ceil(left), live = !!m && m.sealed && status >= 0 && status < 3 && sec > 0, tense = live && sec <= 10, result = useRef(good); result.current = good;
  useEffect(() => { if (tense) sound(status === 0 ? "tick" : "beat"); }, [tense, sec]);
  useEffect(() => {
    const was = last.current; last.current = { k, status };
    if (!was || was.k !== k) { setOpening(false); setScraps(0); return; }
    if (was.status === 0 && (status === 1 || status === 2)) sound("bell");
    if (was.status >= 0 && was.status < 3 && status === 3) {
      setOpening(true); sound("open");
      const id = setTimeout(() => { setOpening(false); if (result.current !== null) sound(result.current ? "win" : "lose"); if (result.current) setScraps((n) => n + 1); }, calm() ? 0 : 1500);
      return () => clearTimeout(id);
    }
  }, [k, status]);
  return { tense, opening, scraps };
}

const RATTLE = ["Something's in there.", "It rattles. That tells you nothing.", "Harder won't help.", "The caller can't open it either.", "Held it up to the light. Nope.", "It says do not bend."];
/** The envelope you can tilt and shake. Shaking tells you nothing, on purpose. */
function Handle({ children, sealed, tense }: { children: ReactNode; sealed: boolean; tense: boolean }) {
  const [n, set] = useState(0), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!n) return; const id = setTimeout(() => set(0), 2600); return () => clearTimeout(id); }, [n]);
  const tilt = (e: React.PointerEvent) => { if (e.pointerType !== "mouse" || !ref.current) return; const b = ref.current.getBoundingClientRect(); ref.current.style.setProperty("--ry", `${((e.clientX - b.left) / b.width - 0.5) * 14}deg`); ref.current.style.setProperty("--rx", `${(0.5 - (e.clientY - b.top) / b.height) * 10}deg`); };
  const rest = () => { ref.current?.style.setProperty("--ry", "0deg"); ref.current?.style.setProperty("--rx", "0deg"); };
  return (
    <div className={tense ? "env-wrap tense" : "env-wrap"} ref={ref} onPointerMove={tilt} onPointerLeave={rest}>
      {sealed ? <button className="env-tap" aria-label="Shake the envelope" onClick={() => { sound("cross"); set((x) => x + 1); }}><span key={n} className={n ? "shaken" : ""}>{children}</span></button> : children}
      <p className="rattle" role="status">{sealed && n > 0 && <span key={n}>{RATTLE[(n - 1) % RATTLE.length]}</span>}</p>
    </div>
  );
}

/** The table: one envelope, two buttons, and what happened. */
/** At the bell the bet buttons go away, so keyboard focus moves to the board that replaces them. */
const toBoard = (h: HTMLElement | null) => { if (h && document.activeElement === document.body) h.focus({ preventScroll: true }); };
export function Table({ address, headline, onNext, joinable }: { address: string; headline?: ReactNode; onNext?: () => void; joinable?: boolean }) {
  const [m, s, missing] = useMarket(address);
  const t = useNow();
  const [stake, setStake] = useState(0.05), [busy, setBusy] = useState(""), [note, setNote] = useState(""), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null), played = !!m && m.status === 3 && m.positions.some((p) => p.owner.equals(me.publicKey));
  // Bring the result into view if the page has been scrolled past it.
  useEffect(() => { if (played && box.current && box.current.getBoundingClientRect().top < 0) box.current.parentElement!.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [played, address]);
  const mine = m?.positions.filter((p) => p.owner.equals(me.publicKey)) ?? [];
  const book = useBook(), took = m ? paidTo(m, me.publicKey.toBase58()) : null, cracked = !!m && m.receiptsOk && book.guesses[address]?.g === `${m.revealedCoin}${m.revealedSide}`;
  const drama = useDrama(m, m ? phase(m, t).left : 0, !took || (took.put === 0n && !book.guesses[address]) ? null : took.net > 0n || cracked);
  // Note where the lines are while betting is open, so they match what the caller saw.
  useEffect(() => { if (m && m.status < 3) lineOf(m, s.vol); }, [address, !m, !s.vol]);
  useEffect(() => { setNote(""); setError(""); }, [address]);
  const sending = useRef(false); // a double tap must not send two bets
  const play = useCallback(async (side: number, amount: bigint, from: HTMLElement) => {
    if (!m || sending.current) return;
    sending.current = true; setError(""); setNote(""); setBusy("Getting ready");
    try {
      if (!s.vaultOnRollup) await getPlayMoney(setBusy);
      setBusy(side === TAIL ? "Tailing" : "Fading");
      const { ms } = await back(m.address, side, amount);
      sound("stake"); setNote(`You're in. ${side === TAIL ? "Tailed" : "Faded"} ${sol(amount)} SOL in ${ms} ms, no fee.`);
    } catch (e) { setError(errorText(e)); } finally { sending.current = false; setBusy(""); setTimeout(() => { if (document.activeElement === document.body && from.isConnected) from.focus({ preventScroll: true }); }, 50); }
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
  const { won, put, net } = took!, over = m.status === 3 && put > 0n && !drama.opening, named = m.status === 3 && m.receiptsOk && !over && !drama.opening && !!book.guesses[address];
  const guessing = (m.status === 1 || m.status === 2) && !isStalled(m, t) && !ownCall;
  const gain = (back: bigint, put: bigint) => `+${Math.round((Number(back - put) / Number(put)) * 100)}%`;
  const saved = m.outcome === 2 && m.second.state >= DRAW.drawn && m.second.winner.equals(me.publicKey);
  const verdict = net > 0n ? `You won ${sol(net)} SOL.` : net === 0n ? (saved ? "Saved by the draw." : "You broke even.") : `You lost ${sol(-net)} SOL.`, said = net === 0n && saved ? "the draw saved me" : verdict.replace("You", "I").replace(/\.$/, "");
  const paid = mine.every((p) => p.claimed) && !(saved && m.second.state === DRAW.drawn);
  const status = <p className="live" role="status">{busy ? <span className="busy">{busy}…</span> : note}</p>, joining = open && !ownCall;
  const name = nameOf(m.caller), says = drama.opening ? null : talk(name, m);
  return (
    <div className={over ? "table over" : "table"} ref={box}>
      <Handle sealed={m.sealed && m.status < 3} tense={drama.tense}><Envelope m={m} left={left} share={share} from={name} face={faceOf(name)} tense={drama.tense} />{drama.scraps > 0 && <Scraps key={drama.scraps} />}</Handle>
      <div className="table-side">
        {drama.opening ? <h1 className="opening">It's opening…</h1> : over ? <><h1 className={net > 0n || (saved && net === 0n) ? "verdict-won" : ""}>{verdict}</h1><p className="who">{ownCall ? `Your call ${m.outcome === 1 ? "hit" : m.outcome === 2 ? "missed" : "was refunded"}.` : `You ${mine[0].side === TAIL ? "tailed" : "faded"}, and the call ${m.outcome === 1 ? "hit" : m.outcome === 2 ? "missed" : "was refunded"}.`} {won === 0n ? "" : paid ? `${sol(won)} is back in your balance.` : `Paying ${sol(won)} into your balance…`}</p></> : guessing ? <><h1 className="small" tabIndex={-1} ref={toBoard}>Crack the envelope.</h1><Crack m={m} address={address} t={t} />{joinable && !mine.length && onNext && <p className="hint">Another call is open for bets. <button className="text" onClick={onNext}>Go to it</button></p>}</> : named ? <h1 className={cracked ? "verdict-won" : ""}>{cracked ? "You cracked it." : "Not this time."}</h1> : headline}
        {over && <div className="chips after">{onNext ? <button className="cta" onClick={onNext}>Next call</button> : <Link to="/" className="cta">Next call</Link>}<Share address={address} label="Share this envelope" text={`${ownCall ? "I sealed" : mine[0].side === TAIL ? "I tailed" : "I faded"} a call nobody could read. It was ${callText(m)}, and ${said}${net === 0n ? "" : " of devnet play money"}.`} /></div>}
        {named && <div className="chips after">{onNext ? <button className="cta" onClick={onNext}>Next call</button> : <Link to="/" className="cta">Next call</Link>}</div>}
        <div className="caller-card"><Stamp art={faceOf(name)} value="CALLER" /><div>{says && <p className="says" key={says}>{says}</p>}
        <p className="who">Called by <Link to={`/caller/${m.caller.toBase58()}`}>{ownCall ? "you" : nameOf(m.caller)}</Link>{isHouse(m.caller) && !/bot$/.test(nameOf(m.caller)) ? " (bot)" : ""}, with {sol(m.bond)} SOL of {ownCall ? "your" : "their"} own on it.</p>
        {!ownCall && <Form m={m} />}</div></div>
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
              <button className="tail" disabled={!!busy || full} onClick={(e) => play(TAIL, tailAdd, e.currentTarget)}>
                <strong>Tail it</strong><span>{full ? "The Tail side is full" : `${tailAdd < add ? `Last ${sol(tailAdd)} of room: ` : ""}${m.fadePool > 0n ? `${sol(tailHit)} back if it hits, ${gain(tailHit, tailAdd)}` : "Pays more as people fade"}`}</span>
              </button>
              <button className="fade" disabled={!!busy} onClick={(e) => play(FADE, add, e.currentTarget)}>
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
        {(m.status === 1 || m.status === 2) && ownCall && <p className="state">The clock checks your target every second. If it's touched, the envelope opens early.</p>}

        {isStalled(m, t) && <p className="state">This call's clock stopped. <button className="text" onClick={() => rescue(m.address).catch((e) => setError(errorText(e)))}>Refund everyone</button></p>}
        {mine.length > 0 && m.status < 3 && !ownCall && <p className="mine">Your stake: {mine.map((p) => `${p.side === TAIL ? "Tail" : "Fade"} ${sol(p.amount)}`).join(", ")} SOL</p>}
        {m.status === 3 && !drama.opening && <Result m={m} address={address} />}
        {!joining && status}
        {error && <p className="error" role="alert">{error}</p>}
        <Snoop m={m} />
      </div>
    </div>
  );
}

function Result({ m, address }: { m: Market; address: string }) {
  const book = useBook(), s = useChain(), guess = book.guesses[address], right = guess?.g === `${m.revealedCoin}${m.revealedSide}`, rank = rankOf(book.points);
  const [near] = useState(() => (m.receiptsOk ? closest(m, s.history) : null)), spare = m.bellTs + m.horizonSecs - m.endTs;
  const drama = m.outcome === 1 && spare > 0 ? ` ${spare <= 5 ? `Only ${spare}` : spare} ${spare === 1 ? "second" : "seconds"} to spare.` : m.outcome === 2 && near !== null && near < 1 ? (near >= 0.75 ? ` So close: the price got ${Math.floor(near * 100)}% of the way.` : near < 0.1 ? " It never got going." : ` The price got ${Math.floor(near * 100)}% of the way.`) : "";
  const [r, set] = useState<Awaited<ReturnType<typeof checkReceipt>> | null>(null), [saved, setSaved] = useState("");
  useEffect(() => { set(null); if (m.receiptsOk) checkReceipt(m).then(set).catch(() => {}); }, [m.address.toBase58()]);
  return (
    <div className="result">
      {m.outcome === 3 ? <p className="state">No fair result, so everyone got their stake back.</p>
        : <p className="state">It was {callText(m)}. {m.refund ? "Nobody took the other side, so all stakes went back." : m.outcome === 1 ? "The price touched the target. Everyone who tailed splits what the faders staked." : "The price never touched the target. Everyone who faded splits the Tail stakes and half the caller's bond."}{drama}</p>}
      {m.second.state > DRAW.none && <Second m={m} />}
      {guess && m.receiptsOk && <p className={right ? "mine up" : "mine"}>{right ? `You cracked it. +${guess.points} points${book.streak > 1 ? `, ${book.streak} in a row` : ""}. ` : `Not cracked. You said ${COINS[+guess.g[0]].symbol} ${guess.g[1] === "1" ? "down" : "up"}. `}<Link to="/stamps">{rank.name}, {book.points} points</Link></p>}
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
  const run = () => { setBusy(true); setErr(""); tryToRead(m.call).then((x) => { set(x); if (x.hidden) award("nosy"); }).catch((e) => setErr(errorText(e))).finally(() => setBusy(false)); };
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
