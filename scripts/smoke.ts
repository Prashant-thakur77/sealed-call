// One full call on devnet: seal, tail, fade, bell, watch, reveal, claim, cash out.
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import { COINS, FADE, LONG, OUTCOME, TAIL, TEE_RPC, callPda, commitmentOf, decodeCall, decodeMarket, decodeVolbook, ix, marketPda, minTargetBps, send, vaultPda, volbookPda } from "../client/index.ts";
import { base, fund, sleep, tee, waitFor } from "./lib.ts";

const t0 = Date.now();
const log = (k: string, v: unknown) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${k}`, v);
const [caller, tailer, fader, stranger] = [0, 1, 2, 3].map(() => Keypair.generate());
await Promise.all([fund(caller.publicKey, 0.15 * LAMPORTS_PER_SOL), fund(tailer.publicKey, 0.06 * LAMPORTS_PER_SOL), fund(fader.publicKey, 0.06 * LAMPORTS_PER_SOL)]);
log("funded", "3 wallets");
const [erC, erT, erF, erS] = await Promise.all([caller, tailer, fader, stranger].map(tee));
const sigs: Record<string, string> = {};

for (const w of [caller, tailer, fader]) sigs[`vault_${w === caller ? "caller" : w === tailer ? "tailer" : "fader"}`] = await send(base, [await ix.deposit(w.publicKey, BigInt(0.03 * LAMPORTS_PER_SOL)), await ix.delegateVault(w.publicKey)], [w]);
log("vaults delegated", "ok");

const id = BigInt(Date.now());
const vb = decodeVolbook((await erC.getAccountInfo(volbookPda()))!.data);
const horizonSecs = 30;
const fields = { coin: 0, side: LONG, targetBps: minTargetBps(vb, 0, horizonSecs), salt: crypto.getRandomValues(new Uint8Array(32)) };
const call = callPda(caller.publicKey, id), market = marketPda(call);
sigs.create = await send(base, [
  await ix.createCall(caller.publicKey, { id, commitment: await commitmentOf(fields), bond: BigInt(0.02 * LAMPORTS_PER_SOL), bellSecs: 45, horizonSecs, mode: 1 }),
  await ix.delegateCall(caller.publicKey, id), await ix.delegateMarket(caller.publicKey, id)], [caller]);
log("created on Solana", sigs.create);
await waitFor("market on rollup", () => erC.getAccountInfo(market));
await waitFor("call on rollup", () => erC.getAccountInfo(call));
log("on rollup", market.toBase58());
sigs.seal = await send(erC, [await ix.seal(caller.publicKey, id, fields)], [caller]);
log("sealed", sigs.seal);
sigs.crank = await send(erC, [await ix.startCrank(caller.publicKey, id, crypto.getRandomValues(new Uint8Array(32)))], [caller]);
log("crank", sigs.crank);

const anon = new Connection(TEE_RPC, "confirmed");
const peek = async (c: Connection) => { try { const a = await c.getAccountInfo(call); return a ? `READ ${a.data.length} bytes: ${JSON.stringify(decodeCall(a.data).coin)}` : "null"; } catch (e) { return `denied: ${(e as Error).message.slice(0, 140)}`; } };
const denial = { anon: await peek(anon), stranger: await peek(erS), caller: await peek(erC) };
log("read sealed call", denial);
const peekTx = async (c: Connection) => { try { const t = await c.getTransaction(sigs.seal, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }); return t ? `READ logs=${t.meta?.logMessages?.length} ixs=${JSON.stringify(t.transaction.message).length}` : "null"; } catch (e) { return `denied: ${(e as Error).message.slice(0, 140)}`; } };
log("read seal tx", { anon: await peekTx(anon), stranger: await peekTx(erS), caller: await peekTx(erC) });

for (const [n, e, w, s] of [["tail", erT, tailer, TAIL], ["fade", erF, fader, FADE]] as const) {
  const t = Date.now(); sigs[n] = await send(e, [await ix.back(w.publicKey, market, s, BigInt(0.01 * LAMPORTS_PER_SOL))], [w]); log(n, `${sigs[n]} (${Date.now() - t} ms)`);
}
let last = -1;
const settled = await waitFor("settled", async () => {
  const a = await anon.getAccountInfo(market); if (!a) return null; const mk = decodeMarket(market, a.data);
  if (mk.status !== last) { last = mk.status; log("status", { status: mk.status, ticks: mk.ticks, lockTs: mk.lockTs - mk.bellTs }); }
  return mk.status === 3 && mk;
}, 180_000);
log("settled", { outcome: OUTCOME[settled.outcome], coin: COINS[settled.revealedCoin].symbol, target: settled.revealedTargetBps, entry: Number(settled.entryPrice) / 1e8, exit: Number(settled.exitPrice) / 1e8, receipts: settled.receiptsOk, maxGap: settled.maxTickGapS, ticks: settled.ticks });
log("read after reveal", { anon: await peek(anon) });
const bal = async (w: Keypair) => (await anon.getAccountInfo(vaultPda(w.publicKey)))!.lamports;
for (const [n, e, w] of [["caller", erC, caller], ["tailer", erT, tailer], ["fader", erF, fader]] as const) {
  const b = await bal(w); sigs[`claim_${n}`] = await send(e, [await ix.claim(w.publicKey, market)], [w]); log(`claim ${n}`, (await bal(w)) - b);
}
sigs.record = await send(erC, [await ix.commitRecord(caller.publicKey, market, call)], [caller]).catch((e) => `FAILED ${e.message}`);
log("record", sigs.record);
const winner = settled.outcome === 1 ? tailer : fader, erW = settled.outcome === 1 ? erT : erF;
sigs.cashOut = await send(erW, [await ix.cashOut(winner.publicKey)], [winner]);
await waitFor("vault back on Solana", async () => (await base.getAccountInfo(vaultPda(winner.publicKey)))?.owner.toBase58().startsWith("Cz5c"), 90_000, 1000);
sigs.withdraw = await send(base, [await ix.withdraw(winner.publicKey)], [winner]);
log("withdrawn on Solana", sigs.withdraw);
writeFileSync("docs/evidence/smoke.json", JSON.stringify({ at: new Date().toISOString(), market: market.toBase58(), call: call.toBase58(), denial, sigs, outcome: OUTCOME[settled.outcome], receiptsOk: settled.receiptsOk }, null, 2));
await sleep(100);
