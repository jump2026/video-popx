#!/usr/bin/env bash
set -euo pipefail
# Offline application startup uses the committed binaries; this is only for
# maintainers rebuilding the pinned Emscripten 3.1.69 artifact.
repo_dir=$(cd "$(dirname "$0")/.." && pwd)
build_dir=$(mktemp -d /tmp/popx-director-ammo-build-XXXXXX)
git clone https://github.com/kripken/ammo.js.git "$build_dir/source"
git -C "$build_dir/source" checkout 0f92865b2f2cff3602ff2cf203101cde0edf2c37
git -C "$build_dir/source" apply "$repo_dir/scripts/vendor/ammo-director.patch"
emcmake cmake -S "$build_dir/source" -B "$build_dir/build" -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build "$build_dir/build" --target ammo-wasm --parallel 2
install -m 644 "$build_dir/build/ammo.wasm.js" "$repo_dir/assets/director/physics/ammo.mjs"
install -m 644 "$build_dir/build/ammo.wasm.wasm" "$repo_dir/assets/director/physics/ammo.wasm.wasm"
node "$repo_dir/scripts/check-director-native-physics.ts"
