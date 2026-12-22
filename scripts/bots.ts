// How often the house bots' calls hit, before and after the smallest target was lowered. Needs no keys.
import { Connection } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import { HOUSE } from "../client/house.ts";
import { TEE_RPC, listMarkets } from "../client/index.ts";

/** From here on the bots seal the smallest target allowed. */
const SMALLEST_SINCE = 1797904800;
/** `tune` lowered the volatility multiple from 0.7 to 0.5 here. */
const TUNED_AT = 1797908144;
const calls = (await listMarkets(new Connection(TEE_RPC, "confirmed"))).filter((m) => m.status === 3 && (m.outcome === 1 || m.outcome === 2) && m.caller.toBase58() in HOUSE);
const count = (from: number, to: number) => { const x = calls.filter((m) => m.createdTs >= from && m.createdTs < to); return { calls: x.length, hit: x.filter((m) => m.outcome === 1).length }; };
const out = { at: new Date().toISOString(), at07: count(SMALLEST_SINCE, TUNED_AT), at05: count(TUNED_AT, Infinity) };
console.log(out);
if (process.argv.includes("--save")) writeFileSync("docs/evidence/bots.json", JSON.stringify(out, null, 1));
process.exit(0);
