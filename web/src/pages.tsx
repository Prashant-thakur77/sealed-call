import { useEffect, useMemo, useRef, useState } from "react";
import { COINS, DRAW, LONG, PROGRAM_ID, SHORT, drawnTailer, minTargetBps, type MarketHead } from "../../client/index.ts";
import { HOUSE } from "../../client/house.ts";
import { cashOut, checkReceipt, explorer, getPlayMoney, lamports, loadMarket, me, myBets, nameOf, sealCall, secretKey, shortKey, sol, useChain } from "./chain.ts";
import { callText, pct, price } from "./Envelope.tsx";
import { Link, Out, Row, Table, errorText, go, isStalled, paidTo, useNow } from "./ui.tsx";
import { Replay } from "./Replay.tsx";
import { STAMPS, rankOf, useBook } from "./game.ts";
import { Postmark, Stamp, faceOf } from "./Stamps.tsx";
import rules from "../../docs/evidence/rules.json";
import { bestGuess as leaky, calls as leakyCalls } from "../../docs/evidence/sidechannel-noise.json";
import { bestGuess as fixed, calls as fixedCalls, shuffledMedian as chance } from "../../docs/evidence/sidechannel-fixed.json";
import { cases, differentTotals } from "../../docs/evidence/constant-live.json";
import attack from "../../docs/evidence/attack.json";

/** The last envelopes to open, running past like a sorting belt. The same calls are listed further down. */
function Belt({ list }: { list: MarketHead[] }) {
  const done = list.filter((m) => m.status === 3 && m.receiptsOk && m.outcome !== 3).slice(0, 12);
  if (done.length < 6) return <div className="airmail" />;
  return <div className="belt" aria-hidden="true"><div>{[0, 1].map((n) => <span key={n}>{done.map((m) => <span key={m.address.toBase58()} className={m.outcome === 1 ? "slip hit" : "slip"}><b>{callText(m)}</b>{m.outcome === 1 ? "Hit" : "Missed"}</span>)}</span>)}</div></div>;
}
/** Your free score, with the next thing to aim for. */
function Score() {
  const b = useBook(), rank = rankOf(b.points), n = Object.keys(b.stamps).length, next = STAMPS.find((x) => !b.stamps[x.id]);
  return (
    <Link to="/stamps" className="score">
      {next ? <Stamp art={next.id} off /> : <Stamp art="first" />}
      <span><b>{rank.name}, {b.points} points</b>{n} of {STAMPS.length} stamps.{next ? ` Next: ${next.how[0].toLowerCase()}${next.how.slice(1)}.` : " The whole book."}</span>
    </Link>
  );
}

/** Which call to put on the table: one you can still join, else one being watched, else the last one opened.
 *  It stays there until its envelope opens, and one you have a stake or a guess in stays until you ask for the next. */
function pick(list: MarketHead[], t: number, held: string | null, heldSince: number, staked: boolean) {
  const cur = held ? list.find((m) => m.address.toBase58() === held) : undefined;
  if (cur && !isStalled(cur, t) && (cur.status < 3 || staked || (heldSince < cur.settledTs && t - cur.settledTs < 14))) return held;
  const live = list.filter((m) => m.status < 3 && !isStalled(m, t) && m.sealed);
  const open = live.filter((m) => m.status === 0 && m.bellTs - t > 12 && m.bellTs - t < 900).sort((a, b) => a.bellTs - b.bellTs)[0];
  const watch = live.filter((m) => m.status > 0 || m.bellTs - t <= 12).sort((a, b) => a.bellTs + a.horizonSecs - b.bellTs - b.horizonSecs)[0];
  return (open ?? watch ?? list.find((m) => m.status === 3 && m.receiptsOk && m.outcome !== 3))?.address.toBase58() ?? null;
}

