# How it was tested

All runs are against the live program on devnet and MagicBlock's devnet TEE rollup, except the price replay and the unit tests. The raw output is in [evidence](evidence).

## Reading a sealed call

`npm run attack` seals a real call and then tries to read it 26 ways: as a stranger, as the caller, through transaction history, simulation, websockets, and through a second program written to copy the account. None of them returned the coin, side, target or salt, and the call was still sealed afterwards.

Two controls show that the test can fail. The hostile program does read an ordinary public account. And after the call opens, the scanner finds the salt it had been looking for.

## Breaking the rules

`npm run rules` tries 13 moves that would help a cheat, such as sealing twice, backing after the bell, cancelling the clock, or claiming before settlement. All 13 were refused.

## Checking settled calls

`npm run verify` reads every settled call under the current rules, rebuilds its hash from the opened fields, and compares it with the one written to Solana before betting opened. On the saved run that was 24 calls: 8 hits and 16 misses, all matching. A reveal we tampered with was rejected. All 70 stakes used a price locked in the same second as the bell. The clock made 2,702 checks, and the longest gap between two was 1 second.

## The compute leak

Rollup transactions show how much compute they used. Before the fix, the spread across a call's ticks was 13 units, small enough for the up and down branches to stand apart. Guessing the direction from the mean got 7 of 10 calls.

Now `blur` burns an amount seeded by the secret salt on every tick. The median spread is 13,748 units, and the same guess got 13 of 24.

These are small samples. The second one has 5 up calls and 19 down, because the bots called down more often that night, so always saying "down" would have scored better than the leak. The result shows that this signal no longer helps. It doesn't prove that no other one exists.

## How often a fair call hits

The smallest target allowed is 0.7 times a coin's one-minute volatility, scaled to the length of the round. Over 24 hours of one-second Binance closes, a random call at that size was touched 47.9% of the time for SOL, 45.4% for BTC and 43.7% for ETH. That is close enough to even for the bet to be about the caller. At twice the volatility it was about 10%, and almost every call would have missed.

## What went wrong on the way

In the first version, a caller's bond went to the tailers on a miss, so tailing could barely lose. The half-bond penalty replaced that.

The crank first had a cancel authority, so a caller could have stopped a losing round. It now has none, and `rescue` refunds everyone if a clock ever stalls for three minutes.

The smallest target was public at first, and because it depends on the coin's volatility it hinted at the coin. It now stays in the private account until the call opens.
