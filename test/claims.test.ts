// Every figure in the docs must equal the one in its saved run.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
const doc = (f: string) => readFileSync(f, "utf8"), run = (n: string) => JSON.parse(doc(`docs/evidence/${n}.json`));
const n = (x: number) => x.toLocaleString("en-US");
const attack = run("attack"), rules = run("rules"), v = run("verify"), noise = run("sidechannel-noise"), fixed = run("sidechannel-fixed"), was = run("constant-noise"), is = run("constant-live"), touch = run("touch"), one = run("onetx"), smoke = run("smoke"), bots = run("bots");
const p100 = (x: number) => `${Math.round(x * 100)}%`;
const readme = doc("README.md"), evalDoc = doc("docs/EVAL.md"), claims = doc("docs/CLAIMS.md");
const pc = (c: string, m = "0.7") => `${(touch.hitRateByMultiplier[c][m] * 100).toFixed(1)}%`;
test.each([
  ["probes", readme, `${attack.results.length} probes, ${attack.leaked} learned anything`],
  ["probes in eval", evalDoc, `read it ${attack.results.length} ways`],
  ["rules", readme, `${rules.rejected} of ${rules.results.length} attempts refused`],
  ["calls", readme, `${v.verified} of ${v.calls} settled calls`],
  ["hits and misses", evalDoc, `${v.calls} calls: ${v.hit} hits and ${v.missed} misses`],
  ["stakes", readme, `${v.stakesAtOnePrice} stakes`],
  ["clock", readme, `${n(v.clockChecks)} checks, longest gap ${v.longestGapS} second`],
  ["draw time", readme, `${smoke.secondChance.msToDrawn} ms from asking to confirmed`],
  ["draws in eval", evalDoc, `redid ${v.drawsChecked} second-chance draws`],
  ["clock in eval", evalDoc, `${n(v.clockChecks)} checks`],
  ["seal time", readme, `${(one.msToClock / 1000).toFixed(1)} seconds from sending`],
  ["leak with noise only", readme, `${p100(noise.bestGuess)} accuracy over ${noise.calls} calls`],
  ["leak in eval", evalDoc, `${noise.calls} calls with noise only (${noise.up} up, ${noise.down} down) it told up from down with ${p100(noise.bestGuess)} balanced accuracy, at step ${noise.bestModulus}`],
  ["shuffled labels in eval", evalDoc, `usually manage is ${p100(noise.shuffledMedian)}`],
  ["attack after the fix", readme, `on ${fixed.calls} new calls gets ${p100(fixed.bestGuess)}, where shuffled labels get ${p100(fixed.shuffledMedian)}`],
  ["attack after the fix in eval", evalDoc, `On ${fixed.calls} calls made after the fix (${fixed.up} up, ${fixed.down} down) it gets ${p100(fixed.bestGuess)}, and shuffled labels get ${p100(fixed.shuffledMedian)}`],
  ["compute totals", readme, `${is.cases} different calls, ${is.differentTotals} compute total`],
  ["compute totals in eval", evalDoc, `The old program used ${was.differentTotals} different amounts of compute. The live one uses ${is.differentTotals}.`],
  ["hit rates at 0.5", evalDoc, `${pc("SOL", "0.5")}, ${pc("BTC", "0.5")} and ${pc("ETH", "0.5")}`],
  ["house bots", evalDoc, `only ${bots.at07.hit} of ${bots.at07.calls} calls hit`],
  ["house bots after the change", evalDoc, `${bots.at05.hit} of ${bots.at05.calls} have hit`],
  ["noise in eval", evalDoc, `a worst ratio of ${is.worstUnevenness}`],
  ["hit rates", evalDoc, `${pc("SOL")} of the time for SOL, ${pc("BTC")} for BTC and ${pc("ETH")} for ETH`],
  ["hit rates in claims", claims, `${pc("SOL")}, ${pc("BTC")} and ${pc("ETH")}`],
])("%s", (_, text, figure) => expect(text).toContain(figure));
test("the runs themselves are clean", () => { expect(attack.leaked).toBe(0); expect(attack.hostileControlWorks && attack.scannerFindsSaltAfterReveal && attack.stillSealed).toBe(true); expect(v.bellToLockMaxS).toBeLessThanOrEqual(1); expect(v.tamperedRevealRejected).toBe(true); });
test("the self-fading test still runs 50,000 rounds", () => expect(doc("programs/sealed-call/src/lib.rs")).toContain("50_000"));