const leftBefore = (a: string) => { try { return !!sessionStorage.getItem(`sealed-call:left:${a}`); } catch { return false; } };
export function Home() {
  const s = useChain(), t = useNow(1000), book = useBook();
  const list = useMemo(() => [...s.heads.values()].sort((a, b) => b.bellTs - a.bellTs), [s.heads]);
  const held = useRef<string | null>(null), since = useRef(0), [left, leave] = useState<string | null>(null);
  // Coming back to the page: pick up the round you have money in, or the one that opened while you were away.
  const back = useRef(false);
  if (!back.current && s.loaded && s.online) {
    back.current = true;
    held.current = [...myBets().slice(0, 5), ...Object.keys(book.guesses)].find((a) => { const m = s.heads.get(a); return !!m && !isStalled(m, t) && (m.status < 3 || t - m.settledTs < 300) && !leftBefore(a); }) ?? held.current;
  }
  const staked = !!held.current && held.current !== left && (myBets().includes(held.current) || held.current in book.guesses);
  const cur = pick(list, t, held.current === left ? null : held.current, since.current, staked);
  if (cur !== held.current) { held.current = cur; since.current = t; }
  const others = list.filter((m) => m.status < 3 && !isStalled(m, t) && m.address.toBase58() !== cur);
  const done = list.filter((m) => m.status === 3 && m.receiptsOk).slice(0, 8);
  const waiting = !!cur && s.heads.get(cur)?.status === 3 && !others.some((m) => m.status === 0);
  const headline = <><h1>Bet on the caller, before anyone can see the call.</h1>{waiting && <p className="next"><span className="busy">A bot is sealing the next call. It lands here in a few seconds.</span></p>}</>;
  return (
    <>
      <section className="band blue">
        {cur && s.online ? <Table address={cur} headline={headline} joinable={others.some((m) => m.status === 0 && m.sealed && m.bellTs - t > 12)} onNext={() => { leave(cur); try { sessionStorage.setItem(`sealed-call:left:${cur}`, "1"); } catch { /* not essential */ } }} /> : s.loaded && !s.online ? <Replay headline={<>{headline}<p className="error">Can't reach the devnet rollup right now. Retrying every 20 seconds.</p></>} /> : (
          <div className="table"><div className="env-wrap placeholder" /><div className="table-side">{headline}<p>{!s.loaded ? "Finding calls on the rollup…" : s.online ? "No calls on the table right now. Seal the first one." : "Can't reach the rollup. Retrying every 20 seconds."}</p><Link to="/seal" className="cta">Seal a call</Link></div></div>
        )}
      </section>
      <Belt list={list} />
      <section className="band pale">
        <ol className="post-steps">
          {([["signed", "Seal", "One signature. The call goes to a private rollup, encrypted. Solana keeps only its fingerprint."], ["sides", "Tail or fade", "Say it hits, or say it misses. Nobody can see what it is."], ["bell", "Bell", "An onchain clock takes one price for everyone. Now crack it: work out which call is inside before it opens."], ["open", "Open", "The clock opens the envelope and the winners are paid. If the call missed, a random draw gives one person who tailed their stake back."]] as const).map(([art, b, text], i) => <li key={b}><Stamp art={art} value={`${i + 1} OF 4`} /><div><b>{b}</b><span>{text}</span></div></li>)}
        </ol>
      </section>
      <section className="band white">
        <div className="split why">
          <div>
            <h2>Why seal it?</h2>
            <p>Follow a crypto caller and you buy after they did. By the time the post goes up, you are the one they sell to. In a study of about 36,000 influencer tweets, the tokens they pushed were up 1.83% after a day and down 19% after three months.<sup><Out href="https://www.library.hbs.edu/working-knowledge/when-celebrity-crypto-influencers-rake-in-cash-investors-lose-big">source</Out></sup></p>
            <p>Here the caller locks the coin, the side and the target first, puts their own money on it, and can't edit, delete or cancel. You bet on whether they're right. Everyone gets the same price.</p>
            <p><Link to="/replay">Watch a recorded round</Link></p>
          </div>
          <div className="play-for"><h2>Play for stamps</h2><p>Crack envelopes, win bets, seal calls of your own. Points and stamps are free and live in this browser.</p><Score /></div>
        </div>
      </section>
      <section className="band pale">
        <div className="split wide">
          <div>
            <h2>On the table</h2>
            {others.length ? <div className="rows">{others.map((m) => <Row key={m.address.toBase58()} m={m} t={t} />)}</div> : <p>One call at a time right now. <Link to="/seal">Seal your own</Link> and it shows up here.</p>}
            <h2 className="gap">Just opened</h2>
            {done.length ? <div className="rows">{done.map((m) => <Row key={m.address.toBase58()} m={m} t={t} />)}</div> : <p>Nothing has settled yet.</p>}
          </div>
          <div><h2>Callers</h2><Callers list={list} /></div>
        </div>
      </section>
    </>
  );
}

