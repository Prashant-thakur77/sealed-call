// One-time: create the shared volatility book, delegate it, and start its crank.
import { decodeVolbook, ix, potPda, send, volbookPda } from "../client/index.ts";
import { admin, base, load, tee, waitFor } from "./lib.ts";
const vb = volbookPda();
if (!(await base.getAccountInfo(vb))) console.log("init+delegate", await send(base, [await ix.initVolbook(admin.publicKey, 10), await ix.delegateVolbook(admin.publicKey)], [admin]));
const er = await tee(admin);
const info = await waitFor("volbook on rollup", () => er.getAccountInfo(vb));
if (decodeVolbook(info.data).crank.toBase58().startsWith("1111111")) {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  console.log("vol crank", await send(er, [await ix.startVolCrank(admin.publicKey, seed, 6000)], [admin]));
}
// Smallest target = 0.5 x volatility: about half of such calls hit when replayed (bench/touch.ts).
if (decodeVolbook((await er.getAccountInfo(vb))!.data).mX10 !== 5) console.log("tune", await send(er, [await ix.tune(admin.publicKey, 5)], [admin]));
console.log(decodeVolbook((await er.getAccountInfo(vb))!.data));
// The house pot, run by the house account that funds the bots.
const house = load("keys/house-fan-b.json");
if (!(await base.getAccountInfo(potPda()))) console.log("pot", await send(base, [await ix.initPot(house.publicKey), await ix.delegatePot(house.publicKey)], [house]));
await waitFor("pot on rollup", () => er.getAccountInfo(potPda()));
console.log("pot ready", potPda().toBase58());
