#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
RUST_DIR="$ROOT_DIR/rust"
FRONTEND_WASM_DIR="$ROOT_DIR/js/wasm"

mkdir -p "$FRONTEND_WASM_DIR"

cd "$RUST_DIR"

cargo build --target wasm32-unknown-unknown --release

WASM_ARTIFACT="target/wasm32-unknown-unknown/release/rust_sim.wasm"

if [ ! -f "$WASM_ARTIFACT" ]; then
  echo "Не удалось найти собранный wasm-файл: $WASM_ARTIFACT" >&2
  exit 1
fi

wasm-bindgen "$WASM_ARTIFACT" --out-dir "$FRONTEND_WASM_DIR" --target web

echo "Wasm-артефакты скопированы в $FRONTEND_WASM_DIR"

cd "$ROOT_DIR/js"
npm start