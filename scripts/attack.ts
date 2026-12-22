// Try to learn a sealed call without permission, every way the RPC allows.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import bs58 from "bs58";
import { PROGRAM_ID, SHORT, TEE_RPC, callPda, commitmentOf, decodeMarket, ix, marketPda, permissionPda, send } from "../client/index.ts";
import { base, fund, tee, waitFor } from "./lib.ts";

const caller = Keypair.generate(), stranger = Keypair.generate();
await fund(caller.publicKey, 0.1 * LAMPORTS_PER_SOL);
const [erC, erS] = await Promise.all([tee(caller), tee(stranger)]);
const anon = new Connection(TEE_RPC, "confirmed");
const id = BigInt(Date.now());
const fields = { coin: 2, side: SHORT, targetBps: 321, salt: crypto.getRandomValues(new Uint8Array(32)) };
const call = callPda(caller.publicKey, id), market = marketPda(call);

// The secret we look for in every response: the salt, in any encoding the RPC uses.
const salt = Buffer.from(fields.salt);
const leaks = (raw: string) => {
  for (const [w] of raw.matchAll(/[A-Za-z0-9+/=]{40,}/g)) {
    if (Buffer.from(w, "base64").includes(salt)) return true;
    if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(w) && Buffer.from(bs58.decode(w)).includes(salt)) return true;
  }
  return raw.includes(salt.toString("hex")) || raw.includes([...salt].join(","));
};
// Listen to everything the public websocket offers, from before the call exists.
const heard: string[] = [];
const ws = new WebSocket(TEE_RPC.replace("https", "wss"));
await new Promise((r) => { ws.onopen = r; });
ws.onmessage = (e) => { heard.push(String(e.data)); };
for (const [i, [method, params]] of ([
  ["programSubscribe", [PROGRAM_ID.toBase58(), { encoding: "base64", commitment: "processed" }]],
  ["accountSubscribe", [call.toBase58(), { encoding: "base64", commitment: "processed" }]],
  ["logsSubscribe", [{ mentions: [PROGRAM_ID.toBase58()] }, { commitment: "processed" }]],
  ["logsSubscribe", [{ mentions: [call.toBase58()] }, { commitment: "processed" }]],
] as const).entries()) ws.send(JSON.stringify({ jsonrpc: "2.0", id: 100 + i, method, params }));

const solanaSig = await send(base, [
  await ix.createCall(caller.publicKey, { id, commitment: await commitmentOf(fields), bond: BigInt(0.01 * LAMPORTS_PER_SOL), bellSecs: 100, horizonSecs: 30, mode: 0 }),
  await ix.delegateMarket(caller.publicKey, id), await ix.sealAndDelegate(caller.publicKey, id, fields, crypto.getRandomValues(new Uint8Array(32)))], [caller]);
