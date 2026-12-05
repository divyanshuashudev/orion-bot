#!/usr/bin/env bash
# ORION Auto-Updater for Zorin OS
# Checks your GitHub `orion-bot` repository and rolling `latest` release,
# downloads/rebuilds any update, swaps ORION.AppImage in place, and restarts if running.

set -euo pipefail

CFG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/orion"
APP_DIR="${ORION_APP_DIR:-$HOME/Applications}"
APPIMAGE="$APP_DIR/ORION.AppImage"
REPO_PATH_FILE="$CFG_DIR/repo.path"
REPO_SLUG_FILE="$CFG_DIR/repo.slug"
SHA_FILE="$CFG_DIR/installed-sha"
FORCE=0

if [ "${1:-}" = "--force" ]; then
  FORCE=1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR=""
if [ -f "$REPO_PATH_FILE" ]; then
  REPO_DIR="$(cat "$REPO_PATH_FILE")"
elif [ -d "$SCRIPT_DIR/.git" ]; then
  REPO_DIR="$SCRIPT_DIR"
fi

mkdir -p "$CFG_DIR" "$APP_DIR"

detect_slug() {
  if [ -n "${ORION_REPO:-}" ]; then
    echo "$ORION_REPO"
    return 0
  fi
  if [ -n "$REPO_DIR" ] && [ -d "$REPO_DIR/.git" ]; then
    local url
    url="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
    if [[ "$url" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
      echo "${BASH_REMATCH[1]}"
      return 0
    fi
  fi
  if [ -f "$REPO_SLUG_FILE" ]; then
    cat "$REPO_SLUG_FILE"
    return 0
  fi
  return 1
}

REPO_SLUG="$(detect_slug || true)"
INSTALLED_SHA=""
if [ -f "$SHA_FILE" ]; then
  INSTALLED_SHA="$(cat "$SHA_FILE")"
fi

WAS_RUNNING=0
if pgrep -f "$APPIMAGE" >/dev/null 2>&1 || pgrep -x "ORION" >/dev/null 2>&1 || pgrep -x "orion" >/dev/null 2>&1 || pgrep -x "jarvis" >/dev/null 2>&1; then
  WAS_RUNNING=1
fi

UPDATED=0
NEW_SHA="$INSTALLED_SHA"

# 1. Check rolling GitHub Release built automatically on push by .github/workflows/zorin-auto-update.yml
if [ -n "$REPO_SLUG" ]; then
  echo "$REPO_SLUG" > "$REPO_SLUG_FILE"
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT

  RELEASE_SHA=""
  VER_URL="https://github.com/$REPO_SLUG/releases/download/latest/orion-version.json"
  if curl -fsSL "$VER_URL" -o "$TMP_DIR/orion-version.json" 2>/dev/null; then
    RELEASE_SHA="$(sed -n 's/.*"sha"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$TMP_DIR/orion-version.json" | head -n1)"
  elif command -v gh >/dev/null 2>&1; then
    if gh release download latest -R "$REPO_SLUG" -p orion-version.json -D "$TMP_DIR" 2>/dev/null; then
      RELEASE_SHA="$(sed -n 's/.*"sha"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$TMP_DIR/orion-version.json" | head -n1)"
    fi
  fi

  if [ -n "$RELEASE_SHA" ] && { [ "$FORCE" -eq 1 ] || [ "$RELEASE_SHA" != "$INSTALLED_SHA" ] || [ ! -x "$APPIMAGE" ]; }; then
    echo "==> New ORION build found on GitHub ($REPO_SLUG @ ${RELEASE_SHA:0:7}). Downloading..."
    APP_URL="https://github.com/$REPO_SLUG/releases/download/latest/ORION-linux-x64.AppImage"
    if curl -fL --progress-bar "$APP_URL" -o "$TMP_DIR/ORION.AppImage" 2>/dev/null || { command -v gh >/dev/null 2>&1 && gh release download latest -R "$REPO_SLUG" -p ORION-linux-x64.AppImage -D "$TMP_DIR" && mv "$TMP_DIR/ORION-linux-x64.AppImage" "$TMP_DIR/ORION.AppImage"; }; then
      pkill -f "$APPIMAGE" >/dev/null 2>&1 || true
      pkill -x "ORION" >/dev/null 2>&1 || true
      pkill -x "jarvis" >/dev/null 2>&1 || true
      chmod +x "$TMP_DIR/ORION.AppImage"
      mv -f "$TMP_DIR/ORION.AppImage" "$APPIMAGE"
      NEW_SHA="$RELEASE_SHA"
      UPDATED=1
    fi
  fi
