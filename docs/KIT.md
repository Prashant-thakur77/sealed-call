# Seal anything until a clock opens it

The game is one use of a small pattern: put a secret in an account nobody can read, and let a crank you can't cancel open it later. It would also fit sealed bids, a quiz answer, a move in a turn-based game or a prediction you want to prove you made.

## The five steps

1. Hash the secret with a 32-byte random salt and store the hash in a normal Solana account. See `commitment_of` in [lib.rs](../programs/sealed-call/src/lib.rs).
2. Delegate a second account to MagicBlock's TEE validator, with a post-delegation action that carries the secret, encrypted to the validator's key. See `seal_and_delegate` in the program and `encryptTo` in [client/index.ts](../client/index.ts).
3. In that action, create the account's permission as private with no members, check the hash, and only then write the fields. See `seal`.
4. Start a Hydra crank in the same transaction, with zeros as its authority. See `start_crank`.
5. On the tick that ends the wait, copy the secret and the salt to the public account. Anyone can now hash them and compare. See `tick`.

## What will bite you

- Anything derived from the secret is a hint. We leaked the coin through a "minimum target" field before we moved it to the private account.
- Compute units are public. If your crank branches on the secret, add noise as `blur` does.
- Make a second program try to read your account. [hostile-reader](../programs/hostile-reader/src/lib.rs) is a short one you can reuse.
- Compare unix time in handlers. A rollup slot lasts about 10 ms, so slot arithmetic from Solana is wrong here.
- Devnet needs SBPF v3: `cargo build-sbf --arch v3`, deployed with a 4.x CLI.
- After you upgrade the program, the rollup keeps running the old one for about a minute, and running cranks can stop. Let live rounds finish first.
- Add a way out. If a clock dies, `rescue` lets anyone refund the round.