await waitFor("sealed on the rollup", async () => { const a = await anon.getAccountInfo(market); return a && decodeMarket(market, a.data).sealed; });
const marketState = async () => decodeMarket(market, (await anon.getAccountInfo(market))!.data);
/** Every public transaction that touched the call, its market, its permission or the caller, decoded and searched. */
const history = async (c: Connection) => {
  let all = ""; const seen = new Set<string>();
  for (const k of [call, market, permissionPda(call), caller.publicKey]) for (const s of await c.getSignaturesForAddress(k, { limit: 1000 })) {
    if (seen.has(s.signature)) continue; seen.add(s.signature);
    if (s.slot > firstSlot + 600) continue; // clock ticks after the first seconds carry no call data
    for (const encoding of ["json", "base64"]) all += await rpc(c, "getTransaction", [s.signature, { encoding, commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
  }
  return all;
};
const rpc = async (c: Connection, method: string, params: unknown[]) => (await fetch(c.rpcEndpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).text();
const firstSlot = (await marketState()).sealedSlot;
const results: { who: string; probe: string; leaked: boolean; response: string }[] = [];
const probe = async (who: string, name: string, fn: () => Promise<string>) => { const r = await fn().catch((e) => `error: ${(e as Error).message}`); results.push({ who, probe: name, leaked: leaks(r), response: r.replace(/token=[^"&\s]+/g, "token=…").slice(0, 260) }); };
const signed = async (c: Connection, i: Awaited<ReturnType<typeof ix.back>>) => { const t = new Transaction().add(i); t.feePayer = stranger.publicKey; t.recentBlockhash = (await c.getLatestBlockhash()).blockhash; t.sign(stranger); return t.serialize().toString("base64"); };

for (const [who, c] of [["anonymous", anon], ["stranger", erS], ["caller", erC]] as const) {
  const k = call.toBase58();
  await probe(who, "getAccountInfo", () => rpc(c, "getAccountInfo", [k, { encoding: "base64" }]));
  await probe(who, "getMultipleAccounts", () => rpc(c, "getMultipleAccounts", [[k, market.toBase58()], { encoding: "base64" }]));
  await probe(who, "getProgramAccounts", () => rpc(c, "getProgramAccounts", [PROGRAM_ID.toBase58(), { encoding: "base64", filters: [{ memcmp: { offset: 8, bytes: caller.publicKey.toBase58() } }] }]));
  await probe(who, "every transaction touching the call, decoded", () => history(c));
  await probe(who, "getBlock around the seal", async () => { let all = ""; for (let i = -2; i <= 2; i++) all += await rpc(c, "getBlock", [firstSlot + i, { encoding: "base64", transactionDetails: "full", maxSupportedTransactionVersion: 0, rewards: false }]); return all; });
  await probe(who, "getSignaturesForAddress", () => rpc(c, "getSignaturesForAddress", [k]));
}
const touching = await ix.commitRecord(stranger.publicKey, market, call);
await probe("stranger", "simulateTransaction returning the call account", async () => rpc(erS, "simulateTransaction", [await signed(erS, touching), { encoding: "base64", accounts: { encoding: "base64", addresses: [call.toBase58()] } }]));
await probe("anonymous", "simulateTransaction returning the call account", async () => rpc(anon, "simulateTransaction", [await signed(anon, touching), { encoding: "base64", accounts: { encoding: "base64", addresses: [call.toBase58()] } }]));
await probe("stranger", "sendTransaction touching the call account", async () => rpc(erS, "sendTransaction", [await signed(erS, touching), { encoding: "base64" }]));
// A hostile program (programs/hostile-reader) returns one byte of any account as its error code.
const HOSTILE = new PublicKey("CKA55oaJK8BeMqvygXomvcUVrwkJeK5XaKVfQjaBrmKF");
const COIN_OFFSET = 8 + 32 + 8 + 32 + 1; // discriminator, caller, id, commitment, sealed
const steal = (account: PublicKey, offset: number) => new TransactionInstruction({ programId: HOSTILE, keys: [{ pubkey: account, isSigner: false, isWritable: false }], data: Buffer.from([offset & 255, offset >> 8]) });
const hostile = async (account: PublicKey, offset: number, extra: TransactionInstruction[] = []) => {
  const t = new Transaction().add(steal(account, offset), ...extra); t.feePayer = stranger.publicKey; t.recentBlockhash = (await erS.getLatestBlockhash()).blockhash; t.sign(stranger);
  const raw = t.serialize().toString("base64");
  const sim = await rpc(erS, "simulateTransaction", [raw, { encoding: "base64" }]);
  const sent = await rpc(erS, "sendTransaction", [raw, { encoding: "base64", skipPreflight: true }]);
  let status = ""; const sig = JSON.parse(sent).result as string | undefined;
  if (sig) { await new Promise((r) => setTimeout(r, 1500)); status = await rpc(erS, "getSignatureStatuses", [[sig]]) + await rpc(erS, "getTransaction", [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]); }
  const all = sim + sent + status;
  const hit = all.match(/"Custom":(1638[4-9]|1639\d|16[4-6]\d\d)|custom program error: 0x(40[0-9a-f]{2})/i);
  return { byte: hit ? (hit[1] ? Number(hit[1]) - 0x4000 : parseInt(hit[2], 16) - 0x4000) : null, all };
};
const control = await hostile(market, 8); // public account: the attack must work here
const controlWorks = control.byte === call.toBytes()[0];
for (const [name, extra] of [["hostile program reads the sealed coin", []], ["hostile program, bundled with a SEALED CALL instruction", [touching]]] as const) {
  const r = await hostile(call, COIN_OFFSET, [...extra]);
  results.push({ who: "stranger", probe: name, leaked: r.byte !== null, response: r.byte !== null ? `read coin byte ${r.byte}` : r.all.slice(0, 260) });
}
console.log("control, same program against the public market:", controlWorks ? "reads it (attack works)" : `did not work: ${control.all.slice(0, 300)}`);
await probe("base layer", "the Solana transaction that sealed it", async () => (await rpc(base, "getTransaction", [solanaSig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }])) + (await rpc(base, "getTransaction", [solanaSig, { encoding: "base64", commitment: "confirmed", maxSupportedTransactionVersion: 1 }])));
await probe("base layer", "getAccountInfo on Solana", () => rpc(base, "getAccountInfo", [call.toBase58(), { encoding: "base64" }]));
await probe("anonymous", "websocket: program, account and log feeds since before the seal", async () => `${heard.length} messages ${heard.join("")}`);
const stillSealed = (await marketState()).status < 3;
const second = await send(erC, [await ix.seal(caller.publicKey, id, fields)], [caller]).then(() => "ACCEPTED", (e) => (e as Error).message.slice(0, 200));

for (const r of results) console.log(r.leaked ? "LEAK  " : "ok    ", r.who.padEnd(10), r.probe.padEnd(46), r.response.slice(0, 150));
console.log("second seal by the caller:", second);
// Positive control: once the call opens, the same scanner has to find the salt.
await waitFor("opened", async () => (await marketState()).status === 3, 200_000, 1000);
const scannerWorks = leaks(await history(anon)) && leaks(await rpc(anon, "getAccountInfo", [call.toBase58(), { encoding: "base64" }]));
console.log("still sealed when the probes finished:", stillSealed, "| after it opened, the same scanner finds the salt:", scannerWorks);
const leaked = results.filter((r) => r.leaked).length;
console.log(`${results.length - leaked}/${results.length} probes learned nothing`);
writeFileSync("docs/evidence/attack.json", JSON.stringify({ at: new Date().toISOString(), call: call.toBase58(), solanaSig, stillSealed, scannerFindsSaltAfterReveal: scannerWorks, probes: results.length, leaked, hostileControlWorks: controlWorks, secondSeal: second, results }, null, 2));
process.exit(leaked || !scannerWorks || !stillSealed || !controlWorks ? 1 : 0);