function record(list: MarketHead[]) {
  const by = new Map<string, { who: string; hit: number; miss: number; net: bigint; total: number }>();
  for (const m of list) {
    if (m.status !== 3 || !m.receiptsOk) continue;
    const k = m.caller.toBase58(), r = by.get(k) ?? { who: k, hit: 0, miss: 0, net: 0n, total: 0 };
    r.total++;
    if (m.outcome === 1) { r.hit++; if (!m.refund) r.net += m.callerCut + ((m.fadePool - m.callerCut) * m.bond) / m.tailPool; }
    if (m.outcome === 2) { r.miss++; if (!m.refund) r.net -= m.bond; }
    by.set(k, r);
  }
  return [...by.values()].sort((a, b) => b.hit / (b.hit + b.miss || 1) - a.hit / (a.hit + a.miss || 1) || b.total - a.total);
}
function Callers({ list }: { list: MarketHead[] }) {
  const rows = record(list).filter((r) => r.total > 1 || r.who === me.publicKey.toBase58()).slice(0, 8);
  if (!rows.length) return <p>Records appear once calls settle.</p>;
  return (
    <div className="callers">
      {rows.map((r) => <Link key={r.who} to={`/caller/${r.who}`} className="caller">
        <Stamp art={faceOf(nameOf(r.who))} value="CALLER" /><span className="caller-name">{nameOf(r.who)}</span>
        <span className="hits" aria-hidden="true"><i style={{ width: `${(r.hit / Math.max(1, r.hit + r.miss)) * 100}%` }} /></span>
        <span className="caller-n">{r.hit} of {r.hit + r.miss} hit</span>
        <span className={r.net >= 0n ? "net up" : "net"}>{r.net >= 0n ? "+" : "-"}{sol(r.net < 0n ? -r.net : r.net, 2)}</span>
      </Link>)}
    </div>
  );
}

