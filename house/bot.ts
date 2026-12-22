// The house: three bot callers and two bot followers that keep the table busy.
// Stateless. Everything it needs is read from the chain, so it can stop and start at any time.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import nacl from "tweetnacl";
import { BASE_RPC, COINS, DRAW, FADE, LONG, PROGRAM_ID, SHORT, TAIL, TEE_RPC, callPda, commitmentOf, decodeMarket, decodePrice, decodeVolbook, ix, listMarkets, marketPda, minTargetBps, potPda, retry, send, teeToken, vaultPda, volbookPda, type MarketHead } from "../client/index.ts";

export interface HouseKeys { momentum: number[]; contrarian: number[]; coinflip: number[]; "fan-a": number[]; "fan-b": number[] }
const SOL = LAMPORTS_PER_SOL, BOND = 0.3 * SOL, BELL = 75, HORIZON = 60;
const IDLE_GAP = 15 * 60; // with nobody on the site, one call every 15 minutes
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

export async function run(keys: HouseKeys, opts: { seconds: number; presenceUrl?: string; always?: boolean }) {
  const kp = Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, Keypair.fromSecretKey(Uint8Array.from(v))])) as Record<keyof HouseKeys, Keypair>;
  const callers = [kp.momentum, kp.contrarian, kp.coinflip], fans = [kp["fan-a"], kp["fan-b"]], all = [...callers, ...fans];
  const base = new Connection(BASE_RPC, "confirmed"), er = new Connection(TEE_RPC, "confirmed");
  const signedIn = new Map<string, Connection>();
  const as = async (k: Keypair) => {
    const id = k.publicKey.toBase58();
    if (!signedIn.has(id)) signedIn.set(id, new Connection(`${TEE_RPC}?token=${await teeToken(k.publicKey, (m) => nacl.sign.detached(m, k.secretKey))}`, "confirmed"));
    return signedIn.get(id)!;
  };
  const done = new Set<string>(), end = Date.now() + opts.seconds * 1000;
  const clock = async () => Number(new DataView(Uint8Array.from((await er.getAccountInfo(new PublicKey("SysvarC1ock11111111111111111111111111111111")))!.data).buffer).getBigInt64(32, true));
  const watched = async () => {
    if (opts.always) return true;
    if (!opts.presenceUrl) return false;
    try { const { ago } = await (await fetch(opts.presenceUrl)).json(); return ago !== null && ago < 150; } catch { return false; }
  };

  async function openCall(n: number, t: number) {
    // Take turns, but pass over a caller who can't cover the bond, so one empty wallet never stops the table.
    const funds = await Promise.all(callers.map((c) => retry(() => base.getBalance(c.publicKey)))), who = [0, 1, 2].map((i) => (n + i) % 3).filter((i) => funds[i] > BOND + 0.05 * SOL).map((i) => callers[i])[0];
    if (!who) throw new Error("no caller can cover a bond");
    const [vbInfo, ...feeds] = await Promise.all([er.getAccountInfo(volbookPda()), ...COINS.map((c) => er.getAccountInfo(new PublicKey(c.feed)))]);
    const vb = decodeVolbook(vbInfo!.data), move = feeds.map((f, i) => decodePrice(f!.data).price / (vb.lastPrice[i] / 1e8) - 1);
    // The coin is random and the side only leans with the bot's style, so public prices don't give a call away.
    const coin = Math.floor(Math.random() * 3), trend: number = move[coin] >= 0 ? LONG : SHORT, against = trend === LONG ? SHORT : LONG, r = Math.random();
    const side = who === kp.coinflip ? (r < 0.5 ? LONG : SHORT) : who === kp.contrarian ? (r < 0.65 ? against : trend) : r < 0.65 ? trend : against;
    // The smallest target allowed, with room for the volatility to move a little before the seal lands.
    const targetBps = minTargetBps({ ...vb, varBps2: vb.varBps2.map((v) => v * 1.06) }, coin, HORIZON);
    const fields = { coin, side, targetBps, salt: crypto.getRandomValues(new Uint8Array(32)) }, id = BigInt(Date.now()), call = callPda(who.publicKey, id), market = marketPda(call);
    const seed = crypto.getRandomValues(new Uint8Array(32));
    await send(base, [await ix.createCall(who.publicKey, { id, commitment: await commitmentOf(fields), bond: BigInt(BOND), bellSecs: BELL, horizonSecs: HORIZON, mode: 1 }), await ix.delegateMarket(who.publicKey, id), await ix.sealAndDelegate(who.publicKey, id, fields, seed)], [who]);
    // Reading the market makes the rollup pick it up and run the attached seal.
    for (let i = 0; i < 40; i++) { const a = await er.getAccountInfo(market); if (a?.owner.equals(PROGRAM_ID) && decodeMarket(market, a.data).sealed) break; await sleep(300); }
    log("sealed", market.toBase58(), "t+", (await clock()) - t);
  }

  /** Followers join house calls, and other people's calls too, so nobody plays to an empty room. */
  async function follow(m: MarketHead, t: number) {
    const left = m.bellTs - t;
    if (m.status !== 0 || !m.sealed || left < 4) return;
    const full = decodeMarket(m.address, (await er.getAccountInfo(m.address))!.data);
    for (const [i, fan] of fans.entries()) {
      if (full.positions.some((p) => p.owner.equals(fan.publicKey))) continue;
      if (i === 1 && left > 40) continue; // the second fan waits to see which side is short
      // Fan A puts up a real Fade pool so a Tail pays when it hits. Fan B joins late, on the side that is short.
      const tails = full.tailPool - full.bond, bond = Number(full.bond), most = 0.32 * SOL;
      let side = i === 0 || full.fadePool <= tails ? FADE : TAIL;
      const amount = BigInt(Math.round(Math.min(most, bond * (i === 0 ? 0.75 + Math.random() * 0.3 : 0.06 + Math.random() * 0.08)) / 1e7) * 1e7) || 10_000_000n;
      if (side === TAIL && tails + amount > full.bond / 6n) side = FADE; // leave Tail room for people
      await send(await as(fan), [await ix.back(fan.publicKey, m.address, side, amount)], [fan]);
      log(i ? "fan B" : "fan A", side === TAIL ? "tails" : "fades", m.address.toBase58().slice(0, 6));
    }
  }

  async function settle(m: MarketHead) {
    const k = m.address.toBase58();
    if (m.status !== 3 || done.has(k)) return;
    const read = async () => decodeMarket(m.address, (await er.getAccountInfo(m.address))!.data);
    let full = await read();
    if (full.second.state === DRAW.ready || (full.second.state === DRAW.asked && (await clock()) > full.second.askedTs + 62)) {
      await send(await as(fans[0]), [await ix.askDraw(fans[0].publicKey, m.address)], [fans[0]]);
      for (let i = 0; i < 20 && full.second.state < DRAW.drawn; i++) { await sleep(250); full = await read(); }
      log("second chance", m.address.toBase58().slice(0, 6), full.second.state >= DRAW.drawn ? `drawn: ${full.second.winner.toBase58().slice(0, 6)}` : "no answer yet");
    }
    if (full.second.state === DRAW.drawn) for (const w of all) if (full.second.winner.equals(w.publicKey)) await send(await as(w), [await ix.claimSecondChance(w.publicKey, m.address)], [w]);
    for (const w of all) if (full.positions.some((p) => p.owner.equals(w.publicKey) && !p.claimed)) await send(await as(w), [await ix.claim(w.publicKey, m.address)], [w]);
    if (full.second.state !== DRAW.ready && full.second.state !== DRAW.asked) done.add(k);
  }

  /** Bonds are paid on Solana and winnings land on the rollup, so money has to come back round. */
  async function recycle() {
    for (const w of all) await guard("vault", async () => {
      const isCaller = callers.includes(w), most = (isCaller ? 0.02 : 0.6) * SOL, high = (isCaller ? 0.45 : 1.3) * SOL, v = vaultPda(w.publicKey);
      const [onBase, onRollup] = await Promise.all([retry(() => base.getAccountInfo(v)), retry(() => er.getAccountInfo(v))]);
      if (!onBase || onBase.owner.equals(PROGRAM_ID)) {
        const keep = Math.floor(Math.min(most, (await retry(() => base.getBalance(w.publicKey))) + (onBase?.lamports ?? 0) - 0.05 * SOL));
        if (keep < 0.02 * SOL) return;
        const put = [await ix.deposit(w.publicKey, BigInt(keep)), await ix.delegateVault(w.publicKey)];
        await send(base, onBase ? [await ix.withdraw(w.publicKey), ...put] : put, [w]); log("vault back on the rollup", w.publicKey.toBase58().slice(0, 6));
      } else if (onRollup?.owner.equals(PROGRAM_ID) && (onRollup.lamports > high || (!isCaller && onRollup.lamports < 0.25 * SOL))) {
        await send(await as(w), [await ix.cashOut(w.publicKey)], [w]); log("cashing out", w.publicKey.toBase58().slice(0, 6), onRollup.lamports / SOL);
      }
    });
    if (((await er.getAccountInfo(potPda()))?.lamports ?? 0) > 0.3 * SOL) await send(await as(fans[1]), [await ix.drawPot(fans[1].publicKey)], [fans[1]]);
    const wallets = (await Promise.all(all.map(async (w) => ({ w, b: await retry(() => base.getBalance(w.publicKey)) })))).sort((a, b) => a.b - b.b);
    const poorest = wallets[0], richest = wallets.at(-1)!;
    if (poorest.b < 0.7 * SOL && richest.b > 1 * SOL) await send(base, [SystemProgram.transfer({ fromPubkey: richest.w.publicKey, toPubkey: poorest.w.publicKey, lamports: Math.floor((richest.b - poorest.b) / 2) })], [richest.w]);
    else if (poorest.b < 0.7 * SOL) await base.requestAirdrop(poorest.w.publicKey, SOL).catch(() => {});
  }

  const guard = async (what: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { log(what, "failed:", String((e as Error).message).slice(0, 160)); } };
  for (let pass = 0; Date.now() < end; pass++) {
    const began = Date.now();
    await guard("pass", async () => {
      const [t, list, seen] = await Promise.all([clock(), listMarkets(er), watched()]);
      const houseCalls = list.filter((m) => callers.some((c) => c.publicKey.equals(m.caller)));
      const joinable = houseCalls.some((m) => m.status === 0 && m.bellTs - t > 12), newest = houseCalls[0]?.createdTs ?? 0;
      const jobs: Promise<unknown>[] = [];
      if (!joinable && t - newest > (seen ? 20 : IDLE_GAP) && end - Date.now() > 15_000) jobs.push(guard("open", () => openCall(houseCalls.length, t)));
      for (const m of list.filter((x) => x.status === 0 && x.bellTs > t)) jobs.push(guard("follow", () => follow(m, t)));
      for (const m of list.filter((x) => t - x.settledTs < 900)) jobs.push(guard("settle", () => settle(m)));
      if (pass === 0 || pass % 8 === 0) jobs.push(guard("recycle", recycle));
      await Promise.all(jobs);
    });
    await sleep(Math.max(0, Math.min(5000 - (Date.now() - began), end - Date.now())));
  }
}
