![Sealed Call](docs/banner.png)

# Sealed Call

**Bet on the caller, before anyone can see the call.**

[![Play it live](https://img.shields.io/badge/play-sealedcall.prashantthakur.dev-1c27d8)](https://sealedcall.prashantthakur.dev) [![Solana devnet](https://img.shields.io/badge/Solana-devnet-0a0e3a)](https://explorer.solana.com/address/Cz5cMUr8rZnkqoikqpM4uP4YicuwbSAYho4hUzofDQpL?cluster=devnet) [![MIT licence](https://img.shields.io/badge/licence-MIT-e0301c)](LICENSE)

Someone locks a crypto call (coin, direction, target) in an envelope and puts their own money on it. Everyone else has a minute to decide one thing: do I trust this person? Then the envelope opens by itself, and whoever was right takes the pool.

The call sits in a MagicBlock private rollup, where even the caller can't read it. Solana holds the money and a hash.

![An envelope on the live site runs out its clock, opens and pays the people who faded it](docs/open.gif)

| Play it | Watch it | Check it | On chain |
|---|---|---|---|
| [sealedcall.prashantthakur.dev](https://sealedcall.prashantthakur.dev) | [Video, under 3 minutes](https://youtu.be/hVN-tcAsRYQ) | [Proof page](https://sealedcall.prashantthakur.dev/proof) | [Program on Solana devnet](https://explorer.solana.com/address/Cz5cMUr8rZnkqoikqpM4uP4YicuwbSAYho4hUzofDQpL?cluster=devnet) |

**On this page:** [Try it](#try-it-in-30-seconds) · [Why seal it](#why-seal-it) · [How a round works](#how-a-round-works) · [Who gets paid](#who-gets-paid) · [The envelope game](#cracking-the-envelope) · [MagicBlock](#what-magicblock-does-here) · [Inside the program](#inside-the-program) · [Results](#what-we-measured) · [Limits](#what-it-cant-promise) · [Run it](#run-it)

## Try it in 30 seconds

1. Open [the site](https://sealedcall.prashantthakur.dev). If nothing is on the table, a house bot seals a call within about a minute.
2. Tap Tail it or Fade it. The first tap makes a throwaway wallet with free devnet SOL, so there is no extension to install.
3. Press "Try to read the sealed call" while you wait. After the bell, try to crack it, then watch it open.

You can also [seal your own call](https://sealedcall.prashantthakur.dev/seal). It takes one Solana transaction.

| Seal a call | An opened call, with its receipt |
|---|---|
| ![The form for sealing a call: coin, direction, target, time and bond](docs/shots/seal.png) | ![An opened call that missed, showing the draw and the receipt check](docs/shots/call.png) |
| **The stamp book** | **The proof page** |
| ![Points, rank and a book of ten stamps](docs/shots/stamps.png) | ![A page that rechecks settled calls in the browser](docs/shots/proof.png) |

## Why seal it

A follower always buys after the caller. In a study of about 36,000 crypto tweets from 180 influencers, the tokens they pushed were up 1.83% after one day and down 19% after three months ([HBS Working Knowledge, 2023](https://www.library.hbs.edu/working-knowledge/when-celebrity-crypto-influencers-rake-in-cash-investors-lose-big)).

Here nobody can front-run the call or copy it, because nobody can see it. All that's left to bet on is the caller's record, and that record keeps the misses too.

| | A public post | Commit, then reveal | Sealed Call |
|---|---|---|---|
| Can people copy the call before it plays out? | Yes | No | No |
| Can the caller delete or change it? | Yes | No | No |
| Can the caller see it's losing and never open it? | Yes | Yes | No, the clock opens it |
| Does everyone get the same price? | No | Depends | Yes, taken at the bell |
| Does the caller have money on it? | Not that you can tell | Depends | Always |

## How a round works

1. The caller seals a coin, a side and a target, and posts a bond. Solana stores a hash of the call.
2. For a minute, anyone can tail it (it hits) or fade it (it misses).
3. At the bell, a crank takes one price for everybody and closes betting.
4. The crank checks the price every second. If the target is touched, the call hits. If time runs out first, it misses.
5. The same crank opens the envelope and settles. The opened call must match the hash.

```mermaid
sequenceDiagram
    autonumber
    actor C as Caller
    participant S as Solana
    participant R as Private rollup
    participant K as Hydra crank
    actor P as Players
    C->>S: One transaction: hash, bond, encrypted call
    S->>R: Delegate the account and run seal
    R->>R: Check the call against its hash, then hide it
    R->>K: Start the clock (nobody can cancel it)
    P->>R: Tail or fade, no fee
    K->>R: At the bell, write down one price for everyone
    loop Every second
        K->>R: Has the target been touched?
    end
    K->>R: Open the envelope and settle
    opt The call missed and someone tailed
        R->>R: VRF draws who gets their stake back
    end
    R->>P: Pay the winners
    R->>S: Save the record, cash out
```

A round comes in three lengths:

| | Time to join | Time to hit |
|---|---|---|
| Flash | 1 minute | 1 minute |
| Short | 3 minutes | 5 minutes |
| Long | 10 minutes | 1 hour |

## Who gets paid

On a hit, the caller and the tailers split the Fade pool, after a 10% cut for the caller. On a miss, the faders split the followers' Tail stakes and half the bond.

The other half pays for a second chance. MagicBlock's VRF draws one of the people who tailed, weighted by stake, and gives them their stake back, up to a quarter of the bond. The rest goes to a house pot that funds future calls. Nobody gets more back than they put in, so a miss never pays a tailer more than a hit.

Followers can tail at most half of the caller's bond, and the second chance never costs more than the Tail room left. With those limits, a caller who fades their own call from a second wallet never comes out ahead, even if that wallet also wins the draw.

Here is one round with real sizes. The caller posts a bond of 0.30 SOL, one person tails with 0.05 and one fades with 0.20:

| | Put in | Back if it hits | Back if it misses |
|---|---|---|---|
| Caller | 0.30 | 0.474 | 0 |
| Tailer | 0.05 | 0.076 | 0.05, from the draw |
| Fader | 0.20 | 0 | 0.40 |
| House pot | | 0 | 0.10 |

The only tailer always wins the draw. With more of them, one gets their stake back and the rest lose theirs.

## Cracking the envelope

After the bell there is a second, free game: work out which call is inside before it opens.

The envelope opens the second its target is touched. So if BTC climbs past the line where a "BTC up" call would have hit, holds there for five seconds, and the envelope is still shut, it can't be "BTC up". The site crosses it out. Six suspects, sixty seconds, and a right answer is worth more the earlier you give it.

It only works because the seal is real and nobody can stop the clock. It uses nothing but public prices, and it starts after betting has closed.

Points, ranks and a book of ten stamps live in your browser. The three house callers also talk back. Their lines are picked from the call's address, so they give nothing away.

![Three suspects crossed out while the envelope is still sealed](docs/crack.png)

## What MagicBlock does here

| Piece | Job in the game | Where |
|---|---|---|
| Private Ephemeral Rollup | Holds the call in an account with no readers, so not even the caller can fetch it | [`seal`](programs/sealed-call/src/lib.rs) |
| Encrypted post-delegation actions | One Solana transaction creates the call, delegates it, seals it and starts its clock. The fields are encrypted in the browser to the enclave's key | [`seal_and_delegate`](programs/sealed-call/src/lib.rs), [`encryptTo`](client/index.ts) |
| Hydra crank | One tick a second: write down all three prices at the bell, watch the target, open, settle. It has no cancel authority | [`start_crank`, `tick`](programs/sealed-call/src/lib.rs) |
| VRF on the rollup | After a miss, draws who gets the second chance. Nobody can pick the winner, and the randomness is kept so anyone can redo the draw | [`ask_draw`, `finish_draw`](programs/sealed-call/src/lib.rs) |
| Pyth Lazer feeds on the rollup | SOL, BTC and ETH prices, and the volatility that sets the smallest target allowed | [`vol_tick`](programs/sealed-call/src/lib.rs) |
| Gasless rollup transactions | Bets confirm in well under a second and cost the player nothing | [`back`](programs/sealed-call/src/lib.rs) |
| Commit back to Solana | Writes the opened call and its record to Solana, and returns balances | [`commit_record`, `cash_out`](programs/sealed-call/src/lib.rs) |

On plain Solana the call would be public the moment it was written. With an ordinary commit and reveal, the caller could look at the price and decide not to reveal. The private rollup and the crank together remove that choice.

![One program in two places: the money and the hash on Solana, the sealed call in the private rollup](docs/architecture.png)

## Inside the program

One Anchor program runs on Solana and in the rollup: [`Cz5cMUr8rZnkqoikqpM4uP4YicuwbSAYho4hUzofDQpL`](https://explorer.solana.com/address/Cz5cMUr8rZnkqoikqpM4uP4YicuwbSAYho4hUzofDQpL?cluster=devnet).

| Account | Holds | Who can read it before the call opens |
|---|---|---|
| `Call` | Coin, side, target, salt | Nobody, not even the caller |
| `Market` | Hash, clock, pools, stakes and, once open, the call | Everyone |
| `Vault` | One player's balance | Everyone |
| `VolBook` | Each coin's recent volatility, for the smallest target | Everyone |
| `Pot` | What's left of missed bonds, for future house calls | Everyone |

The hash is made from the coin, side, target and a random 32-byte salt. While a call is sealed, nothing that depends on the coin is copied to a public account. That includes the smallest target allowed, which would hint at the coin.

<details>
<summary>The instructions, in the order a round uses them</summary>

| Instruction | Runs on | What it does |
|---|---|---|
| `deposit`, `delegate_vault` | Solana | Put play money in and move it to the rollup |
| `create_call`, `seal_and_delegate` | Solana | Post the bond and the hash, and send the encrypted call to the rollup |
| `seal` | Rollup | Make the account private, check the call against its hash and the smallest target, write it once |
| `start_crank` | Rollup | Start the clock, with no cancel authority |
| `back` | Rollup | Tail or fade |
| `tick` | Rollup, crank only | Take the price at the bell, watch the target, open and settle |
| `claim` | Rollup | Pay a winner |
| `ask_draw`, `finish_draw`, `claim_second_chance` | Rollup | Ask the VRF, take its answer, pay the person drawn |
| `rescue` | Rollup | Refund everyone if a clock has stalled for three minutes |
| `commit_record`, `cash_out` | Rollup to Solana | Save the record, bring a balance home |

</details>

## What we measured

| Question | Result | Rerun it |
|---|---|---|
| Can anyone read a sealed call? | 26 probes, 0 learned anything | `npm run attack` |
| Can anyone break the rules? | 16 of 16 attempts refused | `npm run rules` |
| Does each opened call match its hash? | 155 of 155 settled calls | `npm run verify` |
| Does everyone get the same price? | 498 stakes, every price locked within 1 second of the bell | `npm run verify` |
| Does the clock skip? | 18,464 checks, longest gap 2 seconds | `npm run verify` |
| How long does sealing take? | 1.8 seconds from sending to sealed with the clock running | [`onetx.json`](docs/evidence/onetx.json) |
| Does the compute give the call away? | 150 different calls, 1 compute total | `npm run constant` |
| How long does the draw take? | 672 ms from asking to confirmed | `npm run smoke -- --miss` |
| Can self-fading pay? | Never, in 50,000 random rounds | `npm run test:program` |

<details>
<summary>The 16 moves the program refused</summary>

| Attempt | Why it fails |
|---|---|
| Back a call before it is sealed | The call isn't sealed yet |
| Seal different fields than the hash on Solana | The call must match its hash |
| Seal someone else's call | Not your account |
| Back a call before its clock is started | The clock hasn't started |
| Seal a second time | A call is sealed once |
| Caller cancels the clock | The clock has no cancel authority |
| Tail more than half the caller's bond | Followers can tail up to half the bond |
| Caller backs their own call | The caller can't bet on their own call |
| Run the tick by hand, not from the crank | Only the crank can tick |
| Force a refund while the market is live | The clock is still running |
| Take the house pot | Only the pot's admin |
| Claim before settlement | The call is still shut |
| Ask for a second-chance draw on a live call | There is no draw on a live call |
| Answer the draw yourself instead of the VRF | Only the VRF can answer |
| Collect a second chance you were not drawn for | Someone else was drawn |
| Back after the bell | Betting has closed |

</details>

### The leak we found in our own game

We also found a leak in our own design. Transactions on the rollup are public, and so is the compute they use. Asking "is the price above the target" cost a few units more than "is it below". Our first fix burned a random amount on every tick, and it looked fine until we noticed the noise came in steps of 14. Cancelling the steps told up from down with 96% accuracy over 66 calls.

![The attack told up from down 96% of the time with noise only. After the rewrite it does no better than shuffled labels](docs/charts/leak.svg)

So we rewrote the check. It now runs the same instructions whatever the coin, side, target and price, and the noise moves one unit at a time. We download the deployed program and run 150 different sealed calls through it with the noise held still: they cost exactly the same compute. The same attack on 82 new calls gets 64%, where shuffled labels get 65%. [docs/EVAL.md](docs/EVAL.md) says what that does and doesn't show.

![The old program used 7 different amounts of compute over 150 calls. The live one uses 1](docs/charts/compute.svg)

### Is it a fair bet?

If targets were too easy, everyone would tail. If they were too hard, everyone would fade. So the program ties the smallest target to how much each coin has been moving, and we replayed a day of prices to pick the setting.

![Share of random one-minute calls that hit at each target size, for SOL, BTC and ETH](docs/charts/targets.svg)

Live rounds were harder than the replay. At our first setting, 11 of 41 house calls hit, so we lowered it. After that, 17 of 36 did.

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
npm run charts     # redraw the graphs on this page from the saved runs
npm run test:program
```

`npm run smoke`, `attack` and `rules` play real rounds on devnet. They need a funded devnet key at `keys/admin.json`.

To deploy your own copy of the program you also need Rust, Anchor 1.0 and a 4.x Solana CLI: see [scripts/deploy.sh](scripts/deploy.sh). To hide some other kind of secret until a clock opens it, start from [docs/KIT.md](docs/KIT.md).

## Layout

| Folder | What's in it |
|---|---|
| [`programs/sealed-call`](programs/sealed-call/src/lib.rs) | The Anchor program and its tests |
| [`programs/hostile-reader`](programs/hostile-reader/src/lib.rs) | A second program that tries to read a sealed call, used by `npm run attack` |
| [`client`](client/index.ts) | The TypeScript client: addresses, instructions, encryption, receipt checks |
| [`web`](web/src) | The site, in React |
| [`house`](house/bot.ts) | The three house callers and the two bots that bet against each other |
| [`worker`](worker) | The Cloudflare worker that tells the bots when someone is watching |
| [`scripts`](scripts) | The attacks, checks and graphs |
| [`docs`](docs) | How it was tested, where each figure comes from, and the saved runs |

## Licence

[MIT](LICENSE)
