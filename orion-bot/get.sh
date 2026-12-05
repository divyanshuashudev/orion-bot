#!/usr/bin/env bash
# One-line ORION installer for Zorin OS (17 & 18) and Linux:
#   curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/orion-bot/main/get.sh | bash -s -- YOUR_USERNAME/orion-bot

set -euo pipefail
say()  { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$1" >&2; exit "${2:-1}"; }
have() { command -v "$1" >/dev/null 2>&1; }

REPO_ARG="${1:-}"
REPO="${ORION_REPO:-}"
if [ -n "$REPO_ARG" ] && [[ "$REPO_ARG" != -* ]]; then
  REPO="$REPO_ARG"
fi

if [ -z "$REPO" ] && [ -d .git ]; then
  ORIGIN_URL="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$ORIGIN_URL" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
    REPO="${BASH_REMATCH[1]}"
  fi
fi

if [ -z "$REPO" ] || [[ "$REPO" == *YOUR_USERNAME* ]]; then
  die "Pass your GitHub repo slug: curl -fsSL https://raw.githubusercontent.com/<USER>/orion-bot/main/get.sh | bash -s -- <USER>/orion-bot" 64
fi

if [ "$(id -u)" -eq 0 ]; then
  die "Please run as your normal user (not sudo)." 1
fi

have curl || die "curl is missing. Install it with: sudo apt install -y curl" 69
have git  || { say "==> Installing git..."; sudo apt-get update && sudo apt-get install -y git; }

REPO_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/orion-repo"
if [ -d "$REPO_DIR/.git" ]; then
  say "==> Updating existing clone in $REPO_DIR..."
  git -C "$REPO_DIR" remote set-url origin "https://github.com/$REPO.git"
  git -C "$REPO_DIR" fetch origin --quiet || true
  git -C "$REPO_DIR" pull --ff-only || true
else
  say "==> Cloning https://github.com/$REPO.git into $REPO_DIR..."
  mkdir -p "$(dirname "$REPO_DIR")"
  git clone "https://github.com/$REPO.git" "$REPO_DIR"
fi

cd "$REPO_DIR"
if [ ! -f zorin-setup.sh ]; then
  die "zorin-setup.sh not found in $REPO. Push the updated orion-bot files to main first." 1
fi

chmod +x zorin-setup.sh
exec ./zorin-setup.sh
