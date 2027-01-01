#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
R=${RUSTC:-rustc}
tmp=$(mktemp -d)
trap 'rm -f "$tmp/checks" "$tmp/cert"; rmdir "$tmp"' EXIT
for variant in plus apex; do
  (
    cd "$variant"
    cp ../black.dat ../white.dat ../eval.bin ./
    flags=()
    if [ "$variant" = apex ]; then flags=(--cfg arena_clock); fi
    "$R" --edition 2021 -C opt-level=3 --target wasm32-unknown-unknown -C codegen-units=1 --crate-type cdylib -C panic=abort -C strip=symbols -C link-arg=-zstack-size=8388608 --cfg net -C target-feature=+simd128 engine.rs "${flags[@]}" -o max.wasm
    "$R" --edition 2021 -O --test --cfg net -C target-cpu=native engine.rs -o "$tmp/checks"
    RUST_MIN_STACK=16777216 "$tmp/checks"
    "$R" --edition 2021 -O --cfg net -C target-cpu=native certificate.rs -o "$tmp/cert"
    "$tmp/cert"
  )
done
cd apex
"$R" --edition 2021 -O -Awarnings --target wasm32-unknown-unknown --crate-type cdylib -C panic=abort -C strip=symbols -C link-arg=-zstack-size=4194304 responses.rs -o responses.wasm

