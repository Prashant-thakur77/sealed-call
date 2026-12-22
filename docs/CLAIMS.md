# Where each figure comes from

`npm test` fails if a figure in the README or in EVAL.md stops matching its saved run.

| Claim | Saved run | Command |
|---|---|---|
| 26 probes, 0 learned anything | [attack.json](evidence/attack.json) | `npm run attack` |
| 16 of 16 rule-breaking moves refused | [rules.json](evidence/rules.json) | `npm run rules` |
| 94 of 94 calls match, 295 stakes, 11,196 checks, 2 seconds gap, 6 draws | [verify.json](evidence/verify.json) | `npm run verify -- --save` |
| Sealed 1.8 seconds after sending | [onetx.json](evidence/onetx.json) | saved from one run on 22 December 2026 |
| 96% over 66 calls with noise only, shuffled 66% | [sidechannel-noise.json](evidence/sidechannel-noise.json) | can't be rerun live, the old program is gone |
| 81% over 18 calls after the fix, shuffled 81% | [sidechannel-fixed.json](evidence/sidechannel-fixed.json) | `npm run sidechannel` |
| 7 compute totals before the fix, 1 after, over 150 calls | [constant-noise.json](evidence/constant-noise.json), [constant-live.json](evidence/constant-live.json) | `npm run constant` |
| 47.9%, 45.4% and 43.7% of fair calls hit | [touch.json](evidence/touch.json) | `npm run bench` |
| Draw confirmed 712 ms after asking | [smoke.json](evidence/smoke.json) | `npm run smoke -- --miss` |
| 50,000 rounds of self-fading never pay | test in [lib.rs](../programs/sealed-call/src/lib.rs) | `npm run test:program` |
| 36,000 tweets, 180 influencers, 1.83%, 19% | [HBS Working Knowledge, 7 April 2023](https://www.library.hbs.edu/working-knowledge/when-celebrity-crypto-influencers-rake-in-cash-investors-lose-big) | |
