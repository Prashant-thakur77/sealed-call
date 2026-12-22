# How it was tested

All runs are against the live program on devnet and MagicBlock's devnet TEE rollup, except the price replay and the unit tests. The raw output is in [evidence](evidence).

## Reading a sealed call

`npm run attack` seals a real call and then tries to read it 26 ways: as a stranger, as the caller, through transaction history, simulation, websockets, and through a second program written to copy the account. None of them returned the coin, side, target or salt, and the call was still sealed afterwards.

Two controls show that the test can fail. The hostile program does read an ordinary public account. And after the call opens, the scanner finds the salt it had been looking for.

## Breaking the rules

`npm run rules` tries 16 moves that would help a cheat, such as sealing twice, backing after the bell, cancelling the clock, answering the draw in place of the VRF, or claiming before settlement. All 16 were refused.

## Checking settled calls

`npm run verify` reads every settled call under the current rules, rebuilds its hash from the opened fields, and compares it with the one written to Solana before betting opened. On the saved run that was 94 calls: 28 hits and 66 misses, all matching. A reveal we tampered with was rejected. All 295 stakes used a price locked in the same second as the bell. The clock made 11,196 checks, and the longest gap between two was 2 seconds. It also redid 6 second-chance draws from their stored randomness and got the same winner each time.

## The compute leak

Rollup transactions show how much compute they used. In the first version, the price check took one branch for "up" and another for "down", a few units apart.

The first fix, `blur`, burned a random amount on every tick, seeded by the call's secret salt. That made the average useless, so we thought it was done. But the noise was a loop, and each turn of the loop cost 14 units. Divide by 14, keep the remainder, and the noise is gone. `npm run sidechannel` does this for every step size from 2 to 64, lines each call up on its own ticks before the bell, learns from the other calls and guesses this one. On 66 calls with noise only (24 up, 42 down) it told up from down with 96% balanced accuracy, at step 56. The best that shuffled labels usually manage is 66%.

The second fix removes the difference itself. Every tick reads all three price feeds, and the target check has no branch and no division. The noise now comes from the length of a hash as well, which moves the total one unit at a time.

`npm run constant` tests that directly. It downloads the program that is live on devnet, runs it in a local runtime, and gives it 150 sealed calls with the same salt and slot: every coin and side, 5 targets, 5 price moves. The old program used 7 different amounts of compute. The live one uses 1. Over 3,000 slots its noise is close to even for every step size, with a worst ratio of 1.29 where a fair die gives 1.

The live attack agrees. On 34 calls made after the fix (17 up, 17 down) it gets 71%, and shuffled labels get 74%.

This covers the ticks that watch a call, which is where the leak was. The transaction that seals a call also depends on its fields; it does the same work for each coin and adds the same noise, but we have not measured it as closely.

## How often a fair call hits

The smallest target allowed is 0.7 times a coin's one-minute volatility, scaled to the length of the round. Over 24 hours of one-second Binance closes, a random call at that size was touched 47.9% of the time for SOL, 45.4% for BTC and 43.7% for ETH. That is close enough to even for the bet to be about the caller. At twice the volatility it was about 10%, and almost every call would have missed.

## What went wrong on the way

In the first version, a caller's bond went to the tailers on a miss, so tailing could barely lose. Now half the bond goes to the faders, and one tailer is drawn for a capped share of the rest.

Early house calls used targets up to a third above the minimum. Only about a quarter of them hit, so fading was the obvious bet. The bots now use the smallest target allowed.

The crank first had a cancel authority, so a caller could have stopped a losing round. It now has none, and `rescue` refunds everyone if a clock ever stalls for three minutes.

The smallest target was public at first, and because it depends on the coin's volatility it hinted at the coin. It now stays in the private account until the call opens.
