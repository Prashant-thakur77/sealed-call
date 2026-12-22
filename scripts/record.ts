// Save one settled call for the offline replay: `npx tsx scripts/record.ts <market>`.
import { Connection, PublicKey } from "@solana/web3.js";
import { writeFileSync } from "node:fs";
import { TEE_RPC } from "../client/index.ts";
const a = await new Connection(TEE_RPC, "confirmed").getAccountInfo(new PublicKey(process.argv[2]));
writeFileSync("web/src/recorded.json", JSON.stringify({ address: process.argv[2], data: Buffer.from(a!.data).toString("base64") }));
