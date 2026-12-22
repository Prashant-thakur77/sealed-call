//! SEALED CALL
//!
//! A caller seals a crypto call (coin, side, target) inside a MagicBlock Private
//! Ephemeral Rollup. Solana only ever sees a hash. Followers tail (back the caller)
//! or fade (bet against) before the bell. A Hydra crank locks one entry price for
//! everyone at the bell, checks the target every second, ends the round, and
//! reveals the call. Anyone can check the reveal against the hash.

use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::{
    CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, PERMISSION_SEED,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral, vrf, vrf_callback};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::{delegate_account_with_actions, DelegateAccounts, DelegateConfig};
use ephemeral_rollups_sdk::dlp_api::args::{
    MaybeEncryptedAccountMeta, MaybeEncryptedInstruction, MaybeEncryptedIxData, MaybeEncryptedPubkey,
    PostDelegationActions,
};
use ephemeral_rollups_sdk::dlp_api::compact::AccountMeta as CompactMeta;
use ephemeral_rollups_sdk::crank::hydra::{
    ephemeral as hydra_cpi, find_ephemeral_crank_pda, require_hydra_crank, CreateArgs,
};
use ephemeral_rollups_sdk::vrf::consts::DEFAULT_EPHEMERAL_QUEUE;
use ephemeral_rollups_sdk::vrf::instructions::{create_request_randomness_ix_const, RequestRandomnessParams};
use ephemeral_rollups_sdk::vrf::types::SerializableAccountMeta;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_rollups_sdk::ephemeral_accounts::rent as ephemeral_rent;
use hydra_api::instruction::{SchedMeta, ScheduledIx};
use hydra_api::state::{crank_account_size, region_len_for};

declare_id!("Cz5cMUr8rZnkqoikqpM4uP4YicuwbSAYho4hUzofDQpL");

pub const CALL_SEED: &[u8] = b"call";
pub const MARKET_SEED: &[u8] = b"market";
pub const VAULT_SEED: &[u8] = b"vault";
pub const VOLBOOK_SEED: &[u8] = b"volbook";
pub const POT_SEED: &[u8] = b"pot";

/// MagicBlock pricing oracle (republished Pyth Lazer feeds, read on the ER only).
pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
/// Feed accounts: PDA [b"price_feed", b"pyth-lazer", <lazer id>] under the oracle.
/// Index = coin id. 0 SOL (lazer 6), 1 BTC (lazer 1), 2 ETH (lazer 2).
pub const FEEDS: [Pubkey; 3] = [
    pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
    pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"),
    pubkey!("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"),
];
pub const COINS: usize = 3;
/// Only these keys can set up the shared accounts. Change them before you deploy your own copy.
pub const VOLBOOK_ADMIN: Pubkey = pubkey!("7532aXQwg3m5dyCuLfWKUiaVod1LCUnhhUhaHppTeUTg");
pub const POT_ADMIN: Pubkey = pubkey!("uxAQt7QuYw59RQ1gLK6V2srD8m9CX2w5jHihpjfjkZi");
/// Ask for the second-chance draw again if no answer came back in this many seconds.
pub const REDRAW_AFTER: i64 = 60;
pub const INSTRUCTIONS_ID: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");
/// Maximum age of an upstream price, in seconds.
pub const MAX_PRICE_AGE: i64 = 10;
/// A call that is not sealed, or cannot get a price, this long after the bell is void.
pub const VOID_AFTER_BELL: i64 = 60;
/// If the crank ever stops, anyone can refund the market this long after it should have ended.
pub const RESCUE_AFTER_END: i64 = 180;
pub const MAX_POSITIONS: usize = 48;
/// The caller earns this share (percent) of the Fade pool, only when the call hits.
pub const CALLER_CUT_PCT: u64 = 10;
pub const MIN_STAKE: u64 = 1_000_000; // 0.001 SOL
pub const MIN_TARGET_BPS: u32 = 3;
pub const MAX_TARGET_BPS: u32 = 5_000;
/// Default 1-minute volatility (bps) used until the VolBook has enough samples.
pub const DEFAULT_SIGMA_BPS: u64 = 8;
pub const VOL_MIN_SAMPLES: u32 = 5;
/// Accounts listed in every tick; the same list for every coin so the crank template
/// never reveals which coin was called.
pub const TICK_METAS: usize = 11;

pub mod status {
    pub const OPEN: u8 = 0;
    pub const LOCKED: u8 = 1;
    pub const ENDED: u8 = 2;
    pub const SETTLED: u8 = 3;
}
pub mod outcome {
    pub const NONE: u8 = 0;
    pub const HIT: u8 = 1;
    pub const EXPIRED: u8 = 2;
    pub const VOID: u8 = 3;
}
pub const TAIL: u8 = 0;
pub const FADE: u8 = 1;
pub const LONG: u8 = 0;
pub const SHORT: u8 = 1;

#[ephemeral]
#[program]
pub mod sealed_call {
    use super::*;

    // ---------------------------------------------------------------- base layer

