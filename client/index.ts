import { BorshAccountsCoder, type Idl, Program, AnchorProvider } from "@coral-xyz/anchor";
import BN from "bn.js";
import { Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import idlJson from "./idl.json";

export const idl = idlJson as unknown as Idl;
export const PROGRAM_ID = new PublicKey((idlJson as { address: string }).address);
export const BASE_RPC = "https://rpc.magicblock.app/devnet";
export const TEE_RPC = "https://devnet-tee.magicblock.app";
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
export const HYDRA_ID = new PublicKey("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
/** One tick about every second: the rollup produces a slot every ~10 ms. */
export const TICK_SLOTS = 100;

export type CoinId = 0 | 1 | 2;
export const COINS = [
  { id: 0, symbol: "SOL", feed: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu" },
  { id: 1, symbol: "BTC", feed: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr" },
  { id: 2, symbol: "ETH", feed: "5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG" },
] as const;
export const TAIL = 0;
export const FADE = 1;
export const LONG = 0;
export const SHORT = 1;
export const STATUS = ["Open", "Locked", "Ended", "Settled"] as const;
export const OUTCOME = ["Pending", "Call hit", "Expired", "Void"] as const;

const enc = new TextEncoder();
const u64le = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };
const u32le = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
export const pda = (seeds: Uint8Array[], program = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, program)[0];
export const callPda = (caller: PublicKey, id: bigint) => pda([enc.encode("call"), caller.toBytes(), u64le(id)]);
export const marketPda = (call: PublicKey) => pda([enc.encode("market"), call.toBytes()]);
export const vaultPda = (owner: PublicKey) => pda([enc.encode("vault"), owner.toBytes()]);
export const volbookPda = () => pda([enc.encode("volbook")]);
export const permissionPda = (account: PublicKey) => pda([enc.encode("permission:"), account.toBytes()], PERMISSION_PROGRAM_ID);
export const crankPda = (sponsor: PublicKey, seed: Uint8Array) => pda([enc.encode("crank"), sponsor.toBytes(), seed], HYDRA_ID);

export interface CallFields { coin: number; side: number; targetBps: number; salt: Uint8Array }

/** Same preimage as the program: "sealed-call:v1" | coin | side | target_bps (u32 LE) | salt. */
export async function commitmentOf(c: CallFields): Promise<Uint8Array> {
  const parts = [enc.encode("sealed-call:v1"), Uint8Array.of(c.coin), Uint8Array.of(c.side), u32le(c.targetBps), c.salt];
  const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

export interface Position { owner: PublicKey; side: number; amount: bigint; claimed: boolean }
export interface Market {
  address: PublicKey; call: PublicKey; caller: PublicKey; id: bigint; commitment: Uint8Array; mode: number;
  createdTs: number; bellTs: number; horizonSecs: number; bond: bigint; sealed: boolean; sealedTs: number; sealedSlot: number;
  minTargetBps: number; status: number; outcome: number; tailPool: bigint; fadePool: bigint; crank: PublicKey; ticks: number;
  lastTickTs: number; maxTickGapS: number; lockTs: number; lockSlot: number; endTs: number; settledTs: number; refund: boolean;
  callerCut: bigint; revealedCoin: number; revealedSide: number; revealedTargetBps: number; revealedSalt: Uint8Array;
  entryPrice: bigint; exitPrice: bigint; receiptsOk: boolean; positions: Position[];
}
const coder = new BorshAccountsCoder(idl);
const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const BIG = new Set(["id", "bond", "tail_pool", "fade_pool", "caller_cut", "entry_price", "exit_price", "last_price", "amount"]);
function norm(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (BN.isBN(v)) out[camel(k)] = BIG.has(k) ? BigInt((v as BN).toString()) : (v as BN).toNumber();
    else if (Array.isArray(v) && v.length && typeof v[0] === "number") out[camel(k)] = Uint8Array.from(v as number[]);
    else if (Array.isArray(v)) out[camel(k)] = v.map((x) => (BN.isBN(x) ? Number(x.toString()) : norm(x as Record<string, unknown>)));
    else out[camel(k)] = v;
  }
  return out;
}
export function decodeMarket(address: PublicKey, data: Uint8Array): Market {
  return { address, ...norm(coder.decode("Market", Buffer.from(data))) } as unknown as Market;
}
export function decodeCall(data: Uint8Array) {
  return norm(coder.decode("Call", Buffer.from(data))) as { caller: PublicKey; sealed: boolean; coin: number; side: number; targetBps: number; salt: Uint8Array; entryPrice: bigint; exitPrice: bigint; commitment: Uint8Array };
}
export function decodeVolbook(data: Uint8Array) {
  return norm(coder.decode("VolBook", Buffer.from(data))) as { mX10: number; samples: number; lastTs: number; lastPrice: number[]; varBps2: number[]; crank: PublicKey };
}

/** Mirrors the program: m x sigma(1 min) x sqrt(horizon minutes), in bps. */
export function minTargetBps(vb: { mX10: number; samples: number; varBps2: number[] }, coin: number, horizonSecs: number): number {
  const sigma = vb.samples >= 5 ? Math.max(1, Math.floor(Math.sqrt(vb.varBps2[coin]))) : 8;
  const root = Math.max(1, Math.floor(Math.sqrt(Math.floor((horizonSecs * 100) / 60))));
  return Math.max(5, Math.floor((vb.mX10 * sigma * root) / 100));
}

const dummy = { publicKey: PublicKey.default, signTransaction: async (t: unknown) => t, signAllTransactions: async (t: unknown) => t };
export const program = new Program(idl, new AnchorProvider(new Connection(BASE_RPC), dummy as never, {})) as Program<Idl>;
const m = () => program.methods as Record<string, (...a: unknown[]) => { accountsPartial(a: object): { remainingAccounts(r: object[]): { instruction(): Promise<TransactionInstruction> }; instruction(): Promise<TransactionInstruction> } }>;
const validatorMeta = [{ pubkey: TEE_VALIDATOR, isSigner: false, isWritable: false }];

export const ix = {
  deposit: (owner: PublicKey, lamports: bigint) => m().deposit(new BN(lamports.toString())).accountsPartial({ owner, vault: vaultPda(owner) }).instruction(),
  delegateVault: (owner: PublicKey) => m().delegateVault().accountsPartial({ owner, vault: vaultPda(owner) }).remainingAccounts(validatorMeta).instruction(),
  withdraw: (owner: PublicKey) => m().withdraw().accountsPartial({ owner, vault: vaultPda(owner) }).instruction(),
  createCall: (caller: PublicKey, a: { id: bigint; commitment: Uint8Array; bond: bigint; bellSecs: number; horizonSecs: number; mode: number }) => {
    const call = callPda(caller, a.id);
    return m().createCall({ id: new BN(a.id.toString()), commitment: Array.from(a.commitment), bond: new BN(a.bond.toString()), bellSecs: a.bellSecs, horizonSecs: a.horizonSecs, mode: a.mode })
      .accountsPartial({ caller, call, market: marketPda(call) }).instruction();
  },
  delegateCall: (caller: PublicKey, id: bigint) => m().delegateCall(new BN(id.toString())).accountsPartial({ caller, call: callPda(caller, id) }).remainingAccounts(validatorMeta).instruction(),
  delegateMarket: (caller: PublicKey, id: bigint) => { const call = callPda(caller, id); return m().delegateMarket().accountsPartial({ caller, call, market: marketPda(call) }).remainingAccounts(validatorMeta).instruction(); },
  seal: (caller: PublicKey, id: bigint, c: CallFields) => { const call = callPda(caller, id); return m().seal(c.coin, c.side, c.targetBps, Array.from(c.salt)).accountsPartial({ caller, call, market: marketPda(call), volbook: volbookPda(), permission: permissionPda(call) }).instruction(); },
  startCrank: (caller: PublicKey, id: bigint, seed: Uint8Array, slots = TICK_SLOTS) => { const market = marketPda(callPda(caller, id)); return m().startCrank(Array.from(seed), new BN(slots)).accountsPartial({ caller, market, crank: crankPda(market, seed) }).instruction(); },
  back: (owner: PublicKey, market: PublicKey, side: number, lamports: bigint) => m().back(side, new BN(lamports.toString())).accountsPartial({ owner, vault: vaultPda(owner), market }).instruction(),
  rescue: (anyone: PublicKey, market: PublicKey) => m().rescue().accountsPartial({ anyone, market }).instruction(),
  claim: (owner: PublicKey, market: PublicKey) => m().claim().accountsPartial({ owner, vault: vaultPda(owner), market }).instruction(),
  commitRecord: (payer: PublicKey, market: PublicKey, call: PublicKey) => m().commitRecord().accountsPartial({ payer, market, call }).instruction(),
  cashOut: (owner: PublicKey) => m().cashOut().accountsPartial({ owner, vault: vaultPda(owner) }).instruction(),
  initVolbook: (admin: PublicKey, mX10: number) => m().initVolbook(mX10).accountsPartial({ admin, volbook: volbookPda() }).instruction(),
  delegateVolbook: (admin: PublicKey) => m().delegateVolbook().accountsPartial({ admin, volbook: volbookPda() }).remainingAccounts(validatorMeta).instruction(),
  startVolCrank: (admin: PublicKey, seed: Uint8Array, slots: number) => m().startVolCrank(Array.from(seed), new BN(slots)).accountsPartial({ admin, volbook: volbookPda(), crank: crankPda(volbookPda(), seed) }).instruction(),
};

/** Retry a read a few times: public devnet endpoints drop connections now and then. */
export async function retry<T>(fn: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 250 * i)); }
  }
}

/** Send and confirm by polling signature status (works on both the base layer and the rollup). */
export async function send(conn: Connection, ixs: TransactionInstruction[], signers: Keypair[], timeoutMs = 45_000): Promise<string> {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await retry(() => conn.getLatestBlockhash("confirmed"))).blockhash;
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const st = (await retry(() => conn.getSignatureStatuses([sig]))).value[0];
    if (st?.err) throw new Error(`${sig}: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${sig}`);
}
