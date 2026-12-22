// Clock transactions are public, and so are their compute units. Can they give the call away before it opens?
// For each settled call, compare the units used while watching with the units used before the bell, by side.
import { writeFileSync } from "node:fs";
import { Connection } from "@solana/web3.js";
import { COINS, TEE_RPC, listMarkets } from "../client/index.ts";
const label = process.argv[2] ?? "now", since = Number(process.argv[3] ?? 0), max = Number(process.argv[4] ?? 24);
const c = new Connection(TEE_RPC, "confirmed");
const units = async (sig: string) => {
  const r = await fetch(TEE_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }] }) });
  const x = (await r.json()).result;
  return x && x.meta.logMessages.some((l: string) => l.includes("Instruction: Tick")) ? (x.meta.computeUnitsConsumed as number) : null;
};
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length, sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const calls: { market: string; coin: string; side: string; ticks: number; shift: number; meanShift: number; spread: number; sd: number }[] = [];
for (const m of (await listMarkets(c)).filter((x) => x.receiptsOk && x.createdTs > since).slice(0, max)) {
  const sigs = await c.getSignaturesForAddress(m.address, { limit: 400 });
  const before: number[] = [], watching: number[] = [];
  for (let i = 0; i < sigs.length; i += 12) await Promise.all(sigs.slice(i, i + 12).map(async (s) => {
    const phase = s.slot < m.lockSlot ? before : s.slot > m.lockSlot && s.blockTime! < m.endTs ? watching : null; if (!phase) return;
    const u = await units(s.signature).catch(() => null); if (u) phase.push(u);
  }));
  if (before.length < 5 || watching.length < 5) continue;
  calls.push({ market: m.address.toBase58(), coin: COINS[m.revealedCoin].symbol, side: m.revealedSide ? "down" : "up", ticks: watching.length, shift: +(Math.min(...watching) - Math.min(...before)).toFixed(0), meanShift: +(mean(watching) - mean(before)).toFixed(1), spread: Math.max(...watching) - Math.min(...watching), sd: +sd(watching).toFixed(1) });
  console.log(calls.at(-1));
}
// The snoop's best rule: say "down" when the shift is above the midpoint of the two groups.
const by = (s: string, k: "shift" | "meanShift") => calls.filter((x) => x.side === s).map((x) => x[k]);
const score = (k: "shift" | "meanShift") => { const u = by("up", k), d = by("down", k); if (!u.length || !d.length) return null; const mid = (mean(u) + mean(d)) / 2, dir = mean(d) > mean(u); return +(calls.filter((x) => (x[k] > mid) === (dir === (x.side === "down"))).length / calls.length).toFixed(2); };
const out = { at: new Date().toISOString(), calls: calls.length, up: by("up", "shift").length, down: by("down", "shift").length, guessBySmallest: score("shift"), guessByMean: score("meanShift"), medianSpread: calls.map((x) => x.spread).sort((a, b) => a - b)[calls.length >> 1], rows: calls };
console.log({ ...out, rows: undefined });
writeFileSync(`docs/evidence/sidechannel-${label}.json`, JSON.stringify(out, null, 2));