    /// Create (or top up) the caller's or follower's balance vault on Solana.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        vault.owner = ctx.accounts.owner.key();
        vault.bump = ctx.bumps.vault;
        if amount > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer {
                        from: ctx.accounts.owner.to_account_info(),
                        to: vault.to_account_info(),
                    },
                ),
                amount,
            )?;
        }
        Ok(())
    }

    /// Move the vault into the private rollup so stakes move instantly with no fees.
    pub fn delegate_vault(ctx: Context<DelegateVault>) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        ctx.accounts.delegate_vault(
            &ctx.accounts.owner,
            &[VAULT_SEED, owner.as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Withdraw everything above rent from an undelegated vault back to the owner.
    pub fn withdraw(ctx: Context<Withdraw>) -> Result<()> {
        let vault = ctx.accounts.vault.to_account_info();
        let keep = Rent::get()?.minimum_balance(vault.data_len());
        let amount = vault.lamports().saturating_sub(keep);
        move_lamports(&vault, &ctx.accounts.owner.to_account_info(), amount)?;
        emit!(CashedOut { owner: ctx.accounts.owner.key(), amount });
        Ok(())
    }

    /// Open a call on Solana. Only a hash of the call is stored here.
    pub fn create_call(ctx: Context<CreateCall>, args: CreateCallArgs) -> Result<()> {
        require!(args.bond >= MIN_STAKE, SealedCallError::StakeTooSmall);
        require!(args.bell_secs >= 15 && args.bell_secs <= 86_400, SealedCallError::BadTiming);
        require!(args.horizon_secs >= 30 && args.horizon_secs <= 86_400, SealedCallError::BadTiming);
        let now = Clock::get()?.unix_timestamp;

        // The call PDA pays for its own private permission on the rollup.
        let perm_rent = ephemeral_rent(EphemeralPermission::size_of(0) as u32);
        // The market PDA sponsors the Hydra crank, and holds the pools.
        let crank_rent = tick_crank_rent();
        let caller_info = ctx.accounts.caller.to_account_info();
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer { from: caller_info.clone(), to: ctx.accounts.call.to_account_info() },
            ),
            perm_rent,
        )?;
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer { from: caller_info, to: ctx.accounts.market.to_account_info() },
            ),
            crank_rent + args.bond,
        )?;

        let call = &mut ctx.accounts.call;
        call.caller = ctx.accounts.caller.key();
        call.id = args.id;
        call.commitment = args.commitment;
        call.sealed = false;
        call.bump = ctx.bumps.call;

        let market = &mut ctx.accounts.market;
        market.call = call.key();
        market.caller = call.caller;
        market.id = args.id;
        market.commitment = args.commitment;
        market.mode = args.mode;
        market.created_ts = now;
        market.bell_ts = now + args.bell_secs as i64;
        market.horizon_secs = args.horizon_secs;
        market.bond = args.bond;
        market.status = status::OPEN;
        market.outcome = outcome::NONE;
        market.tail_pool = args.bond;
        market.fade_pool = 0;
        market.positions = vec![Position { owner: call.caller, side: TAIL, amount: args.bond, claimed: false }];
        market.bump = ctx.bumps.market;
        emit!(CallOpened { market: market.key(), caller: market.caller, id: args.id, bell_ts: market.bell_ts, horizon_secs: args.horizon_secs });
        Ok(())
    }

    pub fn delegate_call(ctx: Context<DelegateCall>, id: u64) -> Result<()> {
        let caller = ctx.accounts.caller.key();
        ctx.accounts.delegate_call(
            &ctx.accounts.caller,
            &[CALL_SEED, caller.as_ref(), &id.to_le_bytes()],
            DelegateConfig { validator: ctx.remaining_accounts.first().map(|a| a.key()), ..Default::default() },
        )?;
        Ok(())
    }

    /// Move the call into the private rollup and seal it there, in one Solana instruction.
    /// The coin, side, target and salt travel encrypted to the enclave's key; the rollup decrypts
    /// them, runs `seal`, then starts the clock. Nothing readable ever touches Solana.
    pub fn seal_and_delegate(ctx: Context<SealAndDelegate>, id: u64, encrypted_fields: Vec<u8>, seed: [u8; 32], interval_slots: u64) -> Result<()> {
        // 38 bytes of fields plus 48 bytes of encryption overhead.
        require!(encrypted_fields.len() == 38 + 48, SealedCallError::CommitmentMismatch);
        let caller = ctx.accounts.caller.key();
        let call = ctx.accounts.call.key();
        let (market, _) = Pubkey::find_program_address(&[MARKET_SEED, call.as_ref()], &crate::ID);
        let (volbook, _) = Pubkey::find_program_address(&[VOLBOOK_SEED], &crate::ID);
        let (permission, _) = Pubkey::find_program_address(&[PERMISSION_SEED, call.as_ref()], &PERMISSION_PROGRAM_ID);
        let (crank, _) = find_ephemeral_crank_pda(&market.to_bytes(), &seed);

        // Key table: the caller (signer) is 0, the rest follow in this order.
        let table: [[u8; 32]; 10] = [
            crate::ID.to_bytes(), call.to_bytes(), market.to_bytes(), volbook.to_bytes(), permission.to_bytes(),
            PERMISSION_PROGRAM_ID.to_bytes(), EPHEMERAL_VAULT_ID.to_bytes(), MAGIC_PROGRAM_ID.to_bytes(),
            crank.to_bytes(), hydra_api::ephemeral::ID.to_bytes(),
        ];
        const PROGRAM: u8 = 1; const CALL: u8 = 2; const MARKET: u8 = 3; const VOLBOOK: u8 = 4; const PERMISSION: u8 = 5;
        const PERMISSION_PROGRAM: u8 = 6; const RENT_VAULT: u8 = 7; const MAGIC: u8 = 8; const CRANK: u8 = 9; const HYDRA: u8 = 10;
        let w = |i: u8| MaybeEncryptedAccountMeta::ClearText(CompactMeta::new(i, false));
        let ro = |i: u8| MaybeEncryptedAccountMeta::ClearText(CompactMeta::new_readonly(i, false));
        let signer = || MaybeEncryptedAccountMeta::ClearText(CompactMeta::new_readonly(0, true));
        let actions = PostDelegationActions {
            inserted_signers: 0,
            inserted_non_signers: 0,
            signers: vec![caller.to_bytes()],
            non_signers: table.into_iter().map(MaybeEncryptedPubkey::ClearText).collect(),
            instructions: vec![
                MaybeEncryptedInstruction {
                    program_id: PROGRAM,
                    accounts: vec![signer(), w(CALL), w(MARKET), ro(VOLBOOK), w(PERMISSION), ro(PERMISSION_PROGRAM), w(RENT_VAULT), ro(MAGIC)],
                    data: MaybeEncryptedIxData { prefix: crate::instruction::Seal::DISCRIMINATOR.to_vec(), suffix: encrypted_fields.into() },
                },
                MaybeEncryptedInstruction {
                    program_id: PROGRAM,
                    accounts: vec![signer(), w(MARKET), w(CRANK), w(RENT_VAULT), ro(MAGIC), ro(HYDRA)],
                    data: MaybeEncryptedIxData {
                        prefix: anchor_lang::InstructionData::data(&crate::instruction::StartCrank { seed, interval_slots }),
                        suffix: vec![].into(),
                    },
                },
            ],
        };
        let payer = ctx.accounts.caller.to_account_info();
        let pda = ctx.accounts.call.to_account_info();
        delegate_account_with_actions(
            DelegateAccounts {
                payer: &payer,
                pda: &pda,
                owner_program: &ctx.accounts.owner_program,
                buffer: &ctx.accounts.buffer_call,
                delegation_record: &ctx.accounts.delegation_record_call,
                delegation_metadata: &ctx.accounts.delegation_metadata_call,
                delegation_program: &ctx.accounts.delegation_program,
                system_program: &ctx.accounts.system_program,
            },
            &[CALL_SEED, caller.as_ref(), &id.to_le_bytes()],
            DelegateConfig { validator: ctx.remaining_accounts.first().map(|a| a.key()), ..Default::default() },
            actions,
            &[&payer],
        )?;
        Ok(())
    }

    pub fn delegate_market(ctx: Context<DelegateMarket>) -> Result<()> {
        let call = ctx.accounts.call.key();
        ctx.accounts.delegate_market(
            &ctx.accounts.caller,
            &[MARKET_SEED, call.as_ref()],
            DelegateConfig { validator: ctx.remaining_accounts.first().map(|a| a.key()), ..Default::default() },
        )?;
        Ok(())
    }

    /// One-time setup of the shared volatility book.
    pub fn init_volbook(ctx: Context<InitVolbook>, m_x10: u16) -> Result<()> {
        let crank_rent = vol_crank_rent();
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer { from: ctx.accounts.admin.to_account_info(), to: ctx.accounts.volbook.to_account_info() },
            ),
            crank_rent,
        )?;
        let vb = &mut ctx.accounts.volbook;
        vb.admin = ctx.accounts.admin.key();
        vb.m_x10 = m_x10;
        vb.bump = ctx.bumps.volbook;
        Ok(())
    }

    pub fn delegate_volbook(ctx: Context<DelegateVolbook>) -> Result<()> {
        ctx.accounts.delegate_volbook(
            &ctx.accounts.admin,
            &[VOLBOOK_SEED],
            DelegateConfig { validator: ctx.remaining_accounts.first().map(|a| a.key()), ..Default::default() },
        )?;
        Ok(())
    }

    /// One-time setup of the house pot, which collects the penalty from missed calls.
    pub fn init_pot(ctx: Context<InitPot>) -> Result<()> {
        ctx.accounts.pot.admin = ctx.accounts.admin.key();
        ctx.accounts.pot.bump = ctx.bumps.pot;
        Ok(())
    }

    pub fn delegate_pot(ctx: Context<DelegatePot>) -> Result<()> {
        ctx.accounts.delegate_pot(
            &ctx.accounts.admin,
            &[POT_SEED],
            DelegateConfig { validator: ctx.remaining_accounts.first().map(|a| a.key()), ..Default::default() },
        )?;
        Ok(())
    }

    // ------------------------------------------------------- private rollup (ER)

    /// Move pot money into the house vault, where it funds the bonds of house calls.
    pub fn draw_pot(ctx: Context<DrawPot>) -> Result<()> {
        let pot = ctx.accounts.pot.to_account_info();
        let amount = pot.lamports().saturating_sub(Rent::get()?.minimum_balance(pot.data_len()));
        move_lamports(&pot, &ctx.accounts.vault.to_account_info(), amount)
    }

    /// Seal the call. Runs on the TEE rollup: makes the call account private with no
    /// readers at all, checks the fields against the hash stored on Solana and the
    /// volatility-scaled minimum target, then writes them. There is no edit path.
    pub fn seal(ctx: Context<Seal>, coin: u8, side: u8, target_bps: u32, salt: [u8; 32]) -> Result<()> {
        let call = &mut ctx.accounts.call;
        require!(!call.sealed, SealedCallError::AlreadySealed);
        require!((coin as usize) < COINS, SealedCallError::BadCoin);
        require!(side == LONG || side == SHORT, SealedCallError::BadSide);
        require!(target_bps >= MIN_TARGET_BPS && target_bps <= MAX_TARGET_BPS, SealedCallError::TargetTooSmall);
        let digest = commitment_of(coin, side, target_bps, &salt);
        require!(digest == call.commitment, SealedCallError::CommitmentMismatch);

        let market = &mut ctx.accounts.market;
        require!(market.status == status::OPEN, SealedCallError::NotOpen);
        require!(Clock::get()?.unix_timestamp < market.bell_ts, SealedCallError::PastBell);
        // Worked out for every coin, so the compute used doesn't say which one was called.
        let mins: [u32; COINS] = core::array::from_fn(|c| min_target_bps(&ctx.accounts.volbook, c as u8, market.horizon_secs));
        let min = mins[coin as usize];
        require!(target_bps >= min, SealedCallError::TargetTooSmall);

        blur(&salt, call.id);

        let call_key = call.key();
        let caller = call.caller;
        let id_bytes = call.id.to_le_bytes();
        let seeds: &[&[u8]] = &[CALL_SEED, caller.as_ref(), &id_bytes, &[call.bump]];
        CreateEphemeralPermissionCpi {
            payer: call.to_account_info(),
            permissioned_account: call.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs { is_private: true, members: vec![] },
        }
        .invoke_signed(&[seeds])?;

        call.coin = coin;
        call.side = side;
        call.target_bps = target_bps;
        call.salt = salt;
        call.sealed = true;
        market.sealed = true;
        market.sealed_ts = Clock::get()?.unix_timestamp;
        market.sealed_slot = Clock::get()?.slot;
        // Kept in the private account: the minimum differs per coin, so it would leak the coin.
        call.min_target_bps = min;
        emit!(CallSealed { market: market.key(), call: call_key, slot: market.sealed_slot });
        Ok(())
    }

    /// Start the market's crank: one `tick` about every `interval_slots`.
    pub fn start_crank(ctx: Context<StartCrank>, seed: [u8; 32], interval_slots: u64) -> Result<()> {
        let market = &ctx.accounts.market;
        require_keys_eq!(ctx.accounts.caller.key(), market.caller, SealedCallError::NotCaller);
        require!(market.crank == Pubkey::default(), SealedCallError::CrankExists);
        require!(interval_slots >= 20 && interval_slots <= 1_000, SealedCallError::BadTiming);
        let (expected, _) = find_ephemeral_crank_pda(&market.key().to_bytes(), &seed);
        require_keys_eq!(ctx.accounts.crank.key(), Pubkey::new_from_array(expected.to_bytes()), SealedCallError::BadCrank);

        // Enough runs to cover the countdown, the horizon and a margin (slots are ~10 ms).
        let now = Clock::get()?.unix_timestamp;
        let secs = (market.bell_ts - now).max(0) as u64 + market.horizon_secs as u64 + 90;
        let iterations = (secs * 100 / interval_slots).max(10) + 10;

        let (metas, data) = tick_template(&market.key(), &market.call);
        let market_key = market.key();
        let bump = market.bump;
        let call_key = market.call;
        hydra_cpi::create(
            &ctx.accounts.market.to_account_info(),
            &ctx.accounts.crank.to_account_info(),
            &ctx.accounts.ephemeral_vault.to_account_info(),
            &ctx.accounts.magic_program.to_account_info(),
            &CreateArgs {
                seed,
                // No cancel authority: a losing caller can't stop the clock.
                authority: [0u8; 32],
                start_slot: Clock::get()?.slot + interval_slots,
                interval_slots,
                remaining: iterations,
                priority_tip: 0,
                cu_limit: 0,
                scheduled: &[ScheduledIx { program_id: crate::ID.to_bytes(), metas: &metas, data: &data }],
            },
            &[&[MARKET_SEED, call_key.as_ref(), &[bump]]],
        )?;
        let market = &mut ctx.accounts.market;
        market.crank = ctx.accounts.crank.key();
        emit!(CrankStarted { market: market_key, crank: market.crank, interval_slots, iterations });
        Ok(())
    }

    /// Tail (back the caller) or fade (bet against) before the bell, without seeing the call.
    pub fn back(ctx: Context<Back>, side: u8, amount: u64) -> Result<()> {
        require!(side == TAIL || side == FADE, SealedCallError::BadSide);
        require!(amount >= MIN_STAKE, SealedCallError::StakeTooSmall);
        let market = &mut ctx.accounts.market;
        require!(market.status == status::OPEN, SealedCallError::NotOpen);
        require!(market.sealed, SealedCallError::NotSealed);
        require!(market.crank != Pubkey::default(), SealedCallError::NoCrank);
        require!(Clock::get()?.unix_timestamp < market.bell_ts, SealedCallError::PastBell);
        let owner = ctx.accounts.owner.key();
        require_keys_neq!(owner, market.caller, SealedCallError::CallerCannotBack);

        // Followers can tail up to half the caller's bond. A miss costs the caller half the bond
        // for good, so fading your own call from another wallet can never pay.
        if side == TAIL {
            let followers = tail_followers(market).checked_add(amount).ok_or(SealedCallError::Overflow)?;
            require!(followers <= market.bond / 2, SealedCallError::TailRoomFull);
        }

        let vault = ctx.accounts.vault.to_account_info();
        let keep = Rent::get()?.minimum_balance(vault.data_len());
        require!(vault.lamports().saturating_sub(keep) >= amount, SealedCallError::InsufficientFunds);
        move_lamports(&vault, &market.to_account_info(), amount)?;

        if let Some(p) = market.positions.iter_mut().find(|p| p.owner == owner && p.side == side) {
            p.amount = p.amount.checked_add(amount).ok_or(SealedCallError::Overflow)?;
        } else {
            require!(market.positions.len() < MAX_POSITIONS, SealedCallError::MarketFull);
            market.positions.push(Position { owner, side, amount, claimed: false });
        }
        if side == TAIL {
            market.tail_pool = market.tail_pool.checked_add(amount).ok_or(SealedCallError::Overflow)?;
        } else {
            market.fade_pool = market.fade_pool.checked_add(amount).ok_or(SealedCallError::Overflow)?;
        }
        emit!(Backed { market: market.key(), owner, side, amount, slot: Clock::get()?.slot });
        Ok(())
    }

    /// Crank only. Locks one entry price at the bell, checks the target, ends the round
    /// and reveals the call. Idempotent: does nothing once the market is settled.
    pub fn tick(ctx: Context<Tick>) -> Result<()> {
        require_hydra_crank(&ctx.accounts.instructions_sysvar.to_account_info(), &ctx.accounts.market.crank, 0)?;
        let clock = Clock::get()?;
        let now = clock.unix_timestamp;
        let market = &mut ctx.accounts.market;
        let call = &mut ctx.accounts.call;
        if market.status == status::SETTLED { return Ok(()); }
        if call.sealed { blur(&call.salt, clock.slot); }
        market.ticks = market.ticks.saturating_add(1);
        if market.last_tick_ts > 0 {
            let gap = (now - market.last_tick_ts).max(0) as u32;
            if gap > market.max_tick_gap_s { market.max_tick_gap_s = gap; }
        }
        market.last_tick_ts = now;
        // Every tick reads all three feeds, so the work doesn't depend on the coin.
        let prices = [read_price(&ctx.accounts.feed_sol, 0, now), read_price(&ctx.accounts.feed_btc, 1, now), read_price(&ctx.accounts.feed_eth, 2, now)];

        if market.status == status::OPEN && now >= market.bell_ts {
            if !call.sealed {
                market.status = status::ENDED;
                market.outcome = outcome::VOID;
            } else if let Some(p) = prices[call.coin as usize] {
                call.entry_price = p;
                market.status = status::LOCKED;
                market.lock_ts = now;
                market.lock_slot = clock.slot;
                market.end_ts = market.bell_ts + market.horizon_secs as i64;
                // All three, so everyone watches from the same line and nothing here depends on the coin.
                market.bell_prices = prices.map(|p| p.unwrap_or(0));
                emit!(EntryLocked { market: market.key(), slot: clock.slot, positions: market.positions.len() as u8 });
            } else if now > market.bell_ts + VOID_AFTER_BELL {
                market.status = status::ENDED;
                market.outcome = outcome::VOID;
            }
            return Ok(());
        }

        if market.status == status::LOCKED {
            if let Some(p) = prices[call.coin as usize] {
                call.last_price = p;
                if target_touched(call.entry_price, p, call.side, call.target_bps) {
                    market.status = status::ENDED;
                    market.outcome = outcome::HIT;
                    market.end_ts = now;
                    call.exit_price = p;
                } else if now >= market.end_ts {
                    market.status = status::ENDED;
                    market.outcome = outcome::EXPIRED;
                    call.exit_price = p;
                }
            } else if now >= market.end_ts + VOID_AFTER_BELL {
                market.status = status::ENDED;
                market.outcome = outcome::VOID;
            }
            return Ok(());
        }

        if market.status == status::ENDED {
            // Reveal: open the call account to everyone and copy it to the public market.
            if call.sealed {
                let caller = call.caller;
                let id_bytes = call.id.to_le_bytes();
                let seeds: &[&[u8]] = &[CALL_SEED, caller.as_ref(), &id_bytes, &[call.bump]];
                UpdateEphemeralPermissionCpi {
                    payer: call.to_account_info(),
                    permissioned_account: call.to_account_info(),
                    permission: ctx.accounts.permission.to_account_info(),
                    vault: ctx.accounts.ephemeral_vault.to_account_info(),
                    magic_program: ctx.accounts.magic_program.to_account_info(),
                    permission_program: ctx.accounts.permission_program.to_account_info(),
                    authority: call.to_account_info(),
                    authority_is_signer: false,
                    args: EphemeralMembersArgs { is_private: false, members: vec![] },
                }
                .invoke_signed(&[seeds])?;
                market.revealed_coin = call.coin;
                market.revealed_side = call.side;
                market.revealed_target_bps = call.target_bps;
                market.min_target_bps = call.min_target_bps;
                market.revealed_salt = call.salt;
                market.entry_price = call.entry_price;
                market.exit_price = call.exit_price;
                market.receipts_ok = commitment_of(call.coin, call.side, call.target_bps, &call.salt) == market.commitment;
            }
            // A side with no counterparty, or a void call, refunds everyone.
            if market.outcome != outcome::VOID && (market.tail_pool == 0 || market.fade_pool == 0) {
                market.refund = true;
            }
            if market.outcome == outcome::VOID { market.refund = true; }
            if market.outcome == outcome::HIT && !market.refund {
                market.caller_cut = market.fade_pool * CALLER_CUT_PCT / 100;
            }
            if market.outcome == outcome::EXPIRED && !market.refund {
                // Part of the penalty stays here as a second chance for one of the people who tailed.
                let prize = prize_of(market.bond, tail_followers(market));
                let penalty = penalty_of(market.bond) - prize;
                market.second = SecondChance { prize, state: if prize > 0 { draw::READY } else { draw::NONE }, ..Default::default() };
                move_lamports(&market.to_account_info(), &ctx.accounts.pot.to_account_info(), penalty)?;
                ctx.accounts.pot.total = ctx.accounts.pot.total.saturating_add(penalty);
            }
            market.status = status::SETTLED;
            market.settled_ts = now;
            emit!(CallSettled {
                market: market.key(),
                outcome: market.outcome,
                coin: market.revealed_coin,
                side: market.revealed_side,
                target_bps: market.revealed_target_bps,
                entry_price: market.entry_price,
                exit_price: market.exit_price,
                receipts_ok: market.receipts_ok,
            });
        }
        Ok(())
    }

    /// Anyone can call this if a market never settled: everyone gets their stake back.
    pub fn rescue(ctx: Context<Rescue>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let market = &mut ctx.accounts.market;
        require!(market.status != status::SETTLED, SealedCallError::NotOpen);
        require!(now > market.bell_ts + market.horizon_secs as i64 + RESCUE_AFTER_END, SealedCallError::NotStalled);
        market.outcome = outcome::VOID;
        market.refund = true;
        market.status = status::SETTLED;
        market.settled_ts = now;
        emit!(CallSettled { market: market.key(), outcome: outcome::VOID, coin: 0, side: 0, target_bps: 0, entry_price: 0, exit_price: 0, receipts_ok: false });
        Ok(())
    }

    /// Pay a settled position (and the caller's cut) into the owner's vault on the rollup.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        let market = &mut ctx.accounts.market;
        require!(market.status == status::SETTLED, SealedCallError::NotSettled);
        let pools = Pools {
            hit: market.outcome == outcome::HIT,
            refund: market.refund,
            bond: market.bond,
            tail_followers: tail_followers(market),
            fade: market.fade_pool,
            cut: market.caller_cut,
        };
        let (cut, refund, caller) = (market.caller_cut, market.refund, market.caller);
        let mut total: u64 = 0;
        for p in market.positions.iter_mut().filter(|p| p.owner == owner && !p.claimed) {
            p.claimed = true;
            total = total.checked_add(pools.payout(p.side, p.amount)?).ok_or(SealedCallError::Overflow)?;
        }
        if owner == caller && !market.cut_paid && cut > 0 && !refund {
            market.cut_paid = true;
            total = total.checked_add(cut).ok_or(SealedCallError::Overflow)?;
        }
        require!(total > 0 || market.positions.iter().any(|p| p.owner == owner), SealedCallError::NothingToClaim);
        if total > 0 {
            move_lamports(&market.to_account_info(), &ctx.accounts.vault.to_account_info(), total)?;
        }
        emit!(Claimed { market: market.key(), owner, amount: total });
        Ok(())
    }

    /// After a miss, ask MagicBlock's VRF to draw one of the tailers. Anyone can ask; nobody can choose.
    pub fn ask_draw(ctx: Context<AskDraw>) -> Result<()> {
        let clock = Clock::get()?;
        let key = ctx.accounts.market.key();
        let second = &mut ctx.accounts.market.second;
        let waited = second.state == draw::ASKED && clock.unix_timestamp > second.asked_ts + REDRAW_AFTER;
        require!(second.state == draw::READY || waited, SealedCallError::NoDraw);
        second.state = draw::ASKED;
        second.asked_ts = clock.unix_timestamp;
        ctx.accounts.market.exit(&crate::ID)?;
        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: ctx.accounts.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: crate::instruction::FinishDraw::DISCRIMINATOR.to_vec(),
                caller_seed: hashv(&[b"second-chance".as_slice(), key.as_ref(), &clock.slot.to_le_bytes()]).to_bytes(),
                accounts_metas: Some(vec![SerializableAccountMeta { pubkey: key, is_signer: false, is_writable: true }]),
                ..Default::default()
            },
            ctx.accounts.program_identity.key(),
        );
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF only: the proof has been checked, so this randomness picks the tailer.
    pub fn finish_draw(ctx: Context<FinishDraw>, randomness: [u8; 32]) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(market.second.state == draw::ASKED, SealedCallError::NoDraw);
        let winner = drawn_tailer(&market.positions, &randomness).ok_or(SealedCallError::NoDraw)?;
        market.second.state = draw::DRAWN;
        market.second.winner = winner;
        // Their stake back and no more, so nobody who tails is better off with a miss than with a hit.
        market.second.prize = market.second.prize.min(tailed_by(&market.positions, &winner));
        market.second.randomness = randomness;
        emit!(SecondChanceDrawn { market: market.key(), winner, prize: market.second.prize });
        Ok(())
    }

    /// The drawn tailer gets their stake back. What is left of the prize goes to the house pot.
    pub fn claim_second_chance(ctx: Context<ClaimSecondChance>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(market.second.state == draw::DRAWN && market.second.winner == ctx.accounts.owner.key(), SealedCallError::NothingToClaim);
        market.second.state = draw::PAID;
        let prize = market.second.prize;
        let rest = prize_of(market.bond, tail_followers(market)).saturating_sub(prize);
        move_lamports(&market.to_account_info(), &ctx.accounts.vault.to_account_info(), prize)?;
        move_lamports(&market.to_account_info(), &ctx.accounts.pot.to_account_info(), rest)?;
        ctx.accounts.pot.total = ctx.accounts.pot.total.saturating_add(rest);
        emit!(Claimed { market: market.key(), owner: ctx.accounts.owner.key(), amount: prize });
        Ok(())
    }

    /// Commit a settled call and market to Solana so the Call Card is permanent there.
    pub fn commit_record(ctx: Context<CommitRecord>) -> Result<()> {
        require!(ctx.accounts.market.status == status::SETTLED, SealedCallError::NotSettled);
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit(&[ctx.accounts.market.to_account_info(), ctx.accounts.call.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// Cash out: commit the vault and return it to Solana, then call `withdraw` there.
    pub fn cash_out(ctx: Context<CashOut>) -> Result<()> {
        MagicIntentBundleBuilder::new(
            ctx.accounts.owner.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.vault.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// Set the minimum-target multiplier (tenths). Calls already sealed keep their target.
    pub fn tune(ctx: Context<Tune>, m_x10: u16) -> Result<()> {
        require!(m_x10 >= 5 && m_x10 <= 30, SealedCallError::BadTiming);
        ctx.accounts.volbook.m_x10 = m_x10;
        Ok(())
    }

    /// Start the volatility crank (about once a minute).
    pub fn start_vol_crank(ctx: Context<StartVolCrank>, seed: [u8; 32], interval_slots: u64) -> Result<()> {
        let vb = &ctx.accounts.volbook;
        require_keys_eq!(ctx.accounts.admin.key(), vb.admin, SealedCallError::NotAdmin);
        let (expected, _) = find_ephemeral_crank_pda(&vb.key().to_bytes(), &seed);
        require_keys_eq!(ctx.accounts.crank.key(), Pubkey::new_from_array(expected.to_bytes()), SealedCallError::BadCrank);
        let (metas, data) = vol_template(&vb.key());
        let bump = vb.bump;
        hydra_cpi::create(
            &ctx.accounts.volbook.to_account_info(),
            &ctx.accounts.crank.to_account_info(),
            &ctx.accounts.ephemeral_vault.to_account_info(),
            &ctx.accounts.magic_program.to_account_info(),
            &CreateArgs {
                seed,
                authority: ctx.accounts.admin.key().to_bytes(),
                start_slot: Clock::get()?.slot + interval_slots,
                interval_slots,
                remaining: 0, // runs until cancelled
                priority_tip: 0,
                cu_limit: 0,
                scheduled: &[ScheduledIx { program_id: crate::ID.to_bytes(), metas: &metas, data: &data }],
            },
            &[&[VOLBOOK_SEED, &[bump]]],
        )?;
        ctx.accounts.volbook.crank = ctx.accounts.crank.key();
        Ok(())
    }

    /// Crank only. Samples the three feeds and updates each coin's 1-minute variance (EWMA).
    pub fn vol_tick(ctx: Context<VolTick>) -> Result<()> {
        require_hydra_crank(&ctx.accounts.instructions_sysvar.to_account_info(), &ctx.accounts.volbook.crank, 0)?;
        let now = Clock::get()?.unix_timestamp;
        let vb = &mut ctx.accounts.volbook;
        let feeds = [&ctx.accounts.feed_sol, &ctx.accounts.feed_btc, &ctx.accounts.feed_eth];
        let dt = now - vb.last_ts;
        for c in 0..COINS {
            if let Some(p) = read_price(feeds[c], c as u8, now) {
                let last = vb.last_price[c];
                if last > 0 && vb.last_ts > 0 && (30..=120).contains(&dt) {
                    // Return in bps, scaled to one minute: r^2 * 60 / dt.
                    let r = ((p as i128 - last as i128) * 10_000 / last as i128).unsigned_abs();
                    let r2 = (r * r * 60 / dt as u128) as u64;
                    vb.var_bps2[c] = if vb.samples < 1 { r2 } else { (vb.var_bps2[c] * 9 + r2) / 10 };
                }
                vb.last_price[c] = p;
            }
        }
        if vb.last_ts > 0 && (30..=120).contains(&dt) { vb.samples = vb.samples.saturating_add(1); }
        vb.last_ts = now;
        Ok(())
    }
}

// ------------------------------------------------------------------- helpers

pub fn commitment_of(coin: u8, side: u8, target_bps: u32, salt: &[u8; 32]) -> [u8; 32] {
    hashv(&[b"sealed-call:v1".as_slice(), &[coin], &[side], &target_bps.to_le_bytes(), salt.as_slice()]).to_bytes()
}

/// Compute units are public even when an account is private. The code that reads the call takes
/// the same path for every coin and side, and this hides whatever is left: it burns an amount only
/// the holder of the salt can predict. The hash length moves the total in single units, so the
/// noise can't be removed by dividing out a step size. The loop widens it.
fn blur(salt: &[u8; 32], nonce: u64) {
    static ZEROS: [u8; 4096] = [0; 4096];
    let h = hashv(&[b"blur".as_slice(), salt.as_slice(), &nonce.to_le_bytes()]).to_bytes();
    let len = 32 + (u16::from_le_bytes([h[2], h[3]]) & 0xfff) as usize % 4064;
    core::hint::black_box(hashv(&[&ZEROS[..len]]));
    let mut x = nonce;
    for _ in 0..(u16::from_le_bytes([h[0], h[1]]) & 0x3ff) {
        x = core::hint::black_box(x.rotate_left(5) ^ 0x9e37);
    }
    core::hint::black_box(x);
}

fn move_lamports(from: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    if amount == 0 { return Ok(()); }
    **from.try_borrow_mut_lamports()? = from.lamports().checked_sub(amount).ok_or(SealedCallError::InsufficientFunds)?;
    **to.try_borrow_mut_lamports()? = to.lamports().checked_add(amount).ok_or(SealedCallError::Overflow)?;
    Ok(())
}

/// Everything staked on Tail apart from the caller's bond.
fn tail_followers(m: &Market) -> u64 { m.tail_pool.saturating_sub(m.bond) }

/// What a miss costs the caller for good: half the bond, split between the second chance and the house pot.
pub fn penalty_of(bond: u64) -> u64 { bond / 2 }

/// The most a second chance can pay: a quarter of the bond, but never more than the Tail room left. That cap keeps
/// a deliberate miss from paying, even if the caller tails from another wallet and wins the draw.
pub fn prize_of(bond: u64, tails: u64) -> u64 {
    if tails == 0 { 0 } else { (bond / 4).min((bond / 2).saturating_sub(tails)) }
}

/// One of the followers who tailed, each with a chance in proportion to their stake.
pub fn drawn_tailer(positions: &[Position], randomness: &[u8; 32]) -> Option<Pubkey> {
    // Position 0 is the caller's bond.
    let tailers = || positions.iter().skip(1).filter(|p| p.side == TAIL);
    let total: u128 = tailers().map(|p| p.amount as u128).sum();
    if total == 0 { return None; }
    let mut ticket = u128::from_le_bytes(randomness[..16].try_into().unwrap()) % total;
    for p in tailers() {
        if ticket < p.amount as u128 { return Some(p.owner); }
        ticket -= p.amount as u128;
    }
    None
}

/// Everything one person staked on Tail, leaving out the caller's bond.
pub fn tailed_by(positions: &[Position], who: &Pubkey) -> u64 {
    positions.iter().skip(1).filter(|p| p.side == TAIL && p.owner == *who).map(|p| p.amount).sum()
}

/// The money rules, in one place.
/// Hit: Tail (bond included) splits the Fade pool, after the caller's cut.
/// Miss: Fade splits the followers' Tail stakes and half the bond. The other half is the penalty.
pub struct Pools { pub hit: bool, pub refund: bool, pub bond: u64, pub tail_followers: u64, pub fade: u64, pub cut: u64 }
impl Pools {
    pub fn payout(&self, side: u8, amount: u64) -> Result<u64> {
        let share = |pot: u64, of: u64| -> u64 { if of == 0 { 0 } else { (amount as u128 * pot as u128 / of as u128) as u64 } };
        if self.refund { return Ok(amount); }
        let paid = match (self.hit, side == TAIL) {
            (true, true) => amount.checked_add(share(self.fade - self.cut, self.bond + self.tail_followers)),
            (true, false) | (false, true) => Some(0),
            (false, false) => amount.checked_add(share(self.tail_followers + self.bond - penalty_of(self.bond), self.fade)),
        };
        Ok(paid.ok_or(SealedCallError::Overflow)?)
    }
}

/// Same instructions whatever the side, the price or the answer: no branch, no division.
/// Prices have 8 decimals and targets are at most MAX_TARGET_BPS, so the products fit in an i64.
#[inline(never)]
pub fn target_touched(entry: i64, price: i64, side: u8, target_bps: u32) -> bool {
    let sign = 1 - 2 * (side as i64 & 1); // LONG 1, SHORT -1
    let short_by = (target_bps as i64).wrapping_mul(entry).wrapping_sub(price.wrapping_sub(entry).wrapping_mul(sign).wrapping_mul(10_000));
    (core::hint::black_box(short_by.wrapping_sub(1)) as u64 >> 63) != 0
}

fn isqrt(n: u64) -> u64 {
    if n < 2 { return n; }
    let mut x = (n as f64).sqrt() as u64;
    while x * x > n { x -= 1; }
    while (x + 1) * (x + 1) <= n { x += 1; }
    x
}

/// Minimum target = m x sigma(1 min) x sqrt(horizon in minutes), in bps.
pub fn min_target_bps(vb: &Account<VolBook>, coin: u8, horizon_secs: u32) -> u32 {
    let sigma = if vb.samples >= VOL_MIN_SAMPLES { isqrt(vb.var_bps2[coin as usize]).max(1) } else { DEFAULT_SIGMA_BPS };
    let sqrt_h_x10 = isqrt(horizon_secs as u64 * 100 / 60).max(1);
    let min = vb.m_x10 as u64 * sigma * sqrt_h_x10 / 100;
    (min as u32).max(MIN_TARGET_BPS)
}

#[derive(AnchorDeserialize)]
enum VerificationLevel { Partial { _num_signatures: u8 }, Full }
#[derive(AnchorDeserialize)]
struct PriceFeedMessage {
    feed_id: [u8; 32],
    price: i64,
    _conf: u64,
    _exponent: i32,
    publish_time: i64,
    _prev_publish_time: i64,
    _ema_price: i64,
    _ema_conf: u64,
}
#[derive(AnchorDeserialize)]
struct PriceUpdate { _write_authority: Pubkey, _verification_level: VerificationLevel, price_message: PriceFeedMessage, posted_slot: u64 }

/// Read a feed on the rollup. Checks the account key, owner, feed id, posted slot,
/// value and freshness. Returns the price with exponent -8 (from the feed list;
/// the stored exponent is wrong on every feed).
fn read_price(feed: &AccountInfo, coin: u8, now: i64) -> Option<i64> {
    if feed.key() != FEEDS[coin as usize] || *feed.owner != ORACLE_PROGRAM_ID { return None; }
    let data = feed.try_borrow_data().ok()?;
    if data.len() < 8 { return None; }
    let u = PriceUpdate::deserialize(&mut &data[8..]).ok()?;
    if u.price_message.feed_id != feed.key().to_bytes() || u.posted_slot == 0 { return None; }
    if u.price_message.price <= 0 || now - u.price_message.publish_time > MAX_PRICE_AGE { return None; }
    Some(u.price_message.price)
}

fn tick_template(market: &Pubkey, call: &Pubkey) -> ([SchedMeta; TICK_METAS], Vec<u8>) {
    let (permission, _) = Pubkey::find_program_address(&[PERMISSION_SEED, call.as_ref()], &PERMISSION_PROGRAM_ID);
    (
        [
            SchedMeta::writable(market.to_bytes()),
            SchedMeta::writable(call.to_bytes()),
            SchedMeta::readonly(FEEDS[0].to_bytes()),
            SchedMeta::readonly(FEEDS[1].to_bytes()),
            SchedMeta::readonly(FEEDS[2].to_bytes()),
            SchedMeta::writable(permission.to_bytes()),
            SchedMeta::readonly(PERMISSION_PROGRAM_ID.to_bytes()),
            SchedMeta::writable(EPHEMERAL_VAULT_ID.to_bytes()),
            SchedMeta::readonly(MAGIC_PROGRAM_ID.to_bytes()),
            SchedMeta::readonly(INSTRUCTIONS_ID.to_bytes()),
            SchedMeta::writable(Pubkey::find_program_address(&[POT_SEED], &crate::ID).0.to_bytes()),
        ],
        anchor_lang::InstructionData::data(&crate::instruction::Tick {}),
    )
}

fn vol_template(volbook: &Pubkey) -> ([SchedMeta; 5], Vec<u8>) {
    (
        [
            SchedMeta::writable(volbook.to_bytes()),
            SchedMeta::readonly(FEEDS[0].to_bytes()),
            SchedMeta::readonly(FEEDS[1].to_bytes()),
            SchedMeta::readonly(FEEDS[2].to_bytes()),
            SchedMeta::readonly(INSTRUCTIONS_ID.to_bytes()),
        ],
        anchor_lang::InstructionData::data(&crate::instruction::VolTick {}),
    )
}

fn tick_crank_rent() -> u64 {
    ephemeral_rent(crank_account_size(region_len_for(TICK_METAS, 8)) as u32)
}
fn vol_crank_rent() -> u64 {
    ephemeral_rent(crank_account_size(region_len_for(5, 8)) as u32)
}

// ------------------------------------------------------------------- accounts

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateCallArgs {
    pub id: u64,
    pub commitment: [u8; 32],
    pub bond: u64,
    pub bell_secs: u32,
    pub horizon_secs: u32,
    /// 0 = standard, 1 = FLASH.
    pub mode: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub side: u8,
    pub amount: u64,
    pub claimed: bool,
}

/// Private: unreadable by anyone until the crank reveals it.
#[account]
#[derive(InitSpace)]
pub struct Call {
    pub caller: Pubkey,
    pub id: u64,
    pub commitment: [u8; 32],
    pub sealed: bool,
    pub coin: u8,
    pub side: u8,
    pub target_bps: u32,
    pub salt: [u8; 32],
    pub min_target_bps: u32,
    pub entry_price: i64,
    pub last_price: i64,
    pub exit_price: i64,
    pub bump: u8,
}

/// Public: the countdown, pools, positions, and the reveal once settled.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub call: Pubkey,
    pub caller: Pubkey,
    pub id: u64,
    pub commitment: [u8; 32],
    pub mode: u8,
    pub created_ts: i64,
    pub bell_ts: i64,
    pub horizon_secs: u32,
    pub bond: u64,
    pub sealed: bool,
    pub sealed_ts: i64,
    pub sealed_slot: u64,
    pub min_target_bps: u32,
    pub status: u8,
    pub outcome: u8,
    pub tail_pool: u64,
    pub fade_pool: u64,
    pub crank: Pubkey,
    pub ticks: u32,
    pub last_tick_ts: i64,
    pub max_tick_gap_s: u32,
    pub lock_ts: i64,
    pub lock_slot: u64,
    pub end_ts: i64,
    pub settled_ts: i64,
    pub refund: bool,
    pub caller_cut: u64,
    pub cut_paid: bool,
    pub revealed_coin: u8,
    pub revealed_side: u8,
    pub revealed_target_bps: u32,
    pub revealed_salt: [u8; 32],
    pub entry_price: i64,
    pub exit_price: i64,
    pub receipts_ok: bool,
    #[max_len(48)]
    pub positions: Vec<Position>,
    pub bump: u8,
    pub second: SecondChance,
    pub bell_prices: [i64; COINS],
}

/// After a miss, one tailer drawn by VRF gets their stake back out of the caller's bond.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Default, InitSpace)]
pub struct SecondChance {
    pub prize: u64,
    pub state: u8,
    pub asked_ts: i64,
    pub winner: Pubkey,
    pub randomness: [u8; 32],
}
pub mod draw { pub const NONE: u8 = 0; pub const READY: u8 = 1; pub const ASKED: u8 = 2; pub const DRAWN: u8 = 3; pub const PAID: u8 = 4; }

#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub owner: Pubkey,
    pub bump: u8,
}

/// Collects half the bond of every missed call.
#[account]
#[derive(InitSpace)]
pub struct Pot {
    pub admin: Pubkey,
    pub total: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct VolBook {
    pub admin: Pubkey,
    pub crank: Pubkey,
    pub m_x10: u16,
    pub samples: u32,
    pub last_ts: i64,
    pub last_price: [i64; 3],
    pub var_bps2: [u64; 3],
    pub bump: u8,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + Vault::INIT_SPACE, seeds = [VAULT_SEED, owner.key().as_ref()], bump)]
    pub vault: Account<'info, Vault>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateVault<'info> {
    pub owner: Signer<'info>,
    /// CHECK: the owner's vault PDA
    #[account(mut, del, seeds = [VAULT_SEED, owner.key().as_ref()], bump)]
    pub vault: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED, owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
#[instruction(args: CreateCallArgs)]
pub struct CreateCall<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(init, payer = caller, space = 8 + Call::INIT_SPACE, seeds = [CALL_SEED, caller.key().as_ref(), &args.id.to_le_bytes()], bump)]
    pub call: Account<'info, Call>,
    #[account(init, payer = caller, space = 8 + Market::INIT_SPACE, seeds = [MARKET_SEED, call.key().as_ref()], bump)]
    pub market: Account<'info, Market>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(id: u64)]
pub struct DelegateCall<'info> {
    pub caller: Signer<'info>,
    /// CHECK: the call PDA
    #[account(mut, del, seeds = [CALL_SEED, caller.key().as_ref(), &id.to_le_bytes()], bump)]
    pub call: UncheckedAccount<'info>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(id: u64)]
pub struct SealAndDelegate<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    /// CHECK: the call PDA
    #[account(mut, del, seeds = [CALL_SEED, caller.key().as_ref(), &id.to_le_bytes()], bump)]
    pub call: UncheckedAccount<'info>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateMarket<'info> {
    pub caller: Signer<'info>,
    /// CHECK: the call PDA (only its address is used)
    pub call: UncheckedAccount<'info>,
    /// CHECK: the market PDA
    #[account(mut, del, seeds = [MARKET_SEED, call.key().as_ref()], bump)]
    pub market: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct InitVolbook<'info> {
    #[account(mut, address = VOLBOOK_ADMIN @ SealedCallError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + VolBook::INIT_SPACE, seeds = [VOLBOOK_SEED], bump)]
    pub volbook: Account<'info, VolBook>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateVolbook<'info> {
    pub admin: Signer<'info>,
    /// CHECK: the volbook PDA
    #[account(mut, del, seeds = [VOLBOOK_SEED], bump)]
    pub volbook: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Seal<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [CALL_SEED, caller.key().as_ref(), &call.id.to_le_bytes()], bump = call.bump, has_one = caller)]
    pub call: Account<'info, Call>,
    #[account(mut, seeds = [MARKET_SEED, call.key().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(seeds = [VOLBOOK_SEED], bump = volbook.bump)]
    pub volbook: Account<'info, VolBook>,
    /// CHECK: ephemeral permission PDA for the call, checked by seeds
    #[account(mut, seeds = [PERMISSION_SEED, call.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct StartCrank<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: Hydra crank PDA, checked in the handler
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Hydra ephemeral program
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Back<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED, owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Tick<'info> {
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, address = market.call)]
    pub call: Account<'info, Call>,
    /// CHECK: checked in read_price
    pub feed_sol: UncheckedAccount<'info>,
    /// CHECK: checked in read_price
    pub feed_btc: UncheckedAccount<'info>,
    /// CHECK: checked in read_price
    pub feed_eth: UncheckedAccount<'info>,
    /// CHECK: ephemeral permission PDA for the call
    #[account(mut, seeds = [PERMISSION_SEED, call.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: instructions sysvar, read to verify the Hydra crank caller
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    #[account(mut, seeds = [POT_SEED], bump = pot.bump)]
    pub pot: Account<'info, Pot>,
}

