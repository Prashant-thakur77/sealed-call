// Tries to break the rules of a live call. Every attempt here must be rejected by the program.
import { Keypair, LAMPORTS_PER_SOL, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import { COINS, FADE, HYDRA_ID, SHORT, TAIL, callPda, commitmentOf, decodeMarket, decodeVolbook, idl, ix, marketPda, minTargetBps, potPda, program, send, volbookPda } from "../client/index.ts";
import { base, fund, tee, waitFor, sleep } from "./lib.ts";

const SOL = LAMPORTS_PER_SOL;
const [caller, fan] = [Keypair.generate(), Keypair.generate()];
await Promise.all([fund(caller.publicKey, 0.12 * SOL), fund(fan.publicKey, 0.12 * SOL)]);
const [erC, erF] = await Promise.all([tee(caller), tee(fan)]);
await Promise.all([caller, fan].map(async (w) => send(base, [await ix.deposit(w.publicKey, BigInt(0.05 * SOL)), await ix.delegateVault(w.publicKey)], [w])));

const id = BigInt(Date.now()), call = callPda(caller.publicKey, id), market = marketPda(call), bond = BigInt(0.02 * SOL);
const vb = decodeVolbook((await erC.getAccountInfo(volbookPda()))!.data);
const min = minTargetBps(vb, 2, 30);
const good = { coin: 2, side: SHORT, targetBps: min, salt: crypto.getRandomValues(new Uint8Array(32)) };
await send(base, [await ix.createCall(caller.publicKey, { id, commitment: await commitmentOf(good), bond, bellSecs: 40, horizonSecs: 30, mode: 1 }), await ix.delegateCall(caller.publicKey, id), await ix.delegateMarket(caller.publicKey, id)], [caller]);
await waitFor("market on rollup", () => erC.getAccountInfo(market));

const codes = Object.fromEntries((idl.errors ?? []).map((e) => [e.code, e.name]));
const results: { attempt: string; rejected: boolean; reason: string }[] = [];
const attempt = async (name: string, f: () => Promise<unknown>) => {
  try { await f(); results.push({ attempt: name, rejected: false, reason: "accepted" }); }
  catch (e) {
    const m = String((e as Error).message), code = m.match(/custom program error: 0x([0-9a-f]+)/i)?.[1] ?? m.match(/"Custom":(\d+)/)?.[1];
    const n = code ? (m.includes("0x") ? parseInt(code, 16) : Number(code)) : null;
    results.push({ attempt: name, rejected: true, reason: (n !== null && codes[n]) || (n !== null ? `error ${n}` : m.slice(0, 120)) });
  }
  const r = results.at(-1)!; console.log(r.rejected ? "rejected" : "ACCEPTED", "|", name, "|", r.reason);
};
const stake = (side: number, sol: number) => async () => send(erF, [await ix.back(fan.publicKey, market, side, BigInt(Math.round(sol * SOL)))], [fan]);

await attempt("back a call before it is sealed", stake(FADE, 0.005));
await attempt("seal different fields than the hash on Solana", async () => send(erC, [await ix.seal(caller.publicKey, id, { ...good, targetBps: min + 50 })], [caller]));
await attempt("seal someone else's call", async () => { const i = await ix.seal(caller.publicKey, id, good); i.keys[0].pubkey = fan.publicKey; return send(erF, [i], [fan]); });
await send(erC, [await ix.seal(caller.publicKey, id, good)], [caller]);
await attempt("back a call before its clock is started", stake(FADE, 0.005));
const seed = crypto.getRandomValues(new Uint8Array(32));
await send(erC, [await ix.startCrank(caller.publicKey, id, seed)], [caller]);
const crank = decodeMarket(market, (await erC.getAccountInfo(market))!.data).crank;
await attempt("seal a second time", async () => send(erC, [await ix.seal(caller.publicKey, id, good)], [caller]));
await attempt("caller cancels the clock", () => send(erC, [new TransactionInstruction({ programId: HYDRA_ID, keys: [{ pubkey: caller.publicKey, isSigner: true, isWritable: true }, { pubkey: crank, isSigner: false, isWritable: true }, { pubkey: caller.publicKey, isSigner: false, isWritable: true }, { pubkey: new PublicKey("MagicVau1t999999999999999999999999999999999"), isSigner: false, isWritable: true }, { pubkey: new PublicKey("Magic11111111111111111111111111111111111111"), isSigner: false, isWritable: false }], data: Buffer.from([2]) })], [caller]));
await attempt("tail more than half the caller's bond", stake(TAIL, 0.011));
await attempt("caller backs their own call", async () => send(erC, [await ix.back(caller.publicKey, market, FADE, BigInt(0.005 * SOL))], [caller]));
await attempt("run the tick by hand, not from the crank", async () => {
  const feeds = COINS.map((c) => new PublicKey(c.feed));
  const i = await (program.methods as any).tick().accountsPartial({ market, call, feedSol: feeds[0], feedBtc: feeds[1], feedEth: feeds[2], pot: potPda() }).instruction();
  return send(erF, [i], [fan]);
});
await attempt("force a refund while the market is live", async () => send(erF, [await ix.rescue(fan.publicKey, market)], [fan]));
await attempt("take the house pot", async () => send(erF, [await ix.drawPot(fan.publicKey)], [fan]));
await attempt("claim before settlement", async () => send(erF, [await ix.claim(fan.publicKey, market)], [fan]));
await attempt("ask for a second-chance draw on a live call", async () => send(erF, [await ix.askDraw(fan.publicKey, market)], [fan]));
await attempt("answer the draw yourself instead of the VRF", async () => {
  const i = await (program.methods as any).finishDraw(Array(32).fill(7)).accountsPartial({ market }).instruction();
  i.keys.find((k: { pubkey: PublicKey; isSigner: boolean }) => k.isSigner)!.pubkey = fan.publicKey; return send(erF, [i], [fan]);
});
await attempt("collect a second chance you were not drawn for", async () => send(erF, [await ix.claimSecondChance(fan.publicKey, market)], [fan]));
await send(erF, [await ix.back(fan.publicKey, market, TAIL, BigInt(0.01 * SOL))], [fan]);
console.log("accepted | tail exactly half the caller's bond (allowed)");
await waitFor("bell", async () => decodeMarket(market, (await erF.getAccountInfo(market))!.data).status >= 1, 90_000);
await attempt("back after the bell", stake(FADE, 0.005));
const bad = results.filter((r) => !r.rejected).length;
console.log(`${results.length - bad}/${results.length} rejected`);
writeFileSync("docs/evidence/rules.json", JSON.stringify({ at: new Date().toISOString(), market: market.toBase58(), attempts: results.length, rejected: results.length - bad, results }, null, 2));
await sleep(100); process.exit(bad ? 1 : 0);