export function CallPage({ address }: { address: string }) {
  const s = useChain(), m = s.full.get(address);
  return (
    <>
      <section className="band blue"><Table address={address} headline={<h1 className="small">{m?.status === 3 ? "This envelope is open." : "Nobody can read this yet."}</h1>} /></section>
      {m && (
        <section className="band white">
          <div className="split">
            <div>
              <h2>Who's in</h2>
              <table><thead><tr><th>Who</th><th>Side</th><th className="n">Stake, SOL</th></tr></thead><tbody>
                {m.positions.map((p, i) => <tr key={i}><td><Out href={explorer("address", p.owner.toBase58())}>{nameOf(p.owner)}</Out></td><td>{i === 0 ? "Caller's bond" : p.side ? "Fade" : "Tail"}</td><td className="n">{sol(p.amount)}</td></tr>)}
              </tbody></table>
            </div>
            <div>
              <h2>The record</h2>
              <dl>
                <dt>Fingerprint on Solana</dt><dd className="hex">{Array.from(m.commitment, (b) => b.toString(16).padStart(2, "0")).join("")}</dd>
                <dt>Sealed</dt><dd>{m.sealed ? `${Math.max(0, m.bellTs - m.sealedTs)} seconds before the bell` : "Not yet"}</dd>
                {m.lockTs > 0 && <><dt>Price taken</dt><dd>{m.lockTs - m.bellTs <= 0 ? "In the same second as the bell" : `${m.lockTs - m.bellTs} s after the bell`}, slot {m.lockSlot.toLocaleString("en-US")}</dd></>}
                <dt>Clock</dt><dd>{m.ticks} checks, longest gap {m.maxTickGapS} s</dd>
                {m.receiptsOk && <><dt>Entry, exit</dt><dd>{price(m.entryPrice)}, {price(m.exitPrice)}</dd><dt>Smallest target allowed</dt><dd>{pct(m.minTargetBps)}, set by this coin's own volatility</dd></>}
                {m.second.state >= DRAW.drawn && <><dt>Second chance, {sol(m.second.prize)} SOL</dt><dd>{nameOf(m.second.winner)}. {drawnTailer(m.positions, m.second.randomness)?.equals(m.second.winner) ? "Your browser gets the same name from the randomness" : "The randomness gives a different name"}</dd><dt>Randomness, from MagicBlock's VRF</dt><dd className="hex">{Array.from(m.second.randomness, (b) => b.toString(16).padStart(2, "0")).join("")}</dd></>}
              </dl>
              <p className="links">
                <Out href={explorer("address", m.address.toBase58())}>Market on Solana</Out><Out href={explorer("address", m.address.toBase58(), "rollup")}>Market on the rollup</Out><Out href={explorer("address", m.crank.toBase58(), "rollup")}>Its clock</Out>
              </p>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

const MODES = [{ name: "Flash", bell: 60, horizon: 60, text: "1 minute to join, 1 minute to hit" }, { name: "Short", bell: 180, horizon: 300, text: "3 minutes to join, 5 to hit" }, { name: "Long", bell: 600, horizon: 3600, text: "10 minutes to join, an hour to hit" }];
export function Seal() {
  const s = useChain();
  const [coin, setCoin] = useState(0), [side, setSide] = useState<number>(LONG), [mult, setMult] = useState(1.2), [mode, setMode] = useState(0), [bond, setBond] = useState(0.1);
  const [steps, setSteps] = useState<string[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const min = s.vol ? minTargetBps(s.vol, coin, MODES[mode].horizon) : 8, target = Math.max(min + 1, Math.round(min * mult));
  const p = s.prices[coin], goal = p * (1 + ((side === LONG ? 1 : -1) * target) / 10_000);
  const running = useRef(false);
  const run = async () => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(""); setSteps([]);
    const add = (x: string) => setSteps((v) => [...v, x]);
    try {
      const m = MODES[mode];
      const address = await sealCall({ coin, side, targetBps: target, bond: lamports(bond), bellSecs: m.bell, horizonSecs: m.horizon, mode: mode === 0 ? 1 : 0 }, add);
      go(`/call/${address}`);
    } catch (e) { setError(errorText(e)); } finally { running.current = false; setBusy(false); }
  };
  return (
    <section className="band blue">
      <div className="studio">
        <form onSubmit={(e) => { e.preventDefault(); run(); }}>
          <h1>Seal a call</h1>
          <fieldset disabled={busy}>
            <legend>Coin</legend>
            <div className="chips">{COINS.map((c) => <button type="button" key={c.id} className={coin === c.id ? "chip on" : "chip"} aria-pressed={coin === c.id} onClick={() => setCoin(c.id)}>{c.symbol}{s.prices[c.id] ? <small>{price(s.prices[c.id])}</small> : null}</button>)}</div>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>It will go</legend>
            <div className="chips"><button type="button" className={side === LONG ? "chip on" : "chip"} aria-pressed={side === LONG} onClick={() => setSide(LONG)}>Up</button><button type="button" className={side === SHORT ? "chip on" : "chip"} aria-pressed={side === SHORT} onClick={() => setSide(SHORT)}>Down</button></div>
          </fieldset>
          <fieldset disabled={busy}>
            <legend><label htmlFor="target">By at least {pct(target)}</label></legend>
            <input id="target" type="range" min="1" max="4" step="0.1" value={mult} onChange={(e) => setMult(Number(e.target.value))} />
            <p className="hint">The smallest you can pick now is {pct(min + 1)}, set by how much {COINS[coin].symbol} moves on its own.</p>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Time</legend>
            <div className="chips">{MODES.map((m, i) => <button type="button" key={m.name} className={mode === i ? "chip on" : "chip"} aria-pressed={mode === i} onClick={() => setMode(i)}>{m.name}</button>)}</div>
            <p className="hint">{MODES[mode].text}.</p>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Your bond</legend>
            <div className="chips">{[0.05, 0.1, 0.25].map((b) => <button type="button" key={b} className={bond === b ? "chip on" : "chip"} aria-pressed={bond === b} onClick={() => setBond(b)}>{b} SOL</button>)}</div>
            <p className="hint">Miss, and you lose it: half to the people who faded you, a second chance for one of those who trusted you, drawn at random, and the rest to the house pot. Followers can tail up to {bond / 2} SOL in total, so fading your own call never pays.</p>
          </fieldset>
        </form>
        <div className="letter-card">
          <p className="letter-lead">What you're about to seal</p>
          <p className="letter-big">{COINS[coin].symbol} {side === LONG ? "up" : "down"} {pct(target)}</p>
          {p > 0 && <p>At today's price that means touching {price(goal)}, from {price(p)}. The real entry is taken at the bell.</p>}
          <p>If you hit, you share the Fade pool like everyone who tailed you, plus a 10% cut of it.</p>
          <button className="cta red" onClick={run} disabled={busy || !p}>{busy ? "Sealing…" : "Seal it"}</button>
          <ul className="progress" aria-live="polite">{steps.map((x, i) => <li key={x} className={i === steps.length - 1 && busy ? "doing" : "done"}>{x}</li>)}</ul>
          {error && <p className="error" role="alert">{error}</p>}
          <p className="fine">Devnet only, no real money. You can't edit or cancel after this.</p>
        </div>
      </div>
    </section>
  );
}

export function ReplayPage() {
  return <section className="band blue"><Replay headline={<h1 className="small">One round, start to finish.</h1>} /></section>;
}

/** Your side of other people's calls. */
function Bets() {
  const s = useChain(), [ids] = useState(myBets);
  useEffect(() => { ids.slice(0, 30).forEach((a) => { if (!s.full.has(a)) loadMarket(a).catch(() => {}); }); }, []);
  const rows = ids.slice(0, 30).map((a) => s.full.get(a)).filter((m) => !!m).map((m) => ({ m, ...paidTo(m, me.publicKey.toBase58()) })).filter((r) => r.mine.length);
  const done = rows.filter((r) => r.m.status === 3), net = done.reduce((n, r) => n + r.net, 0n);
  return (
    <section className="band pale"><h2>Your bets</h2>
      {!ids.length ? <p>You haven't bet on a call yet. <Link to="/">See the open one</Link></p> : <>
        {done.length > 0 && <p>{done.filter((r) => r.net > 0n).length} won of {done.length}, {net === 0n ? "even so far." : `${net < 0n ? "down" : "up"} ${sol(net < 0n ? -net : net)} SOL.`}</p>}
        <div className="rows">{rows.map(({ m, mine, put, net: n }) => (
          <Link key={m.address.toBase58()} to={`/call/${m.address.toBase58()}`} className="row">
            <span className={`dot s${m.status} o${m.status < 3 ? 0 : n > 0n ? 1 : n < 0n ? 2 : 3}`} aria-hidden="true" />
            <span className="row-call">{m.status === 3 && m.receiptsOk ? callText(m) : m.status === 3 ? "Refunded" : "Sealed"}</span>
            <span className="row-who">{mine.map((p) => (p.side ? "Faded" : "Tailed")).join(", ")} {nameOf(m.caller)}</span>
            <span className="row-pool">{sol(put, 2)} SOL</span>
            <span className="row-state">{m.status < 3 ? "Still sealed" : n === 0n ? "Even" : `${n > 0n ? "+" : "-"}${sol(n < 0n ? -n : n)}`}</span>
          </Link>))}</div></>}
    </section>
  );
}

export function CallerPage({ who }: { who: string }) {
  const s = useChain(), t = useNow(1000);
  const list = [...s.heads.values()].filter((m) => m.caller.toBase58() === who).sort((a, b) => b.bellTs - a.bellTs);
  const r = record(list)[0];
  return (
    <>
      <section className="band blue"><div className="profile"><div className="who-head"><Stamp art={faceOf(nameOf(who))} value="CALLER" /><div><h1>{nameOf(who)}</h1><p>{HOUSE[who]?.about ?? (who === me.publicKey.toBase58() ? "Your calls. This record can't be edited, by you or by us." : "This record can't be edited, by them or by us.")}</p></div></div>
        <dl className="figures"><div><dt>Hit</dt><dd>{r?.hit ?? 0}</dd></div><div><dt>Missed</dt><dd>{r?.miss ?? 0}</dd></div><div><dt>Net, SOL</dt><dd>{r ? `${r.net < 0n ? "-" : "+"}${sol(r.net < 0n ? -r.net : r.net, 2)}` : "0"}</dd></div></dl></div></section>
      {who === me.publicKey.toBase58() && <Bets />}
      <section className="band white"><h2>Every call, including the bad ones</h2>{list.length ? <div className="rows">{list.slice(0, 60).map((m) => <Row key={m.address.toBase58()} m={m} t={t} />)}</div> : <p>No calls yet. {who === me.publicKey.toBase58() && <Link to="/seal">Seal your first</Link>}</p>}</section>
    </>
  );
}

const whole = (x: number) => `${Math.round(x * 100)}%`;
export function Proof() {
  const s = useChain();
  const done = [...s.heads.values()].filter((m) => m.status === 3 && m.receiptsOk && m.commitment);
  const [res, setRes] = useState<{ n: number; ok: number } | null>(null), [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); let ok = 0, n = 0; for (const m of done.slice(0, 20)) { n++; try { if ((await checkReceipt(m)).ok) ok++; } catch { /* counted as not verified */ } setRes({ n, ok }); } setBusy(false); };
  const probes = attack.results.length, leaked = attack.results.filter((r: { leaked: boolean }) => r.leaked).length;
  return (
    <>
      <section className="band blue"><div className="profile"><div><h1>Don't trust it. Check it.</h1><p>Everything here runs from your browser against public devnet endpoints, or comes from a script and its saved run in the repo.</p></div>
        <dl className="figures"><div><dt>Attempts to read a sealed call</dt><dd>{probes}</dd></div><div><dt>That learned anything</dt><dd>{leaked}</dd></div><div><dt>Rule-breaking moves refused</dt><dd>{rules.rejected} of {rules.attempts}</dd></div></dl></div></section>
      <section className="band white"><div className="split"><div>
        <h2>Check the receipts yourself</h2>
        <p>For each settled call, your browser rebuilds the fingerprint from the opened coin, side, target and salt, then compares it with the one stored on Solana before the first bet.</p>
        <button className="cta" onClick={run} disabled={busy || !done.length}>{busy ? "Checking…" : `Check the last ${Math.min(20, done.length)} calls`}</button>
        {res && <p className="receipt" role="status">{res.ok} of {res.n} receipts match Solana.</p>}
        <h2 className="gap">Moves the program refused</h2>
        <table><thead><tr><th>Attempt</th><th>Answer</th></tr></thead><tbody>{rules.results.map((r) => <tr key={r.attempt}><td>{r.attempt[0].toUpperCase() + r.attempt.slice(1)}</td><td>{/^[A-Z]\w+$/.test(r.reason) ? r.reason.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^(.)(.*)$/, (_, a, b) => a + b.toLowerCase()) : "Refused"}</td></tr>)}</tbody></table>
      </div><div>
        <h2>Who can see what</h2>
        <table className="stack"><thead><tr><th>While sealed</th><th>Coin, side, target</th><th>Pools, clock</th></tr></thead><tbody>
          {["Anyone on Solana", "Anyone on the rollup", "Followers", "The caller", "Another program"].map((w) => <tr key={w}><td>{w}</td><td>Hidden</td><td>Public</td></tr>)}
          <tr><td>The program itself, inside the enclave</td><td>Reads it</td><td>Writes it</td></tr>
        </tbody></table>
        <h2 className="gap">A leak we found and closed</h2>
        <p>Rollup transactions show how much compute they used, and one side of the price check cost slightly more. We added random noise, then found a way round it that told up from down {whole(leaky)} of the time over {leakyCalls} calls.</p>
        <p>So the check now does the same work for every call. We ran the live program's code on {cases} different sealed calls with the noise held still, and they use {differentTotals === 1 ? "exactly the same compute" : `${differentTotals} amounts of compute`}. The same attack on {fixedCalls} newer calls gets {whole(fixed)}, and {whole(chance)} on shuffled answers.</p>
        <h2 className="gap">What this can't promise</h2>
        <ul className="plain">
          <li>The caller remembers what they sealed. They can tell people.</li>
          <li>Privacy rests on the rollup's secure hardware (Intel TDX), run by MagicBlock. If that breaks, sealed calls can be read. They still can't be changed: the fingerprint is on Solana.</li>
          <li>Someone rich enough to move SOL, BTC or ETH could push a price to a target. That's why there are no small coins and the smallest target follows volatility.</li>
          <li>After the bell, when betting is closed, anyone can rule calls out: if a coin passes a target and the envelope stays shut, it wasn't that one. The guessing game is built on it.</li>
          <li>We can still upgrade the program while it's on devnet.</li>
          <li>Devnet only. The house bots are ours and are labelled.</li>
        </ul>
        <p className="links"><Out href={explorer("address", PROGRAM_ID.toBase58())}>Program on Solana</Out><Out href="https://github.com/Prashant-thakur77/sealed-call">Source code</Out></p>
      </div></div></section>
    </>
  );
}

export function Wallet() {
  const s = useChain();
  const [step, setStep] = useState(""), [error, setError] = useState(""), [tx, setTx] = useState(""), [key, setKey] = useState(false);
  const acting = useRef(false);
  const act = async (f: () => Promise<unknown>) => { if (acting.current) return; acting.current = true; setError(""); setTx(""); try { const r = await f(); if (typeof r === "string") setTx(r); } catch (e) { setError(errorText(e)); } finally { acting.current = false; setStep(""); } };
  return (
    <section className="band blue"><div className="profile"><div><h1>Your play money</h1>
      <p>A throwaway devnet wallet that lives in this browser. Address <Out href={explorer("address", me.publicKey.toBase58())}>{shortKey(me.publicKey)}</Out>.</p>
      <div className="chips">
        {!s.vaultOnRollup && <button className="cta" disabled={!!step} onClick={() => act(() => getPlayMoney(setStep))}>Get free devnet SOL</button>}
        {s.vaultOnRollup && <button className="cta" disabled={!!step} onClick={() => act(() => cashOut(setStep))}>Cash out to Solana</button>}
        <button className="chip" onClick={() => setKey(!key)}>{key ? "Hide" : "Show"} secret key</button>
      </div>
      <p className="live" role="status">{step && <span className="busy">{step}…</span>}{tx && <>Paid to your wallet on Solana. <Out href={explorer("tx", tx)}>See the transaction</Out></>}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {key && <p className="terminal hex">{secretKey()}</p>}
    </div>
      <dl className="figures"><div><dt>Ready to bet, SOL</dt><dd>{s.vault === null ? "0.00" : sol(s.vault)}</dd></div><div><dt>In your wallet, SOL</dt><dd>{sol(s.wallet)}</dd></div></dl></div></section>
  );
}

export function StampBook() {
  const b = useBook(), rank = rankOf(b.points), got = Object.keys(b.stamps).length, share = rank.next ? (b.points - rank.from) / (rank.next[0] - rank.from) : 1;
  return (
    <>
      <section className="band blue"><div className="profile"><div><h1>{rank.name}</h1>
        <p>{rank.next ? `${rank.next[0] - b.points} points to ${rank.next[1]}. ` : "The top of the post office. "}Crack an envelope early and it's worth up to 100.</p>
        <div className="rank-bar" role="img" aria-label={`${Math.round(share * 100)}% of the way to the next rank`}><i style={{ width: `${Math.max(2, share * 100)}%` }} /></div>
        <p><Link to="/" className="cta">Crack the next one</Link></p></div>
        <dl className="figures"><div><dt>Points</dt><dd>{b.points}</dd></div><div><dt>Cracked</dt><dd>{b.right} of {b.tries}</dd></div><div><dt>Best run</dt><dd>{b.best}</dd></div></dl></div></section>
      <div className="airmail" />
      <section className="band pale"><h2>Your stamp book, {got} of {STAMPS.length}</h2>
        <ul className="album">{STAMPS.map((x) => { const at = b.stamps[x.id]; return <li key={x.id} className={at ? "got" : ""}><div className="slot"><Stamp art={x.id} off={!at} />{at && <svg className="cancel" viewBox="-60 -60 160 120" aria-hidden="true"><Postmark turn={-12} /></svg>}</div><b>{x.name}</b><span>{x.how}</span></li>; })}</ul>
        <p className="fine">Kept in this browser only. Nothing here is money or an onchain token.</p></section>
    </>
  );
}
export function Lost() {
  return <section className="band blue"><div className="table lost"><Stamp art="lost" value="RETURNED" className="big" /><div><h1>Return to sender.</h1><p>There's no page at this address. The envelopes are back at the table.</p><Link to="/" className="cta">Back to the table</Link></div></div></section>;
}