#[derive(Accounts)]
pub struct InitPot<'info> {
    #[account(mut, address = POT_ADMIN @ SealedCallError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Pot::INIT_SPACE, seeds = [POT_SEED], bump)]
    pub pot: Account<'info, Pot>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegatePot<'info> {
    pub admin: Signer<'info>,
    /// CHECK: the pot PDA
    #[account(mut, del, seeds = [POT_SEED], bump)]
    pub pot: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct DrawPot<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [POT_SEED], bump = pot.bump, has_one = admin)]
    pub pot: Account<'info, Pot>,
    #[account(mut, seeds = [VAULT_SEED, admin.key().as_ref()], bump = vault.bump, constraint = vault.owner == admin.key())]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct Rescue<'info> {
    pub anyone: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED, owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct ClaimSecondChance<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED, owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [POT_SEED], bump = pot.bump)]
    pub pot: Account<'info, Pot>,
}

#[vrf]
#[derive(Accounts)]
pub struct AskDraw<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: the VRF queue inside the rollup
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct FinishDraw<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
}

#[commit]
#[derive(Accounts)]
pub struct CommitRecord<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.call.as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, address = market.call)]
    pub call: Account<'info, Call>,
}

#[commit]
#[derive(Accounts)]
pub struct CashOut<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED, owner.key().as_ref()], bump = vault.bump, has_one = owner)]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct Tune<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [VOLBOOK_SEED], bump = volbook.bump, has_one = admin)]
    pub volbook: Account<'info, VolBook>,
}

