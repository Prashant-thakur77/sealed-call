import { readFileSync } from "node:fs";
import { run, type HouseKeys } from "./bot.ts";
const keys = Object.fromEntries(["momentum", "contrarian", "coinflip", "fan-a", "fan-b"].map((n) => [n, JSON.parse(readFileSync(`keys/house-${n}.json`, "utf8"))])) as unknown as HouseKeys;
await run(keys, { seconds: Number(process.argv[2] ?? 600), always: true });
process.exit(0);
