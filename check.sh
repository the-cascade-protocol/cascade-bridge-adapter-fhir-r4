#!/bin/sh
# The adapter's whole check. CONVERTER, where set, is a checkout of cascade-bridge-rs's
# crates/convert, to build on in place of the commit Cargo.lock names.
set -eu
cd "$(dirname "$0")"
locked=--locked
patch=
if [ -n "${CONVERTER-}" ]; then
  locked=
  patch="patch.\"https://github.com/the-cascade-protocol/cascade-bridge-rs\".cascade-convert.path='$CONVERTER'"
fi

cargo fmt --all --check
cargo ${patch:+--config "$patch"} clippy $locked --all-targets -- -D warnings
cargo ${patch:+--config "$patch"} test $locked
sh crates/wasm/build.sh --fast
node --test tests/*.test.mjs