#[derive(Accounts)]
pub struct StartVolCrank<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [VOLBOOK_SEED], bump = volbook.bump)]
    pub volbook: Account<'info, VolBook>,
    /// CHECK: Hydra crank PDA, checked in the handler
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Hydra ephemeral program
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct VolTick<'info> {
    #[account(mut, seeds = [VOLBOOK_SEED], bump = volbook.bump)]
    pub volbook: Account<'info, VolBook>,
    /// CHECK: checked in read_price
    pub feed_sol: UncheckedAccount<'info>,
    /// CHECK: checked in read_price
    pub feed_btc: UncheckedAccount<'info>,
    /// CHECK: checked in read_price
    pub feed_eth: UncheckedAccount<'info>,
    /// CHECK: instructions sysvar
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
}

// --------------------------------------------------------------------- events

#[event]
pub struct CallOpened { pub market: Pubkey, pub caller: Pubkey, pub id: u64, pub bell_ts: i64, pub horizon_secs: u32 }
#[event]
pub struct CallSealed { pub market: Pubkey, pub call: Pubkey, pub slot: u64 }
#[event]
pub struct CrankStarted { pub market: Pubkey, pub crank: Pubkey, pub interval_slots: u64, pub iterations: u64 }
#[event]
pub struct Backed { pub market: Pubkey, pub owner: Pubkey, pub side: u8, pub amount: u64, pub slot: u64 }
#[event]
pub struct EntryLocked { pub market: Pubkey, pub slot: u64, pub positions: u8 }
#[event]
pub struct CallSettled { pub market: Pubkey, pub outcome: u8, pub coin: u8, pub side: u8, pub target_bps: u32, pub entry_price: i64, pub exit_price: i64, pub receipts_ok: bool }
#[event]
pub struct Claimed { pub market: Pubkey, pub owner: Pubkey, pub amount: u64 }
#[event]
pub struct SecondChanceDrawn { pub market: Pubkey, pub winner: Pubkey, pub prize: u64 }
#[event]
pub struct CashedOut { pub owner: Pubkey, pub amount: u64 }

