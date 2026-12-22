import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { useSyncExternalStore } from "react";
import {
  BASE_RPC, COINS, DRAW, MARKET_DISCRIMINATOR, TAIL, PROGRAM_ID, TEE_RPC, callPda, commitmentOf, decodeMarket, decodePrice, decodeVolbook, fingerprintIn, ix, listMarkets, marketPda,
  send, teeToken, vaultPda, volbookPda, type CallFields, type Market, type MarketHead,
} from "../../client/index.ts";
import { HOUSE } from "../../client/house.ts";

export const sol = (l: bigint | number, d = 3) => (Number(l) / LAMPORTS_PER_SOL).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: 2 });
export const lamports = (s: number) => BigInt(Math.round(s * LAMPORTS_PER_SOL));
export const shortKey = (k: PublicKey | string) => { const s = k.toString(); return `${s.slice(0, 4)}…${s.slice(-4)}`; };
export const explorer = (kind: "tx" | "address", id: string, where: "solana" | "rollup" = "solana") =>
  `https://explorer.solana.com/${kind}/${id}?cluster=${where === "solana" ? "devnet" : `custom&customUrl=${encodeURIComponent(TEE_RPC)}`}`;

export const base = new Connection(BASE_RPC, "confirmed");
export const pub = new Connection(TEE_RPC, { commitment: "confirmed", wsEndpoint: TEE_RPC.replace("https", "wss") });

// ---------------------------------------------------------------- burner wallet
const KEY = "sealed-call:burner";
export const me: Keypair = (() => {
  try { const s = localStorage.getItem(KEY); if (s) return Keypair.fromSecretKey(bs58.decode(s)); } catch { /* fall through to a new one */ }
  const k = Keypair.generate();
  try { localStorage.setItem(KEY, bs58.encode(k.secretKey)); } catch { /* private mode: the wallet lasts for this tab */ }
  return k;
})();
export const secretKey = () => bs58.encode(me.secretKey);
let mine: Promise<Connection> | null = null;
/** A connection signed in as this wallet. */
export function rollup(): Promise<Connection> {
  mine ??= teeToken(me.publicKey, (m) => nacl.sign.detached(m, me.secretKey)).then((t) => new Connection(`${TEE_RPC}?token=${t}`, "confirmed"));
  mine.catch(() => { mine = null; });
  return mine;
}
export const nameOf = (k: PublicKey | string) => { const s = k.toString(); return s === me.publicKey.toBase58() ? "You" : HOUSE[s]?.name ?? shortKey(s); };
export const isHouse = (k: PublicKey | string) => k.toString() in HOUSE;

// ----------------------------------------------------------------------- store
export interface Sample { t: number; p: [number, number, number] }
export interface State {
  heads: Map<string, MarketHead>; full: Map<string, Market>; prices: [number, number, number]; history: Sample[];
  vol: ReturnType<typeof decodeVolbook> | null; vault: bigint | null; vaultOnRollup: boolean; wallet: bigint; clockSkew: number; online: boolean; loaded: boolean;
}
let state: State = { heads: new Map(), full: new Map(), prices: [0, 0, 0], history: [], vol: null, vault: null, vaultOnRollup: false, wallet: 0n, clockSkew: 0, online: true, loaded: false };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useChain = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
export const snapshot = () => state;
export const now = () => Date.now() / 1000 + state.clockSkew;

function putMarket(m: Market) {
  const k = m.address.toBase58();
  const { positions, ...rest } = m;
  const full = new Map(state.full).set(k, m), heads = new Map(state.heads).set(k, { ...rest, backers: positions.length - 1 });
  set({ full, heads });
}
export async function loadMarket(address: string) {
  let key: PublicKey; try { key = new PublicKey(address); } catch { return false; }
  const a = await pub.getAccountInfo(key);
  if (!a) return false;
  try { putMarket(decodeMarket(key, a.data)); return true; } catch { return false; }
}
export async function refreshList() {
  try {
    const list = await listMarkets(pub);
    const heads = new Map(list.map((m) => [m.address.toBase58(), m] as const));
    set({ heads, loaded: true, online: true });
    await Promise.all(list.filter((m) => m.status < 3 && m.bellTs + m.horizonSecs > now() - 60 && !state.full.has(m.address.toBase58())).map((m) => loadMarket(m.address.toBase58())));
  } catch { set({ online: false, loaded: true }); }
}
export async function refreshMoney() {
  try {
    const v = vaultPda(me.publicKey);
    const [wallet, onRollup] = await Promise.all([base.getBalance(me.publicKey), pub.getAccountInfo(v)]);
    const delegated = !!onRollup && onRollup.owner.equals(PROGRAM_ID) && (await base.getAccountInfo(v))?.owner.equals(PROGRAM_ID) === false;
    set({ wallet: BigInt(wallet), vaultOnRollup: delegated, vault: delegated ? spendable(onRollup!.lamports) : null });
  } catch { /* keep the last known balance */ }
}
const VAULT_RENT = 1_176_240; // upper bound for a 41-byte account; the program checks the real rent
const spendable = (l: number) => BigInt(Math.max(0, l - VAULT_RENT));

