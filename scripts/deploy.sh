#!/usr/bin/env bash
# Build for SBPF v3 (devnet rejects older) and deploy with a 4.x Solana CLI. Wait for live calls to settle first:
# an upgrade can stop a running clock.
set -euo pipefail
cd "$(dirname "$0")/.."
SOLANA="${SOLANA_CLI:-solana}"
mkdir -p target/deploy && cp keys/sealed_call-keypair.json target/deploy/sealed_call-keypair.json
anchor build --ignore-keys -p sealed_call
cargo build-sbf --arch v3 --tools-version v1.59 --sbf-out-dir target/v3 --manifest-path programs/sealed-call/Cargo.toml
cp target/idl/sealed_call.json client/idl.json
RPC=https://rpc.magicblock.app/devnet
PROGRAM=$("$SOLANA" address -k keys/sealed_call-keypair.json)
HAVE=$("$SOLANA" program show "$PROGRAM" -u "$RPC" | sed -n 's/Data Length: \([0-9]*\).*/\1/p'); NEED=$(stat -c%s target/v3/sealed_call.so)
[ "$NEED" -gt "${HAVE:-0}" ] && [ -n "$HAVE" ] && "$SOLANA" program extend "$PROGRAM" $((NEED - HAVE + 20480)) -k keys/admin.json -u "$RPC"
"$SOLANA" program deploy target/v3/sealed_call.so --program-id keys/sealed_call-keypair.json -k keys/admin.json -u "$RPC" --use-rpc
