import { BorshAccountsCoder, type Idl, Program, AnchorProvider } from "@coral-xyz/anchor";
import BN from "bn.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { blake2b } from "@noble/hashes/blake2.js";
import { ed25519 } from "@noble/curves/ed25519.js";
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
export const potPda = () => pda([enc.encode("pot")]);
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

const fieldBytes = (c: CallFields) => { const b = new Uint8Array(38); b[0] = c.coin; b[1] = c.side; b.set(u32le(c.targetBps), 2); b.set(c.salt, 6); return b; };
/** Sealed box to an Ed25519 key: a one-time sender key, then the ciphertext. Only the enclave can open it. */
export function encryptTo(recipient: PublicKey, plaintext: Uint8Array): Uint8Array {
  const to = ed25519.utils.toMontgomery(recipient.toBytes()), eph = nacl.box.keyPair();
  const both = new Uint8Array(64); both.set(eph.publicKey); both.set(to, 32);
  const boxed = nacl.box(plaintext, blake2b(both, { dkLen: nacl.box.nonceLength }), to, eph.secretKey);
  const out = new Uint8Array(32 + boxed.length); out.set(eph.publicKey); out.set(boxed, 32); return out;
}

export interface Position { owner: PublicKey; side: number; amount: bigint; claimed: boolean }
export interface Market {
  address: PublicKey; call: PublicKey; caller: PublicKey; id: bigint; commitment: Uint8Array; mode: number;
  createdTs: number; bellTs: number; horizonSecs: number; bond: bigint; sealed: boolean; sealedTs: number; sealedSlot: number;
  minTargetBps: number; status: number; outcome: number; tailPool: bigint; fadePool: bigint; crank: PublicKey; ticks: number;
  lastTickTs: number; maxTickGapS: number; lockTs: number; lockSlot: number; endTs: number; settledTs: number; refund: boolean;
  callerCut: bigint; revealedCoin: number; revealedSide: number; revealedTargetBps: number; revealedSalt: Uint8Array;
  entryPrice: bigint; exitPrice: bigint; receiptsOk: boolean; positions: Position[];
  /** After a miss, one tailer drawn by VRF gets their stake back out of the caller's bond. */
  second: { prize: bigint; state: number; askedTs: number; winner: PublicKey; randomness: Uint8Array };
  /** SOL, BTC and ETH at the bell, times 1e8. Zero before the bell. */
  bellPrices: number[];
}
/** Steps of the second-chance draw. */
export const DRAW = { none: 0, ready: 1, asked: 2, drawn: 3, paid: 4 } as const;
const coder = new BorshAccountsCoder(idl);
const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const BIG = new Set(["id", "bond", "tail_pool", "fade_pool", "caller_cut", "entry_price", "exit_price", "last_price", "amount", "prize"]);
function norm(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (BN.isBN(v)) out[camel(k)] = BIG.has(k) ? BigInt((v as BN).toString()) : (v as BN).toNumber();
    else if (Array.isArray(v) && v.length && typeof v[0] === "number") out[camel(k)] = Uint8Array.from(v as number[]);
    else if (Array.isArray(v)) out[camel(k)] = v.map((x) => (BN.isBN(x) ? Number(x.toString()) : norm(x as Record<string, unknown>)));
    else if (v && typeof v === "object" && !(v instanceof PublicKey)) out[camel(k)] = norm(v as Record<string, unknown>);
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
/** The fingerprint inside a call account, wherever it is stored: Solana keeps it readable from the first moment. */
export const fingerprintIn = (callData: Uint8Array) => callData.subarray(48, 80);
export function decodeVolbook(data: Uint8Array) {
  return norm(coder.decode("VolBook", Buffer.from(data))) as { mX10: number; samples: number; lastTs: number; lastPrice: number[]; varBps2: number[]; crank: PublicKey };
}

/** Mirrors the program: m x sigma(1 min) x sqrt(horizon minutes), in bps. */
export function minTargetBps(vb: { mX10: number; samples: number; varBps2: number[] }, coin: number, horizonSecs: number): number {
  const sigma = vb.samples >= 5 ? Math.max(1, Math.floor(Math.sqrt(vb.varBps2[coin]))) : 8;
  const root = Math.max(1, Math.floor(Math.sqrt(Math.floor((horizonSecs * 100) / 60))));
  return Math.max(3, Math.floor((vb.mX10 * sigma * root) / 100));
}

/** Money rules, mirrored from the program (see `Pools::payout`). Amounts in lamports. */
export const CALLER_CUT_PCT = 10n;
export function payoutOf(m: Pick<Market, "bond" | "tailPool" | "fadePool" | "outcome" | "refund" | "callerCut">, p: Pick<Position, "side" | "amount">): bigint {
  if (m.refund) return p.amount;
  const hit = m.outcome === 1, tails = m.tailPool - m.bond;
  const share = (pot: bigint, of: bigint) => (of === 0n ? 0n : (p.amount * pot) / of);
  if (p.side === TAIL) return hit ? p.amount + share(m.fadePool - m.callerCut, m.tailPool) : 0n;
  return hit ? 0n : p.amount + share(tails + m.bond - m.bond / 2n, m.fadePool);
}

/** The most a second chance can pay, mirrored from the program (see `prize_of`). The person drawn never gets more than they staked. */
export function prizeOf(bond: bigint, tails: bigint): bigint { const room = bond / 2n - tails; return tails === 0n || room <= 0n ? 0n : room < bond / 4n ? room : bond / 4n; }
export const tailedBy = (positions: Position[], who: PublicKey) => positions.slice(1).filter((p) => p.side === TAIL && p.owner.equals(who)).reduce((n, p) => n + p.amount, 0n);

/** Who the randomness picks, mirrored from the program (see `drawn_tailer`), so anyone can check a draw. */
export function drawnTailer(positions: Position[], randomness: Uint8Array): PublicKey | null {
  const tailers = positions.slice(1).filter((p) => p.side === TAIL), total = tailers.reduce((n, p) => n + p.amount, 0n);
  if (!total) return null;
  let ticket = 0n; for (let i = 15; i >= 0; i--) ticket = (ticket << 8n) | BigInt(randomness[i]);
  ticket %= total;
  for (const p of tailers) { if (ticket < p.amount) return p.owner; ticket -= p.amount; }
  return null;
}

/** Byte offsets inside a Market account, for filtered and sliced listings. */
export const MARKET_STATUS_OFFSET = 162;
const POSITIONS_OFFSET = 325;
export const MARKET_DISCRIMINATOR = Uint8Array.from((idl.accounts ?? []).find((a) => a.name === "Market")!.discriminator);
export type MarketHead = Omit<Market, "positions"> & { backers?: number };
function head(address: PublicKey, data: Uint8Array): MarketHead {
  const buf = new Uint8Array(POSITIONS_OFFSET + 5 + 81 + 24);
  buf.set(data.subarray(0, POSITIONS_OFFSET));
  const { positions: _, ...rest } = decodeMarket(address, buf); // the draw sits after the positions, so it is only in a full read
  return { ...rest, backers: new DataView(data.buffer, data.byteOffset).getUint32(POSITIONS_OFFSET, true) - 1 };
}
/** Calls made before the current money rules went live (22 Dec 2026) were test runs and are left out. */
export const RULES_SINCE = 1797898088;
/** Every market on the rollup without its positions (public, no login needed). */
export async function listMarkets(conn: Connection, status?: number): Promise<MarketHead[]> {
  const filters = [{ memcmp: { offset: 0, bytes: bs58.encode(MARKET_DISCRIMINATOR) } }];
  if (status !== undefined) filters.push({ memcmp: { offset: MARKET_STATUS_OFFSET, bytes: bs58.encode([status]) } });
  const rows = await conn.getProgramAccounts(PROGRAM_ID, { filters, dataSlice: { offset: 0, length: POSITIONS_OFFSET + 4 } });
  return rows.map((r) => head(r.pubkey, r.account.data)).filter((m) => m.createdTs > RULES_SINCE).sort((a, b) => b.bellTs - a.bellTs);
}

/** Price from a Lazer feed account on the rollup. The exponent is -8 for every feed. */
export function decodePrice(data: Uint8Array): { price: number; publishTime: number } {
  const v = new DataView(data.buffer, data.byteOffset), o = data[40] === 0 ? 74 : 73; // partial verification level carries one more byte
  return { price: Number(v.getBigInt64(o, true)) / 1e8, publishTime: Number(v.getBigInt64(o + 20, true)) };
}

/** Sign in to the private rollup: sign a challenge, get a token for this wallet. */
export async function teeToken(who: PublicKey, sign: (msg: Uint8Array) => Uint8Array): Promise<string> {
  const { challenge } = await (await fetch(`${TEE_RPC}/auth/challenge?pubkey=${who.toBase58()}`)).json();
  const r = await fetch(`${TEE_RPC}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pubkey: who.toBase58(), challenge, signature: bs58.encode(sign(enc.encode(challenge))) }) });
  const { token, error } = await r.json();
  if (!token) throw new Error(`Rollup sign-in failed: ${error ?? r.status}`);
  return token;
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
  /** Moves the call into the rollup, seals it there with encrypted fields and starts its clock. */
  sealAndDelegate: (caller: PublicKey, id: bigint, c: CallFields, seed: Uint8Array, slots = TICK_SLOTS) =>
    m().sealAndDelegate(new BN(id.toString()), Buffer.from(encryptTo(TEE_VALIDATOR, fieldBytes(c))), Array.from(seed), new BN(slots)).accountsPartial({ caller, call: callPda(caller, id) }).remainingAccounts(validatorMeta).instruction(),
  startCrank: (caller: PublicKey, id: bigint, seed: Uint8Array, slots = TICK_SLOTS) => { const market = marketPda(callPda(caller, id)); return m().startCrank(Array.from(seed), new BN(slots)).accountsPartial({ caller, market, crank: crankPda(market, seed) }).instruction(); },
  back: (owner: PublicKey, market: PublicKey, side: number, lamports: bigint) => m().back(side, new BN(lamports.toString())).accountsPartial({ owner, vault: vaultPda(owner), market }).instruction(),
  rescue: (anyone: PublicKey, market: PublicKey) => m().rescue().accountsPartial({ anyone, market }).instruction(),
  claim: (owner: PublicKey, market: PublicKey) => m().claim().accountsPartial({ owner, vault: vaultPda(owner), market }).instruction(),
  askDraw: (payer: PublicKey, market: PublicKey) => m().askDraw().accountsPartial({ payer, market }).instruction(),
  claimSecondChance: (owner: PublicKey, market: PublicKey) => m().claimSecondChance().accountsPartial({ owner, vault: vaultPda(owner), market, pot: potPda() }).instruction(),
  commitRecord: (payer: PublicKey, market: PublicKey, call: PublicKey) => m().commitRecord().accountsPartial({ payer, market, call }).instruction(),
  cashOut: (owner: PublicKey) => m().cashOut().accountsPartial({ owner, vault: vaultPda(owner) }).instruction(),
  initVolbook: (admin: PublicKey, mX10: number) => m().initVolbook(mX10).accountsPartial({ admin, volbook: volbookPda() }).instruction(),
  delegateVolbook: (admin: PublicKey) => m().delegateVolbook().accountsPartial({ admin, volbook: volbookPda() }).remainingAccounts(validatorMeta).instruction(),
  initPot: (admin: PublicKey) => m().initPot().accountsPartial({ admin, pot: potPda() }).instruction(),
  delegatePot: (admin: PublicKey) => m().delegatePot().accountsPartial({ admin, pot: potPda() }).remainingAccounts(validatorMeta).instruction(),
  drawPot: (admin: PublicKey) => m().drawPot().accountsPartial({ admin, pot: potPda(), vault: vaultPda(admin) }).instruction(),
  tune: (admin: PublicKey, mX10: number) => m().tune(mX10).accountsPartial({ admin, volbook: volbookPda() }).instruction(),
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