#[error_code]
pub enum SealedCallError {
    #[msg("Stake is below the minimum")]
    StakeTooSmall,
    #[msg("Bell or horizon out of range")]
    BadTiming,
    #[msg("This call is already sealed; sealed calls can't be changed")]
    AlreadySealed,
    #[msg("Unknown coin")]
    BadCoin,
    #[msg("Unknown side")]
    BadSide,
    #[msg("Target is below this coin's volatility-scaled minimum")]
    TargetTooSmall,
    #[msg("Fields don't match the hash stored on Solana")]
    CommitmentMismatch,
    #[msg("Market is not open")]
    NotOpen,
    #[msg("The bell has rung; entries are closed")]
    PastBell,
    #[msg("Only the caller can do this")]
    NotCaller,
    #[msg("Crank already started")]
    CrankExists,
    #[msg("Crank address doesn't match")]
    BadCrank,
    #[msg("The call isn't sealed yet")]
    NotSealed,
    #[msg("The caller is already in through the bond")]
    CallerCannotBack,
    #[msg("Not enough balance in the vault")]
    InsufficientFunds,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Market is full")]
    MarketFull,
    #[msg("Market is not settled yet")]
    NotSettled,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Only the admin can do this")]
    NotAdmin,
    #[msg("The clock hasn't been started for this call")]
    NoCrank,
    #[msg("No Tail room left: followers can tail up to half the caller's bond")]
    TailRoomFull,
    #[msg("This market can still settle on its own")]
    NotStalled,
    #[msg("There is no draw to make on this call")]
    NoDraw,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn touch_long_and_short() {
        assert!(target_touched(100_000, 100_050, LONG, 5));
        assert!(!target_touched(100_000, 100_049, LONG, 5));
        assert!(target_touched(100_000, 99_950, SHORT, 5));
        assert!(!target_touched(100_000, 100_050, SHORT, 5));
    }

