// Every figure in the docs must equal the one in its saved run.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
const doc = (f: string) => readFileSync(f, "utf8"), run = (n: string) => JSON.parse(doc(`docs/evidence/${n}.json`));
const n = (x: number) => x.toLocaleString("en-US");
const attack = run("attack"), rules = run("rules"), v = run("verify"), before = run("sidechannel-before"), after = run("sidechannel-after"), touch = run("touch"), one = run("onetx");
const right = (d: { guessByMean: number; calls: number }) => Math.round(d.guessByMean * d.calls);
const readme = doc("README.md"), evalDoc = doc("docs/EVAL.md"), claims = doc("docs/CLAIMS.md");
const pc = (c: string) => `${(touch.hitRateByMultiplier[c]["0.7"] * 100).toFixed(1)}%`;
test.each([
  ["probes", readme, `${attack.results.length} probes, ${attack.leaked} learned anything`],
  ["probes in eval", evalDoc, `read it ${attack.results.length} ways`],
  ["rules", readme, `${rules.rejected} of ${rules.results.length} attempts refused`],
  ["calls", readme, `${v.verified} of ${v.calls} settled calls`],
  ["hits and misses", evalDoc, `${v.calls} calls: ${v.hit} hits and ${v.missed} misses`],
  ["stakes", readme, `${v.stakesAtOnePrice} stakes`],
  ["clock", readme, `${n(v.clockChecks)} checks, longest gap ${v.longestGapS} second`],
  ["clock in eval", evalDoc, `${n(v.clockChecks)} checks`],
  ["seal time", readme, `${(one.msToClock / 1000).toFixed(1)} seconds from sending`],
  ["leak before", readme, `${right(before)} of ${before.calls} calls`],
  ["leak after", readme, `got ${right(after)} of ${after.calls}`],
  ["leak split", evalDoc, `${after.up} up calls and ${after.down} down`],
  ["spread", evalDoc, `${n(after.medianSpread)} units`],
  ["hit rates", evalDoc, `${pc("SOL")} of the time for SOL, ${pc("BTC")} for BTC and ${pc("ETH")} for ETH`],
  ["hit rates in claims", claims, `${pc("SOL")}, ${pc("BTC")} and ${pc("ETH")}`],
])("%s", (_, text, figure) => expect(text).toContain(figure));
test("the runs themselves are clean", () => { expect(attack.leaked).toBe(0); expect(attack.hostileControlWorks && attack.scannerFindsSaltAfterReveal && attack.stillSealed).toBe(true); expect(v.lockedInTheBellSecond).toBe(v.calls); expect(v.tamperedRevealRejected).toBe(true); });
test("the self-fading test still runs 50,000 rounds", () => expect(doc("programs/sealed-call/src/lib.rs")).toContain("50_000"));
