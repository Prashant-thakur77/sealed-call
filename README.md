![Sealed Call](docs/banner.png)

# Sealed Call

Bet on the caller, before anyone can see the call.

Someone locks a crypto call (coin, direction, target) in an envelope and puts their own money on it. Everyone else has a minute to decide one thing: do I trust this person? Then the envelope opens by itself and pays whoever was right.

![An envelope on the live site runs out its clock, opens and pays the people who faded it](docs/open.gif)

| Play it | Check it | On chain |
|---|---|---|
| [sealedcall.prashantthakur.dev](https://sealedcall.prashantthakur.dev) | [Proof page](https://sealedcall.prashantthakur.dev/proof) | [Program on Solana devnet](https://explorer.solana.com/address/Cz5cMUr8rZnkqoikqpM4uP4YicuwbSAYho4hUzofDQpL?cluster=devnet) |

## Try it in 30 seconds

1. Open [the site](https://sealedcall.prashantthakur.dev). If nothing is on the table, a house bot seals a call within about a minute.
2. Tap Tail it or Fade it. The first tap makes a throwaway wallet with free devnet SOL, so there is no extension to install.
3. Press "Try to read the sealed call" while you wait, then watch it open.

You can also [seal your own call](https://sealedcall.prashantthakur.dev/seal). It takes one Solana transaction.

## Why seal it

A follower always buys after the caller. In a study of about 36,000 crypto tweets from 180 influencers, the tokens they pushed were up 1.83% after one day and down 19% after three months ([HBS Working Knowledge, 2023](https://www.library.hbs.edu/working-knowledge/when-celebrity-crypto-influencers-rake-in-cash-investors-lose-big)).

Here nobody can front-run the call or copy it, because nobody can see it. All that's left to bet on is the caller's record, and that record keeps the misses too.

## How a round works

1. The caller seals a coin, a side and a target, and posts a bond. Solana stores a hash of the call.
2. For a minute, anyone can tail it (it hits) or fade it (it misses).
3. At the bell, a crank takes one price for everybody and closes betting.
4. The crank checks the price every second. If the target is touched, the call hits. If time runs out first, it misses.
5. The same crank opens the envelope and settles. The opened call must match the hash.

On a hit, the caller and the tailers split the Fade pool, after a 10% cut for the caller. On a miss, the faders split the followers' Tail stakes and half the bond, and the other half goes to a house pot that funds future calls. Followers can tail at most half of the caller's bond. With those two rules, a caller who fades their own call from a second wallet never comes out ahead.

## What MagicBlock does here

| Piece | Job in the game | Where |
|---|---|---|
| Private Ephemeral Rollup | Holds the call in an account with no readers, so not even the caller can fetch it | [`seal`](programs/sealed-call/src/lib.rs) |
| Encrypted post-delegation actions | One Solana transaction creates the call, delegates it, seals it and starts its clock. The fields are encrypted in the browser to the enclave's key | [`seal_and_delegate`](programs/sealed-call/src/lib.rs), [`encryptTo`](client/index.ts) |
| Hydra crank | One tick a second: lock the price, watch the target, open, settle. It has no cancel authority | [`start_crank`, `tick`](programs/sealed-call/src/lib.rs) |
| Pyth Lazer feeds on the rollup | SOL, BTC and ETH prices, and the volatility that sets the smallest target allowed | [`vol_tick`](programs/sealed-call/src/lib.rs) |
| Gasless rollup transactions | Bets confirm in well under a second and cost the player nothing | [`back`](programs/sealed-call/src/lib.rs) |
| Commit back to Solana | Writes the opened call and its record to Solana, and returns balances | [`commit_record`, `cash_out`](programs/sealed-call/src/lib.rs) |

On plain Solana the call would be public the moment it was written. With an ordinary commit and reveal, the caller could look at the price and decide not to reveal. The private rollup and the crank together remove that choice.

![One program in two places: the money and the hash on Solana, the sealed call in the private rollup](docs/architecture.png)

## What we measured

| Question | Result | Rerun it |
|---|---|---|
| Can anyone read a sealed call? | 26 probes, 0 learned anything | `npm run attack` |
| Can anyone break the rules? | 13 of 13 attempts refused | `npm run rules` |
| Does each opened call match its hash? | 24 of 24 settled calls | `npm run verify` |
| Does everyone get the same price? | 70 stakes, every price locked in the second of the bell | `npm run verify` |
| Does the clock skip? | 2,702 checks, longest gap 1 second | `npm run verify` |
| How long does sealing take? | 1.8 seconds from sending to sealed with the clock running | [`onetx.json`](docs/evidence/onetx.json) |
| Can self-fading pay? | Never, in 50,000 random rounds | `npm run test:program` |

We also found a leak in our own design. Transactions on the rollup are public, and so is the compute they use. Checking "is the price above the target" costs a slightly different amount from "is it below", and that gave away 7 of 10 calls. Each tick now burns a random amount of compute, seeded by the call's secret salt. The same guess then got 13 of 24. Both runs are small, and [docs/EVAL.md](docs/EVAL.md) says what they do and don't show.

Every figure on this page comes from a saved run in [docs/evidence](docs/evidence), and [docs/CLAIMS.md](docs/CLAIMS.md) says which one.

## What it can't promise

- The caller knows what they sealed and can tell people.
- Privacy depends on the rollup's secure hardware (Intel TDX), which MagicBlock runs. If that breaks, a sealed call could be read early. It still couldn't be changed, because the hash is on Solana.
- A very rich player could push a price to a target. That's why there are only three coins, and why the smallest target follows volatility.
- The program can still be upgraded by its author while it's on devnet.
- It runs on devnet with free SOL. The house bots are ours and are labelled.

## Run it

You need Node 22 or later. The site talks to the live devnet program, so there is nothing to deploy.

```bash
npm install
npm run dev        # the site, on localhost:5199
npm run verify     # recheck every settled call against Solana
npm test           # figures in the docs against the saved runs
npm run test:program
```

`npm run smoke`, `attack` and `rules` play real rounds on devnet. They need a funded devnet key at `keys/admin.json`.

To deploy your own copy of the program you also need Rust, Anchor 1.0 and a 4.x Solana CLI: see [scripts/deploy.sh](scripts/deploy.sh). To hide some other kind of secret until a clock opens it, start from [docs/KIT.md](docs/KIT.md).

## Layout

`programs/sealed-call` is the program, `client` the TypeScript client, `web` the site, `house` the bots, `worker` the Cloudflare worker that tells the bots when someone is watching, and `scripts` the checks above.