    #[test]
    fn touch_matches_the_plain_formula() {
        let mut x = 88_172_645_463_325_252u64;
        let mut rnd = |n: u64| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x % n };
        for _ in 0..200_000 {
            let entry = 1_000_000 + rnd(20_000_000_000_000) as i64;
            let price = entry + (entry as i128 * (rnd(4_001) as i128 - 2_000) / 100_000) as i64;
            let (side, bps) = (rnd(2) as u8, 1 + rnd(MAX_TARGET_BPS as u64) as u32);
            let moved = (price as i128 - entry as i128) * 10_000 * if side == LONG { 1 } else { -1 };
            assert_eq!(target_touched(entry, price, side, bps), moved >= bps as i128 * entry as i128);
        }
    }
    fn pools(hit: bool, bond: u64, t: u64, f: u64) -> Pools {
        Pools { hit, refund: false, bond, tail_followers: t, fade: f, cut: if hit { f * CALLER_CUT_PCT / 100 } else { 0 } }
    }
    /// The worked example in the README: bond 0.30, followers tail 0.05, faders 0.20.
    #[test]
    fn readme_example() {
        let (bond, tail, fade) = (300_000_000u64, 50_000_000u64, 200_000_000u64);
        let hit = pools(true, bond, tail, fade);
        assert_eq!(hit.payout(TAIL, bond).unwrap() + hit.cut, 474_285_714); // caller 0.474
        assert_eq!(hit.payout(TAIL, tail).unwrap(), 75_714_285); // tailer 0.076
        let miss = pools(false, bond, tail, fade);
        assert_eq!(miss.payout(FADE, fade).unwrap(), 400_000_000);
        assert_eq!(penalty_of(bond), 150_000_000);
        assert_eq!(prize_of(bond, tail).min(tail), 50_000_000); // the drawn tailer gets 0.05 back
    }
    #[test]
    fn hit_pays_tail_and_the_caller() {
        let p = pools(true, 2_000_000_000, 1_000_000_000, 3_000_000_000);
        assert_eq!(p.payout(TAIL, 2_000_000_000).unwrap(), 3_800_000_000);
        assert_eq!(p.payout(TAIL, 1_000_000_000).unwrap(), 1_900_000_000);
        assert_eq!(p.payout(FADE, 3_000_000_000).unwrap(), 0);
    }
    #[test]
    fn miss_pays_fade_and_costs_the_caller_half_the_bond() {
        let p = pools(false, 100, 40, 50);
        assert_eq!(p.payout(TAIL, 100).unwrap(), 0);
        assert_eq!(p.payout(TAIL, 40).unwrap(), 0);
        assert_eq!(p.payout(FADE, 50).unwrap(), 140);
        assert_eq!(pools(false, 100, 0, 50).payout(FADE, 50).unwrap(), 100);
    }
    fn rng(mut x: u64) -> impl FnMut(u64) -> u64 {
        move |m| { x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (x >> 33) % m }
    }
    #[test]
    fn never_pays_out_more_than_the_pools() {
        let mut rnd = rng(7);
        for i in 0..50_000 {
            let bond = rnd(1_000_000) + 1;
            let (t1, t2, f1, f2) = (rnd(bond / 4 + 1), rnd(bond / 4 + 1), rnd(1_000_000) + 1, rnd(1_000_000));
            let p = pools(i % 2 == 0, bond, t1 + t2, f1 + f2);
            let out: u64 = [(TAIL, bond), (TAIL, t1), (TAIL, t2), (FADE, f1), (FADE, f2)].iter().map(|(s, a)| p.payout(*s, *a).unwrap()).sum();
            let leaves = if p.hit { p.cut } else { penalty_of(bond) };
            let held = bond + t1 + t2 + f1 + f2;
            assert!(out + leaves <= held && out + leaves + 5 >= held, "conserved up to rounding");
        }
    }
    /// A caller who knows the call will miss, and also plays Tail and Fade from other wallets,
    /// never ends up ahead, for any mix of stakes the program accepts.
    #[test]
    fn a_caller_cannot_profit_from_a_deliberate_miss() {
        let mut rnd = rng(99);
        for _ in 0..50_000 {
            let bond = rnd(1_000_000) + 1;
            let tail = rnd(bond / 2 + 1); // the program rejects more than this
            let own_tail = rnd(tail + 1);
            let (own_fade, others_fade) = (rnd(1_000_000) + 1, rnd(1_000_000));
            let p = pools(false, bond, tail, own_fade + others_fade);
            // The worst case for everyone else: the caller also wins the second-chance draw.
            let lucky = prize_of(bond, tail).min(own_tail);
            let back = p.payout(TAIL, own_tail).unwrap() + p.payout(FADE, own_fade).unwrap() + lucky;
            assert!(back <= bond + own_tail + own_fade, "bond {bond} tail {tail} own {own_tail}/{own_fade} others {others_fade}");
        }
    }
    #[test]
    fn the_draw_follows_stakes_and_never_picks_the_caller_or_a_fader() {
        let k = |b: u8| Pubkey::new_from_array([b; 32]);
        let pos = |o: u8, side: u8, amount: u64| Position { owner: k(o), side, amount, claimed: false };
        let all = [pos(1, TAIL, 1_000), pos(2, FADE, 500), pos(3, TAIL, 30), pos(4, TAIL, 10)];
        let (mut rnd, mut wins) = (rng(3), [0u32; 5]);
        for _ in 0..40_000 {
            let mut r = [0u8; 32];
            r.iter_mut().for_each(|b| *b = rnd(256) as u8);
            wins[drawn_tailer(&all, &r).unwrap().to_bytes()[0] as usize] += 1;
        }
        assert_eq!((wins[1], wins[2]), (0, 0));
        assert!((29_000..31_000).contains(&wins[3]) && wins[3] + wins[4] == 40_000, "{wins:?}");
        assert!(drawn_tailer(&all[..2], &[9; 32]).is_none());
        assert_eq!([1u8, 2, 3, 4].map(|o| tailed_by(&all, &k(o))), [0, 0, 30, 10]);
        assert!(prize_of(200, 0) == 0 && prize_of(200, 40) == 50 && prize_of(200, 80) == 20 && prize_of(200, 100) == 0);
    }
    #[test]
    fn commitment_changes_with_any_field() {
        let s = [7u8; 32];
        let a = commitment_of(0, LONG, 50, &s);
        assert_ne!(a, commitment_of(1, LONG, 50, &s));
        assert_ne!(a, commitment_of(0, SHORT, 50, &s));
        assert_ne!(a, commitment_of(0, LONG, 51, &s));
    }
}
