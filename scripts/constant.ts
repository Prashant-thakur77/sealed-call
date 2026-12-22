// Does a clock check cost the same whatever the sealed call says?
// Runs the program that is live on devnet inside a local runtime. Same salt, same slot, every coin, side, target and
// price move: the compute has to match to the unit. Then the slot moves and only the salted noise may change it.
import { writeFileSync } from "node:fs";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, Connection } from "@solana/web3.js";
import { LiteSVM } from "litesvm";
import { readFileSync } from "node:fs";
import { BASE_RPC, COINS, HYDRA_ID, PROGRAM_ID, callPda, idl, marketPda, permissionPda, potPda, program, PERMISSION_PROGRAM_ID } from "../client/index.ts";
import BN from "bn.js";

const file = process.argv.find((a) => a.endsWith(".so")), save = process.argv.find((a) => a.startsWith("--save="))?.slice(7);
const k = (s: string) => new PublicKey(s);
const ORACLE = k("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd"), MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const VAULT = k("MagicVau1t999999999999999999999999999999999"), MAGIC = k("Magic11111111111111111111111111111111111111"), IXS = k("Sysvar1nstructions1111111111111111111111111");
async function liveProgram(): Promise<Uint8Array> {
  const c = new Connection(BASE_RPC), p = (await c.getAccountInfo(PROGRAM_ID))!;
  return (await c.getAccountInfo(new PublicKey(p.data.subarray(4, 36))))!.data.subarray(45);
}
const code = file ? readFileSync(file) : await liveProgram();
const svm = new LiteSVM().withSigverify(false).withBlockhashCheck(false).withTransactionHistory(0n);
svm.addProgram(PROGRAM_ID.toBase58() as never, code);
// Stands in for the clock program: the check only looks at who called and with what.
const memo = svm.getAccount(MEMO as never) as unknown as { data: Uint8Array };
const elf = memo.data[0] === 0x7f ? memo.data : (svm.getAccount(new PublicKey(memo.data.subarray(4, 36)).toBase58() as never) as unknown as { data: Uint8Array }).data.subarray(45);
svm.addProgram(HYDRA_ID.toBase58() as never, elf);

const caller = Keypair.generate(), payer = Keypair.generate(), crank = Keypair.generate(), id = 7n;
const call = callPda(caller.publicKey, id), market = marketPda(call), zero = PublicKey.default;
const put = (address: PublicKey, owner: PublicKey, data: Uint8Array) => svm.setAccount({ address: address.toBase58(), programAddress: owner.toBase58(), data, executable: false, lamports: 1_000_000_000n, space: BigInt(data.length) } as never);
const bump = (seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[1];
const enc = new TextEncoder(), le = new Uint8Array(8); new DataView(le.buffer).setBigUint64(0, id, true);
const callBump = bump([enc.encode("call"), caller.publicKey.toBytes(), le]), marketBump = bump([enc.encode("market"), call.toBytes()]), potBump = bump([enc.encode("pot")]);
const spare = (d: Buffer, name: string) => { const size = name === "market" ? 4096 : d.length; const out = new Uint8Array(size); out.set(d); return out; };
const NOW = 1_800_000_000, salt = Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256), bn = (x: number | bigint) => new BN(x.toString());
put(payer.publicKey, SystemProgram.programId, new Uint8Array(0)); put(crank.publicKey, SystemProgram.programId, new Uint8Array(0));
put(permissionPda(call), PERMISSION_PROGRAM_ID, new Uint8Array(64)); put(VAULT, MAGIC, new Uint8Array(0)); put(PERMISSION_PROGRAM_ID, SystemProgram.programId, new Uint8Array(0)); put(MAGIC, SystemProgram.programId, new Uint8Array(0));
put(potPda(), PROGRAM_ID, await program.coder.accounts.encode("pot", { admin: payer.publicKey, total: bn(0), bump: potBump }));
const marketAt = async (status: number) => spare(await program.coder.accounts.encode("market", {
  call, caller: caller.publicKey, id: bn(id), commitment: Array(32).fill(1), mode: 1, createdTs: bn(NOW - 90), bellTs: bn(NOW - 20), horizonSecs: 60, bond: bn(2e8), sealed: true, sealedTs: bn(NOW - 85), sealedSlot: bn(1), minTargetBps: 0,
  status, outcome: 0, tailPool: bn(2e8), fadePool: bn(1e8), crank: crank.publicKey, ticks: 20, lastTickTs: bn(NOW - 1), maxTickGapS: 1, lockTs: bn(NOW - 20), lockSlot: bn(1), endTs: bn(NOW + 40), settledTs: bn(0), refund: false, callerCut: bn(0), cutPaid: false,
  revealedCoin: 0, revealedSide: 0, revealedTargetBps: 0, revealedSalt: Array(32).fill(0), entryPrice: bn(0), exitPrice: bn(0), receiptsOk: false, second: { prize: bn(0), state: 0, askedTs: bn(0), winner: zero, randomness: Array(32).fill(0) }, bellPrices: [bn(0), bn(0), bn(0)], positions: [{ owner: caller.publicKey, side: 0, amount: bn(2e8), claimed: false }], bump: marketBump,
}), "market");
const watching = await marketAt(1), atBell = await marketAt(0);
const ENTRY = [150e8, 95_000e8, 3_300e8];
function feed(coin: number, price: number) {
  const key = k(COINS[coin].feed), d = new Uint8Array(8 + 32 + 1 + 84 + 8), v = new DataView(d.buffer); let o = 40;
  d[o++] = 1; d.set(key.toBytes(), o); o += 32; v.setBigInt64(o, BigInt(Math.round(price)), true); o += 8 + 8 + 4; v.setBigInt64(o, BigInt(NOW), true); o += 8 + 8 + 8 + 8; v.setBigUint64(o, 9n, true);
  put(key, ORACLE, d);
}
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
const tickIx = new TransactionInstruction({ programId: PROGRAM_ID, data: Buffer.from(idl.instructions.find((i) => i.name === "tick")!.discriminator), keys: [meta(market, true), meta(call, true), ...COINS.map((c) => meta(k(c.feed))), meta(permissionPda(call), true), meta(PERMISSION_PROGRAM_ID), meta(VAULT, true), meta(MAGIC), meta(IXS), meta(potPda(), true)] });
const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: zero.toBase58() }).add(new TransactionInstruction({ programId: HYDRA_ID, data: Buffer.from([1]), keys: [meta(crank.publicKey, false, true)] }), tickIx);
const wire = { messageBytes: new Uint8Array(tx.serializeMessage()), signatures: { [payer.publicKey.toBase58()]: new Uint8Array(64), [crank.publicKey.toBase58()]: new Uint8Array(64) } } as never;

