//! Test only. A hostile program: anyone can call it with any account, and it returns
//! one byte of that account's data as its error code (0x4000 + byte). If the rollup
//! lets it run against a sealed call, `scripts/attack.ts` can read the call.
#![no_std]
use pinocchio::{account_info::AccountInfo, default_allocator, nostd_panic_handler, program_entrypoint, program_error::ProgramError, pubkey::Pubkey, ProgramResult};

program_entrypoint!(leak);
default_allocator!();
#[cfg(target_os = "solana")]
nostd_panic_handler!();

fn leak(_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let account = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    let offset = u16::from_le_bytes([data[0], data[1]]) as usize;
    let bytes = account.try_borrow_data()?;
    let byte = bytes.get(offset).ok_or(ProgramError::AccountDataTooSmall)?;
    Err(ProgramError::Custom(0x4000 + *byte as u32))
}
