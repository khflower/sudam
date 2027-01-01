set -eu
cd "$(dirname "$0")"
R="${RUSTC:-rustc}"
"$R" --edition 2021 -O -C panic=abort --target wasm32-unknown-unknown --crate-type cdylib -C strip=symbols -C link-arg=-zstack-size=4194304 engine.rs -o rules.wasm
"$R" --edition 2021 -O -C panic=abort --target wasm32-unknown-unknown --crate-type cdylib -C strip=symbols -C link-arg=-zstack-size=4194304 --cfg net -C target-feature=+simd128 engine.rs -o sudam.wasm