export const refreshVol = () => pub.getAccountInfo(volbookPda()).then((a) => a && set({ vol: decodeVolbook(a.data) })).catch(() => {});
let started = false;
export function start() {
  if (started) return; started = true;
  const clock = new PublicKey("SysvarC1ock11111111111111111111111111111111");
  pub.getAccountInfo(clock).then((a) => { if (a) set({ clockSkew: Number(new DataView(a.data.buffer, a.data.byteOffset).getBigInt64(32, true)) + 0.5 - Date.now() / 1000 }); }).catch(() => {});
  refreshList(); refreshMoney();
  setInterval(refreshList, 20_000);
  refreshVol(); setInterval(refreshVol, 30_000);
  setInterval(collectAll, 2500);
  pub.onProgramAccountChange(PROGRAM_ID, ({ accountId, accountInfo }) => { try { putMarket(decodeMarket(accountId, accountInfo.data)); } catch { /* not a market */ } },
    { commitment: "confirmed", filters: [{ memcmp: { offset: 0, bytes: bs58.encode(MARKET_DISCRIMINATOR) } }] });
  pub.onAccountChange(vaultPda(me.publicKey), (a) => { if (state.vaultOnRollup) set({ vault: spendable(a.lamports) }); });
  const prices: [number, number, number] = [0, 0, 0];
  COINS.forEach((c, i) => {
    const key = new PublicKey(c.feed);
    pub.getAccountInfo(key).then((a) => { if (a && !prices[i]) prices[i] = decodePrice(a.data).price; }).catch(() => {});
    pub.onAccountChange(key, (a) => { prices[i] = decodePrice(a.data).price; });
  });
  setInterval(() => { if (prices.every(Boolean)) set({ prices: [...prices], history: [...state.history.slice(-3600), { t: now(), p: [...prices] }] }); }, 1000);
  // Tells the house bots someone is watching, so the next call opens sooner. Sends no data about you.
  const ping = () => { if (document.visibilityState === "visible") fetch("/api/here", { method: "POST" }).catch(() => {}); };
  ping(); setInterval(ping, 60_000);
}

// --------------------------------------------------------------------- actions
const until = async (what: string, f: () => Promise<unknown>, ms = 45_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await f().catch(() => false)) return; await new Promise((r) => setTimeout(r, 400)); }
  throw new Error(`${what} took too long. The devnet may be busy; try again.`);
};
export type Step = (label: string) => void;

export async function getPlayMoney(step: Step) {
  let bal = await base.getBalance(me.publicKey);
  if (bal < 0.7 * LAMPORTS_PER_SOL) {
    step("Asking the devnet faucet for 1 SOL");
    try { await base.requestAirdrop(me.publicKey, LAMPORTS_PER_SOL); }
    catch { if (bal < 0.1 * LAMPORTS_PER_SOL) throw new Error(`The devnet faucet refused. Send devnet SOL to ${me.publicKey.toBase58()} from faucet.solana.com, then try again.`); }
    await until("The faucet", async () => (bal = await base.getBalance(me.publicKey)) >= 0.1 * LAMPORTS_PER_SOL);
  }
  const v = vaultPda(me.publicKey), info = await base.getAccountInfo(v);
  if (!info || info.owner.equals(PROGRAM_ID)) {
    step("Moving your balance into the private rollup");
    const amount = BigInt(Math.floor(Math.min(0.5 * LAMPORTS_PER_SOL, bal * 0.6)));
    await send(base, [await ix.deposit(me.publicKey, amount), await ix.delegateVault(me.publicKey)], [me]);
  }
  await until("Moving your balance", async () => (await pub.getAccountInfo(v))?.owner.equals(PROGRAM_ID));
  await refreshMoney();
}

