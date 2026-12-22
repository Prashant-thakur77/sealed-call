# Where each figure comes from

`npm test` fails if a figure in the README or in EVAL.md stops matching its saved run.

| Claim | Saved run | Command |
|---|---|---|
| 26 probes, 0 learned anything | [attack.json](evidence/attack.json) | `npm run attack` |
| 13 of 13 rule-breaking moves refused | [rules.json](evidence/rules.json) | `npm run rules` |
| 24 of 24 calls match, 70 stakes, 2,702 checks, 1 second gap | [verify.json](evidence/verify.json) | `npm run verify -- --save` |
| Sealed 1.8 seconds after sending | [onetx.json](evidence/onetx.json) | saved from one run on 22 December 2026 |
| 7 of 10 before the compute fix | [sidechannel-before.json](evidence/sidechannel-before.json) | can't be rerun, the old program is gone |
| 13 of 24 after it, median spread 13,748 | [sidechannel-after.json](evidence/sidechannel-after.json) | `npm run sidechannel` |
| 47.9%, 45.4% and 43.7% of fair calls hit | [touch.json](evidence/touch.json) | `npm run bench` |
| 50,000 rounds of self-fading never pay | test in [lib.rs](../programs/sealed-call/src/lib.rs) | `npm run test:program` |
| 36,000 tweets, 180 influencers, 1.83%, 19% | [HBS Working Knowledge, 7 April 2023](https://www.library.hbs.edu/working-knowledge/when-celebrity-crypto-influencers-rake-in-cash-investors-lose-big) | |
