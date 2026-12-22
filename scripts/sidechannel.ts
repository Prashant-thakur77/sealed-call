// Clock transactions are public, and so are their compute units. Do they give the call away before it opens?
// The attack: for every modulus from 2 to 64, reduce the units of every check, line each call up on the most common
// value of its own checks before the bell, learn how "up" and "down" calls fall after it, then guess each call from
// the others (leave one out). Reducing by a modulus strips noise that comes in fixed steps.
// Because the best of 63 tries always looks good, the same search is repeated on shuffled labels.
import { writeFileSync } from "node:fs";
import { Connection } from "@solana/web3.js";
import { COINS, TEE_RPC, listMarkets } from "../client/index.ts";
const [label = "now", since = "0", until = "9999999999"] = process.argv.slice(2);
const c = new Connection(TEE_RPC, "confirmed");
const unitsOf = async (sig: string): Promise<number | null> => {
  for (let i = 0; i < 3; i++) try {
    const r = await fetch(TEE_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }] }) });
    const x = (await r.json()).result; return x && x.meta.logMessages.some((l: string) => l.includes("Instruction: Tick")) ? x.meta.computeUnitsConsumed : null;
  } catch { /* try again */ }
  return null;
};
type Call = { market: string; coin: string; side: "up" | "down"; before: number[]; units: number[] };
const calls: Call[] = [];
for (const m of (await listMarkets(c)).filter((x) => x.receiptsOk && x.createdTs > +since && x.createdTs < +until)) {
  const sigs = await c.getSignaturesForAddress(m.address, { limit: 400 }), before: number[] = [], units: number[] = [];
  for (let i = 0; i < sigs.length; i += 12) await Promise.all(sigs.slice(i, i + 12).map(async (s) => {
    const into = s.slot < m.lockSlot ? before : s.slot > m.lockSlot && s.blockTime! < m.endTs ? units : null, u = into && await unitsOf(s.signature);
    if (u) into!.push(u);
  }));
  if (units.length >= 5 && before.length) calls.push({ market: m.address.toBase58(), coin: COINS[m.revealedCoin].symbol, side: m.revealedSide ? "down" : "up", before, units });
}
const n = calls.length, up = calls.map((x) => x.side === "up"), ups = up.filter(Boolean).length;
if (ups < 2 || n - ups < 2) throw new Error(`need two calls each way, have ${ups} up and ${n - ups} down`);
const hists = Array.from({ length: 63 }, (_, k) => calls.map((x) => {
  const m = k + 2, pre = new Float64Array(m), h = new Float64Array(m); for (const u of x.before) pre[u % m]++;
  // Each check comes in two sizes three units apart before the bell, so line up on the pair when there is one.
  let zero = 0; for (let r = 0; r < m; r++) { const v = Math.min(pre[r], pre[(r + m - 3 % m) % m]), w = Math.min(pre[zero], pre[(zero + m - 3 % m) % m]); if (v > w) zero = r; }
  for (const u of x.units) h[(u - zero + m) % m]++;
  return h;
}));
/** Balanced accuracy of the leave-one-out guess, so always saying "down" scores 50%. */
const accuracy = (k: number, lab: boolean[]) => {
  const m = k + 2, H = hists[k], share = H.map((h) => { const t = h.reduce((a, x) => a + x, 0); return h.map((x) => x / t); });
  const sum = [0, 1].map((side) => Array.from({ length: m }, (_, r) => share.reduce((a, h, i) => a + (+lab[i] === side ? h[r] : 0), 0))), of = [0, 0], hit = [0, 0];
  H.forEach((h, i) => {
    const score = [0, 1].map((side) => { const own = +lab[i] === side, model = sum[side].map((v, r) => v - (own ? share[i][r] : 0) + 0.05), z = model.reduce((a, x) => a + x, 0); return h.reduce((a, x, r) => a + (x ? x * Math.log(model[r] / z) : 0), 0); });
    of[+lab[i]]++; if ((score[1] > score[0]) === lab[i]) hit[+lab[i]]++;
  });
  return (hit[0] / of[0] + hit[1] / of[1]) / 2;
};
const search = (lab: boolean[]) => hists.reduce((b, _, k) => { const a = accuracy(k, lab); return a > b.accuracy ? { accuracy: a, modulus: k + 2 } : b; }, { accuracy: 0, modulus: 0 });
const best = search(up); let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const shuffled = Array.from({ length: 300 }, () => { const l = [...up]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return search(l).accuracy; }).sort((a, b) => a - b);
const r2 = (x: number) => +x.toFixed(2);
const out = { at: new Date().toISOString(), calls: n, up: ups, down: n - ups, ticks: calls.reduce((a, x) => a + x.units.length, 0), bestGuess: r2(best.accuracy), bestModulus: best.modulus, shuffledMedian: r2(shuffled[150]), shuffled95: r2(shuffled[285]), chanceOfThisByLuck: r2(shuffled.filter((x) => x >= best.accuracy - 1e-9).length / 300), rows: calls };
console.log({ ...out, rows: undefined });
writeFileSync(`docs/evidence/sidechannel-${label}.json`, JSON.stringify(out).replace(/\{"market"/g, '\n{"market"'));
