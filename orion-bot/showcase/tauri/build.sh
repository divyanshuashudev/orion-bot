#!/bin/bash
# Syncs the shared web files into dist/, builds helpers, and optionally bundles with the Tauri CLI.
# Usage:
#   ./build.sh [--helpers-only] [--target <triple>] [dev]
set -euo pipefail
cd "$(dirname "$0")"

TARGET=""
HELPERS_ONLY=0
MODE=""
EXTRA_ARGS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      TARGET="$2"
      shift 2
      ;;
    --helpers-only)
      HELPERS_ONLY=1
      shift
      ;;
    dev)
      MODE="dev"
      shift
      ;;
    *)
      EXTRA_ARGS+=("$1")
      shift
      ;;
  esac
done

rm -rf dist && mkdir -p dist
cp ../desktop.html dist/
cp -R ../jarvis ../onboarding ../panel dist/
../tauri/sidecar/bundle.sh
../tauri/sidecar/fetch-node.sh ${TARGET:+"$TARGET"}

TRIPLE="${TARGET:-$(rustc -vV | sed -n 's/^host: //p')}"
case "$TRIPLE" in
  *-windows-*)
    mkdir -p src-tauri/binaries
    mkdir -p src-tauri/vcruntime
    sys32="$(cygpath -u "${SYSTEMROOT:-C:\\Windows}")/System32"
    for dll in msvcp140.dll msvcp140_1.dll vcruntime140.dll vcruntime140_1.dll; do cp "$sys32/$dll" src-tauri/vcruntime/; done
    for h in voice hands; do
      cargo build --release --locked --manifest-path "src-tauri/$h-win/Cargo.toml" --target "$TRIPLE"
      cp "src-tauri/$h-win/target/$TRIPLE/release/jarvis-$h.exe" "src-tauri/binaries/jarvis-$h-$TRIPLE.exe"
    done ;;
  *-linux-*)
    mkdir -p src-tauri/binaries
    cargo build --release --locked --manifest-path src-tauri/voice-win/Cargo.toml --target "$TRIPLE"
    cp "src-tauri/voice-win/target/$TRIPLE/release/jarvis-voice" "src-tauri/binaries/jarvis-voice-$TRIPLE"
    cargo build --release --manifest-path src-tauri/hands-linux/Cargo.toml --target "$TRIPLE"
    cp "src-tauri/hands-linux/target/$TRIPLE/release/orion-hands" "src-tauri/binaries/jarvis-hands-$TRIPLE" ;;
esac

if [ "$HELPERS_ONLY" -eq 1 ]; then
  exit 0
fi

cd src-tauri
if [ "$(uname)" = "Darwin" ] && [ -z "${APPLE_SIGNING_IDENTITY:-}" ]; then
  APPLE_SIGNING_IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)"
  [ -n "$APPLE_SIGNING_IDENTITY" ] || APPLE_SIGNING_IDENTITY="$(security find-identity -p codesigning 2>/dev/null | sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) "Jarvis Self-Signed".*/\1/p' | head -1 || true)"
  export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
fi

if [ "$MODE" = "dev" ]; then
  cargo build
else
  HAS_CONFIG=0
  for arg in ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}; do
    case "$arg" in
      --config|--config=*) HAS_CONFIG=1 ;;
    esac
  done
  TAURI_ARGS=()
  [ -n "$TARGET" ] && TAURI_ARGS+=(--target "$TARGET")
  [ -n "${TAURI_BUNDLES:-}" ] && TAURI_ARGS+=(--bundles "$TAURI_BUNDLES")
  if [[ "$TRIPLE" == *-linux-* ]] && [ "$HAS_CONFIG" -eq 0 ]; then
    TAURI_ARGS+=(--config tauri.linux.conf.json)
  fi
  cargo tauri build ${TAURI_ARGS[@]+"${TAURI_ARGS[@]}"} ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}
fi
