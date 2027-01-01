#!/usr/bin/env bash
# Rebuild the browser module and type declarations shipped with the UI.
set -euo pipefail
cd "$(dirname "$0")"
export RUSTUP_TOOLCHAIN=1.100.0
if [[ "$(wasm-bindgen --version)" != 'wasm-bindgen 0.2.129' ]]; then
  echo "Install wasm-bindgen-cli 0.2.129 as described in frontend/rune/README.md" >&2
  exit 1
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
# Keep paths in Rust panic messages independent of a particular workstation.
cargo_root=$(cd "${CARGO_HOME:-$HOME/.cargo}" && pwd -P)
export CARGO_ENCODED_RUSTFLAGS
CARGO_ENCODED_RUSTFLAGS=$(printf '%s\037%s\037%s' \
  "--remap-path-prefix=$(rustc --print sysroot)=/rust" \
  "--remap-path-prefix=$cargo_root=/cargo" \
  "--remap-path-prefix=$(pwd -P)=/desk")
cargo test --locked
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/bondworks_markets.wasm" \
  --target web --out-name desk --out-dir ../src/rune
