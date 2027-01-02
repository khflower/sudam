#!/usr/bin/env bash
# Sudam 5.6.0, 2027-01-02. Renju networks only. Activate emsdk first.
set -euo pipefail
cd "$(dirname "$0")"
build_rapfi() {
  local stem=$1 no_threads=$2 relaxed=$3 suffix=$4
  local out="out-web-$stem" ext
  shift 4
  emcmake cmake -S "$engine_source" -B "$out" -DCMAKE_BUILD_TYPE=Release \
    -DNO_COMMAND_MODULES=ON -DNO_MULTI_THREADING="$no_threads" -DUSE_WASM_SIMD=ON \
    -DUSE_WASM_SIMD_RELAXED="$relaxed" -DUSE_SSE=OFF -DUSE_AVX2=OFF \
    -DUSE_AVX512=OFF -DUSE_BMI2=OFF -DUSE_VNNI=OFF "$@"
  cmake --build "$out" --parallel "${JOBS:-8}"
  if [[ "$stem" = profile ]]; then return; fi
  for ext in js wasm; do
    cp "$(find "$out" -name "rapfi-$suffix.$ext" -print -quit)" "source/$stem.$ext"
  done
  local data
  data="$(find "$out" -name "rapfi-$suffix.data" -print -quit)"
  if [[ "$stem" = rapfi ]]; then
    cp "$data" source/rapfi.data
  else
    cmp "$data" source/rapfi.data
  fi
}
engine_source=vendor/Rapfi
build_rapfi rapfi ON OFF single-simd128
build_rapfi s ON ON single-simd128-relaxed
build_rapfi t OFF OFF multi-simd128
# Compiler feedback is generated locally, using only the included openings.
build_rapfi profile OFF ON multi-simd128-relaxed -DSUDAM_TRAIN=ON
profdata="${LLVM_PROFDATA:-${EMSDK:?Activate emsdk_env.sh}/upstream/bin/llvm-profdata}"
(
  cd out-web-profile
  "${EMSDK_NODE:-node}" ../rapfi-profile.cjs ../source .
  "$profdata" merge training.raw -o web.profdata
)
build_rapfi m OFF ON multi-simd128-relaxed -DSUDAM_PGO="$PWD/out-web-profile/web.profdata"

# Keep the original V2/compatibility builds intact. Only the two V4
# threaded targets use the modified command parser and search.
overlay=$(mktemp -d "$PWD/out-v4-src.XXXXXXXX")
cp -R vendor/Rapfi vendor/Networks "$overlay/"
cp -R vendor/RapfiV4/. "$overlay/Rapfi/"
engine_source="$overlay/Rapfi"
build_rapfi v4t OFF OFF multi-simd128
build_rapfi v4m OFF ON multi-simd128-relaxed -DSUDAM_PGO="$PWD/out-web-profile/web.profdata"