const BETS = `sealed-call:bets:${me.publicKey.toBase58()}`;
/** Calls this browser has bet on, newest first. The bets themselves are on the rollup. */
export const myBets = (): string[] => { try { return JSON.parse(localStorage.getItem(BETS) ?? "[]"); } catch { return []; } };
let betSet: Set<string> | null = null;
const bets = () => (betSet ??= new Set(myBets()));

export async function back(market: PublicKey, side: number, amount: bigint) {
  const t = performance.now();
  const sig = await send(await rollup(), [await ix.back(me.publicKey, market, side, amount)], [me]);
  bets().add(market.toBase58());
  try { localStorage.setItem(BETS, JSON.stringify([...new Set([market.toBase58(), ...myBets()])].slice(0, 60))); } catch { /* not essential */ }
  return { sig, ms: Math.round(performance.now() - t) };
}
const paying = new Set<string>(), finished = new Set<string>();
/** Collects what this wallet is owed on every settled call it was in, whatever page is open, and asks for the draw if nobody has. */
async function collectAll() {
  for (const [k, head] of state.heads) {
    if (head.status !== 3 || finished.has(k) || paying.has(k) || !(head.caller.equals(me.publicKey) || bets().has(k))) continue;
    paying.add(k);
    collect(k).catch(() => { /* tried again on the next round */ }).finally(() => paying.delete(k));
  }
}
async function collect(k: string) {
  let m = state.full.get(k);
  if (m?.status !== 3) { await loadMarket(k); m = state.full.get(k); }
  if (m?.status !== 3) return;
  const mine = m.positions.filter((p) => p.owner.equals(me.publicKey)), draw = m.second, tailed = !m.caller.equals(me.publicKey) && mine.some((p) => p.side === TAIL);
  const owed = mine.some((p) => !p.claimed), drawn = draw.state === DRAW.drawn && draw.winner.equals(me.publicKey);
  if (owed) await claim(m.address);
  if (drawn) await claimSecondChance(m.address);
  // The house bots usually ask for the draw. If nobody has after a few seconds, a tailer's browser does.
  if (tailed && ((draw.state === DRAW.ready && now() - m.settledTs > 9) || (draw.state === DRAW.asked && now() - draw.askedTs > 62))) await askDraw(m.address);
  if (owed || drawn) { await loadMarket(k); await refreshMoney(); }
  else if (!tailed || draw.state === DRAW.none || draw.state >= DRAW.drawn) finished.add(k);
}
/** Winnings land in this wallet's balance on the rollup, so make sure there is one first. */
export const claim = async (market: PublicKey) => { if (!state.vaultOnRollup) await getPlayMoney(() => {}); return send(await rollup(), [await ix.claim(me.publicKey, market)], [me]); };
export const askDraw = async (market: PublicKey) => send(await rollup(), [await ix.askDraw(me.publicKey, market)], [me]);
export const claimSecondChance = async (market: PublicKey) => { if (!state.vaultOnRollup) await getPlayMoney(() => {}); return send(await rollup(), [await ix.claimSecondChance(me.publicKey, market)], [me]); };
export const saveToSolana = async (m: MarketHead) => send(await rollup(), [await ix.commitRecord(me.publicKey, m.address, m.call)], [me]);
export const rescue = async (market: PublicKey) => send(await rollup(), [await ix.rescue(me.publicKey, market)], [me]);

