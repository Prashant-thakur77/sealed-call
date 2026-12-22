import { run, type HouseKeys } from "./bot.ts";
/** Runs once a minute and stays for most of it. */
export const handler = async () => run(JSON.parse(process.env.HOUSE_KEYS!) as HouseKeys, { seconds: 50, presenceUrl: process.env.PRESENCE_URL });