async function units(c: { coin: number; side: number; targetBps: number; moveBps: number }, slot: bigint, marketData = watching): Promise<number> {
  const clock = svm.getClock(); clock.slot = slot; clock.unixTimestamp = BigInt(NOW); svm.setClock(clock);
  put(market, PROGRAM_ID, marketData);
  put(call, PROGRAM_ID, await program.coder.accounts.encode("call", { caller: caller.publicKey, id: bn(id), commitment: Array(32).fill(1), sealed: true, coin: c.coin, side: c.side, targetBps: c.targetBps, salt, minTargetBps: 5, entryPrice: bn(ENTRY[c.coin]), lastPrice: bn(0), exitPrice: bn(0), bump: callBump }));
  COINS.forEach((_, i) => feed(i, ENTRY[i] * (1 + (i === c.coin ? c.moveBps : 3) / 10_000)));
  const r = svm.sendTransaction(wire) as unknown as { computeUnitsConsumed?: () => bigint; err?: () => unknown; meta?: () => { logs(): string[] } };
  if (!r.computeUnitsConsumed) throw new Error(`${r.err!()}\n${r.meta!().logs().join("\n")}`);
  return Number(r.computeUnitsConsumed());
}
const cases = [0, 1, 2].flatMap((coin) => [0, 1].flatMap((side) => [6, 9, 14, 40, 250].flatMap((targetBps) => [-5, -2, 0, 0.7, 4].map((moveBps) => ({ coin, side, targetBps, moveBps })))));
const same = []; for (const c of cases) same.push(await units(c, 5_000n));
const bell = new Set<number>(); for (const c of cases) bell.add(await units(c, 5_000n, atBell));
const counts = new Map<number, number>(); same.forEach((u) => counts.set(u, (counts.get(u) ?? 0) + 1));
const noise: number[] = []; for (let s = 0; s < 3000; s++) noise.push(await units(cases[0], 10_000n + BigInt(s)));
// How uneven is the noise once reduced by each modulus? 1 is what a fair die gives.
const uneven = Array.from({ length: 63 }, (_, i) => { const m = i + 2, h = Array(m).fill(0); noise.forEach((u) => h[u % m]++); const e = noise.length / m; return h.reduce((a, x) => a + (x - e) ** 2 / e, 0) / (m - 1); });
const worst = uneven.indexOf(Math.max(...uneven));
const out = { at: new Date().toISOString(), program: file ? "program file" : `live program ${PROGRAM_ID.toBase58()}`, cases: cases.length, differentTotals: counts.size, spread: Math.max(...same) - Math.min(...same), differentTotalsAtBell: bell.size, noiseChecks: noise.length, noiseLow: Math.min(...noise), noiseHigh: Math.max(...noise), worstModulus: worst + 2, worstUnevenness: +uneven[worst].toFixed(2), totals: same };
console.log({ ...out, totals: undefined });
if (save) writeFileSync(`docs/evidence/constant-${save}.json`, JSON.stringify(out, (key, v) => (key === "totals" ? JSON.stringify(v) : v), 1).replace(/"(\[[\d,]+\])"/, "$1") + "\n");