export interface NewCall { coin: number; side: number; targetBps: number; bond: bigint; bellSecs: number; horizonSecs: number; mode: number }
export async function sealCall(c: NewCall, step: Step): Promise<string> {
  const fields: CallFields = { ...c, salt: crypto.getRandomValues(new Uint8Array(32)) };
  const id = BigInt(Date.now()), call = callPda(me.publicKey, id), market = marketPda(call);
  if (state.wallet < c.bond + lamports(0.05)) { step("Asking the devnet faucet for 1 SOL"); await base.requestAirdrop(me.publicKey, LAMPORTS_PER_SOL).catch(() => {}); await until("The faucet", async () => BigInt(await base.getBalance(me.publicKey)) >= c.bond + lamports(0.03)); }
  step("Encrypting your call to the rollup's enclave");
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const ixs = [
    await ix.createCall(me.publicKey, { ...c, id, commitment: await commitmentOf(fields) }),
    await ix.delegateMarket(me.publicKey, id), await ix.sealAndDelegate(me.publicKey, id, fields, seed),
  ];
  step("Signing once, on Solana");
  const create = await send(base, ixs, [me]);
  step("Sealed inside the rollup. After this, not even you can read it back");
  let ready = false;
  await until("Sealing", async () => { await loadMarket(market.toBase58()); const m = state.full.get(market.toBase58()); return (ready = !!m?.sealed && !m.crank.equals(PublicKey.default)); }, 20_000)
    .catch(() => { throw new Error("The rollup didn't accept this call, so nobody can bet on it. Your bond comes back from the call's page a few minutes after its bell."); });
  if (!ready) return market.toBase58();
  remember(market.toBase58(), { coin: c.coin, side: c.side, targetBps: c.targetBps, create });
  // Open a balance on the rollup in the background, ready for the winnings.
  if (!state.vaultOnRollup) getPlayMoney(() => {}).catch(() => {}); else refreshMoney();
  return market.toBase58();
}
export interface MyCall { coin: number; side: number; targetBps: number; create: string }
const remember = (market: string, c: MyCall) => { try { localStorage.setItem(`sealed-call:${market}`, JSON.stringify(c)); } catch { /* not essential */ } };
export const recall = (market: string): MyCall | null => { try { return JSON.parse(localStorage.getItem(`sealed-call:${market}`) ?? "null"); } catch { return null; } };

export async function cashOut(step: Step) {
  const v = vaultPda(me.publicKey), conn = await rollup();
  step("Settling your balance to Solana");
  await send(conn, [await ix.cashOut(me.publicKey)], [me]);
  await until("Settling to Solana", async () => (await base.getAccountInfo(v))?.owner.equals(PROGRAM_ID), 90_000);
  step("Paying your wallet");
  const sig = await send(base, [await ix.withdraw(me.publicKey)], [me]);
  await refreshMoney();
  return sig;
}
export async function sendOut(to: string) {
  const bal = await base.getBalance(me.publicKey);
  return send(base, [SystemProgram.transfer({ fromPubkey: me.publicKey, toPubkey: new PublicKey(to), lamports: bal - 5000 })], [me]);
}

/** Ask the rollup and Solana for the sealed call, exactly as a snoop would, and return the raw answers. */
export async function tryToRead(call: PublicKey) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [call.toBase58(), { encoding: "base64", commitment: "confirmed" }] });
  const ask = async (url: string) => (await (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body })).json());
  const signedIn = (await rollup()).rpcEndpoint;
  const [rollupRaw, mineRaw, solanaRaw] = await Promise.all([ask(TEE_RPC), ask(signedIn), ask(BASE_RPC)]);
  let commitment = "", readable = false;
  try { const d = Uint8Array.from(atob(solanaRaw.result.value.data[0]), (x) => x.charCodeAt(0)); commitment = hex(fingerprintIn(d)); readable = d[80] === 1; } catch { /* account not found on Solana */ }
  const show = (r: { result?: { value: unknown } }) => JSON.stringify(r.result ? { value: r.result.value } : r).slice(0, 160);
  return { request: `getAccountInfo("${call.toBase58()}")`, rollup: show(rollupRaw), mine: show(mineRaw), hidden: rollupRaw.result?.value === null && mineRaw.result?.value === null, commitment, solanaHasCall: readable };
}
export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Recompute the fingerprint from the opened call and compare it with the one Solana has held since the start. */
export async function checkReceipt(m: MarketHead) {
  const computed = hex(await commitmentOf({ coin: m.revealedCoin, side: m.revealedSide, targetBps: m.revealedTargetBps, salt: m.revealedSalt }));
  const onSolana = await base.getAccountInfo(m.call);
  const stored = onSolana ? hex(fingerprintIn(onSolana.data)) : null;
  return { computed, stored, ok: computed === stored && computed === hex(m.commitment) };
}
