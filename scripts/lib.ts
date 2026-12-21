import { readFileSync } from "node:fs";
import { Connection, Keypair, SystemProgram, type PublicKey } from "@solana/web3.js";
import { getAuthToken } from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import { BASE_RPC, TEE_RPC, send } from "../client/index.ts";

export const base = new Connection(BASE_RPC, "confirmed");
export const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
export const admin = load("keys/admin.json");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A connection to the private rollup, authenticated as `who`. */
export async function tee(who: Keypair): Promise<Connection> {
  const { token } = await getAuthToken(TEE_RPC, who.publicKey, async (msg) => nacl.sign.detached(msg, who.secretKey));
  return new Connection(`${TEE_RPC}?token=${token}`, { commitment: "confirmed", wsEndpoint: `${TEE_RPC.replace("https", "wss")}?token=${token}` });
}
export async function fund(to: PublicKey, lamports: number) {
  return send(base, [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: to, lamports })], [admin]);
}
export async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 60_000, every = 500): Promise<T> {
  const until = Date.now() + ms;
  while (Date.now() < until) { const v = await fn().catch(() => null); if (v) return v; await sleep(every); }
  throw new Error(`timed out: ${what}`);
}
