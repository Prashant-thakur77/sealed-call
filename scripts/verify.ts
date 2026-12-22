// Recompute every settled call from public data and compare it with what the program did.
// Needs no keys. `npm run verify` checks the last 200 calls; pass an address to check one.
import { Connection, PublicKey } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import { BASE_RPC, COINS, DRAW, TEE_RPC, commitmentOf, decodeMarket, drawnTailer, fingerprintIn, listMarkets, payoutOf, retry } from "../client/index.ts";

const er = new Connection(TEE_RPC, "confirmed"), base = new Connection(BASE_RPC, "confirmed");
const only = process.argv.slice(2).find((a) => a.length > 30), save = process.argv.includes("--save");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const list = only ? [{ address: new PublicKey(only) }] : (await listMarkets(er)).filter((m) => m.status === 3 && m.sealed).slice(0, 200);
const rows = [];
for (const { address } of list) {
  const m = decodeMarket(address, (await retry(() => er.getAccountInfo(address)))!.data);
  const fields = { coin: m.revealedCoin, side: m.revealedSide, targetBps: m.revealedTargetBps, salt: m.revealedSalt };
  const onSolana = await retry(() => base.getAccountInfo(m.call)); // written before the first bet, never changed since
  const entry = Number(m.entryPrice), exit = Number(m.exitPrice), move = Math.trunc(((exit - entry) * 10_000) / entry) * (m.revealedSide ? -1 : 1);
  const paid = m.positions.reduce((n, p) => n + payoutOf(m, p), 0n) + m.callerCut, pool = m.tailPool + m.fadePool;
  const checks = {
    fingerprint: !!onSolana && hex(fingerprintIn(onSolana.data)) === hex(await commitmentOf(fields)),
    outcome: m.outcome === 3 || (m.outcome === 1) === (move >= m.revealedTargetBps),
    oneEntryPrice: m.lockTs >= m.bellTs && m.lockSlot > 0,
    draw: m.second.state < DRAW.drawn || !!drawnTailer(m.positions, m.second.randomness)?.equals(m.second.winner),
    // Calls made since the three bell prices are stored: the sealed coin's entry has to be one of them.
    bellPrice: !m.bellPrices[0] || BigInt(m.bellPrices[m.revealedCoin]) === m.entryPrice,
    target: m.revealedTargetBps >= m.minTargetBps,
    money: m.refund ? paid === pool : paid <= pool && pool - paid - (m.outcome === 2 ? m.bond / 2n : 0n) < 50n,
  };
  rows.push({ address: address.toBase58(), call: `${COINS[m.revealedCoin].symbol} ${m.revealedSide ? "down" : "up"} ${m.revealedTargetBps}bps`, outcome: ["", "hit", "missed", "void"][m.outcome], backers: m.positions.length, bellToLockS: m.lockTs - m.bellTs, draw: m.second.state >= DRAW.drawn, ticks: m.ticks, maxGapS: m.maxTickGapS, ok: Object.values(checks).every(Boolean), checks });
  if (only || !rows.at(-1)!.ok) console.log(rows.at(-1));
}
// A tampered reveal must fail.
const probe = decodeMarket(list[0].address, (await er.getAccountInfo(list[0].address))!.data);
const tampered = hex(await commitmentOf({ coin: probe.revealedCoin, side: 1 - probe.revealedSide, targetBps: probe.revealedTargetBps, salt: probe.revealedSalt })) !== hex(probe.commitment);
const ok = rows.filter((r) => r.ok).length, lock = rows.map((r) => r.bellToLockS).sort((a, b) => a - b);
const summary = {
  at: new Date().toISOString(), calls: rows.length, verified: ok, hit: rows.filter((r) => r.outcome === "hit").length, missed: rows.filter((r) => r.outcome === "missed").length, void: rows.filter((r) => r.outcome === "void").length,
  stakesAtOnePrice: rows.reduce((n, r) => n + r.backers, 0), bellToLockMaxS: lock.at(-1), lockedInTheBellSecond: lock.filter((x) => x === 0).length, drawsChecked: rows.filter((r) => r.draw).length, clockChecks: rows.reduce((n, r) => n + r.ticks, 0), longestGapS: Math.max(...rows.map((r) => r.maxGapS)), tamperedRevealRejected: tampered,
};
console.log(summary);
if (save) writeFileSync("docs/evidence/verify.json", JSON.stringify({ ...summary, rows }, null, 1));
process.exit(ok === rows.length && tampered ? 0 : 1);
