// One-time: create the shared volatility book, delegate it, and start its crank.
import { decodeVolbook, ix, send, volbookPda } from "../client/index.ts";
import { admin, base, tee, waitFor } from "./lib.ts";
const vb = volbookPda();
if (!(await base.getAccountInfo(vb))) console.log("init+delegate", await send(base, [await ix.initVolbook(admin.publicKey, 10), await ix.delegateVolbook(admin.publicKey)], [admin]));
const er = await tee(admin);
const info = await waitFor("volbook on rollup", () => er.getAccountInfo(vb));
if (decodeVolbook(info.data).crank.toBase58().startsWith("1111111")) {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  console.log("vol crank", await send(er, [await ix.startVolCrank(admin.publicKey, seed, 6000)], [admin]));
}
console.log(decodeVolbook((await er.getAccountInfo(vb))!.data));