fi

# 2. Fallback: pull git commits directly and rebuild locally if no newer prebuilt release was installed
if [ "$UPDATED" -eq 0 ] && [ -n "$REPO_DIR" ] && [ -d "$REPO_DIR/.git" ]; then
  git -C "$REPO_DIR" fetch origin --quiet || true
  BRANCH="$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  LOCAL_SHA="$(git -C "$REPO_DIR" rev-parse HEAD 2>/dev/null || true)"
  REMOTE_SHA="$(git -C "$REPO_DIR" rev-parse "origin/$BRANCH" 2>/dev/null || true)"

  if [ -n "$REMOTE_SHA" ] && { [ "$FORCE" -eq 1 ] || [ "$LOCAL_SHA" != "$REMOTE_SHA" ] || [ "$REMOTE_SHA" != "$INSTALLED_SHA" ] || [ ! -x "$APPIMAGE" ]; }; then
    echo "==> Syncing source changes from $REPO_DIR ($BRANCH -> ${REMOTE_SHA:0:7})..."
    git -C "$REPO_DIR" pull --ff-only origin "$BRANCH"

    if [ -d "$REPO_DIR/showcase/tauri/sidecar" ] && command -v npm >/dev/null 2>&1; then
      (cd "$REPO_DIR/showcase/tauri/sidecar" && npm ci --omit=dev >/dev/null 2>&1 || npm install --omit=dev >/dev/null 2>&1 || true)
    fi

    if [ -f "$HOME/.cargo/env" ]; then
      # shellcheck disable=SC1091
      source "$HOME/.cargo/env"
    fi

    if command -v cargo >/dev/null 2>&1 && cargo tauri --version >/dev/null 2>&1; then
      echo "==> Rebuilding ORION AppImage locally on Zorin OS..."
      (
        cd "$REPO_DIR/showcase/tauri"
        chmod +x build.sh
        export TAURI_BUNDLES=appimage
        if [ ! -e /dev/fuse ]; then
          export APPIMAGE_EXTRACT_AND_RUN=1
        fi
        ./build.sh --target x86_64-unknown-linux-gnu
      )
      BUILT_APPIMAGE="$(
        ls "$REPO_DIR"/showcase/tauri/src-tauri/target/x86_64-unknown-linux-gnu/release/bundle/appimage/*.AppImage \
           "$REPO_DIR"/showcase/tauri/src-tauri/target/release/bundle/appimage/*.AppImage \
           2>/dev/null | head -n1 || true
      )"
      if [ -n "$BUILT_APPIMAGE" ] && [ -f "$BUILT_APPIMAGE" ]; then
        pkill -f "$APPIMAGE" >/dev/null 2>&1 || true
        pkill -x "ORION" >/dev/null 2>&1 || true
        pkill -x "jarvis" >/dev/null 2>&1 || true
        cp "$BUILT_APPIMAGE" "$APPIMAGE.new"
        chmod +x "$APPIMAGE.new"
        mv -f "$APPIMAGE.new" "$APPIMAGE"
        NEW_SHA="$REMOTE_SHA"
        UPDATED=1
      fi
    else
      echo "==> Source updated to ${REMOTE_SHA:0:7}. Waiting for GitHub Actions build or install Rust + tauri-cli to rebuild locally."
    fi
  fi
fi

if [ "$UPDATED" -eq 1 ]; then
  printf '%s\n' "$NEW_SHA" > "$SHA_FILE"
  echo "==> ORION updated cleanly to ${NEW_SHA:0:7} at $APPIMAGE"
  if [ "$WAS_RUNNING" -eq 1 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    ORION_LAUNCH="${HOME}/.local/bin/orion"
    [ -x "$ORION_LAUNCH" ] || ORION_LAUNCH="$APPIMAGE"
    nohup "$ORION_LAUNCH" >/dev/null 2>&1 &
    echo "==> Restarted ORION."
  fi
else
  echo "==> ORION is already up to date."
fi
