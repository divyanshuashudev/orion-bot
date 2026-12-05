#!/usr/bin/env bash
# ORION installer & Zorin OS setup for Linux (Zorin OS 17 & 18) and macOS.

set -euo pipefail
say()  { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$1" >&2; exit "${2:-1}"; }
have() { command -v "$1" >/dev/null 2>&1; }

asset_for() {
  case "$1" in
    Darwin-arm64) echo "ORION-macos-arm64.dmg" ;;
    Darwin-x86_64) echo "ORION-macos-x64.dmg" ;;
    Linux-x86_64) echo "ORION-linux-x64.AppImage" ;;
    *) return 1 ;;
  esac
}

configure_zorin_shortcuts() {
  local bin="$1"
  if have gsettings; then
    local base="/org/gnome/settings-daemon/plugins/media-keys"
    local path="${base}/custom-keybindings/orion-copilot/"
    local existing
    existing="$(gsettings get org.gnome.settings-daemon.plugins.media-keys custom-keybindings 2>/dev/null || echo "@as []")"
    if ! printf '%s' "$existing" | grep -q "$path"; then
      if [ "$existing" = "@as []" ] || [ "$existing" = "[]" ]; then
        gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings "['${path}']" 2>/dev/null || true
      else
        local updated
        updated="${existing%]*}, '${path}']"
        gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings "$updated" 2>/dev/null || true
      fi
    fi
    gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${path}" name "ORION Voice (Copilot Key)" 2>/dev/null || true
    gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${path}" command "\"${bin}\" --talk" 2>/dev/null || true
    gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${path}" binding "<Super><Shift>F23" 2>/dev/null || true
    say "-> Bound Copilot key (<Super><Shift>F23) to \"${bin}\" --talk in GNOME/Zorin OS"
  fi
}

install_linux() {
  local file="$1" open="$2" dir bin apps
  dir="${ORION_APP_DIR:-$HOME/Applications}"
  mkdir -p "$dir"
  bin="$dir/ORION.AppImage"
  apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$apps"
  pkill -f "$bin" >/dev/null 2>&1 || true
  say "-> installing to $bin"
  cp "$file" "$bin.new"
  chmod +x "$bin.new"
  mv -f "$bin.new" "$bin"
  cat > "$apps/orion.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=ORION
Comment=ORION AI desktop companion for Zorin OS
Exec="$bin" %U
Terminal=false
Categories=Utility;
EOF

  # Zorin OS 17/18 dependencies for AppImage FUSE, keyring secrets, and screen automation.
  local missing=()
  if ! ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then missing+=("libfuse2t64 or libfuse2"); fi
  have secret-tool || missing+=("libsecret-tools")
  have xdotool || missing+=("xdotool")
  have wmctrl || missing+=("wmctrl")
  have xclip || missing+=("xclip")
  have scrot || missing+=("scrot")
  have tesseract || missing+=("tesseract-ocr")
  if [ "${#missing[@]}" -gt 0 ]; then
    warn "Recommended Zorin OS packages missing: ${missing[*]}"
    say "   Run: sudo apt update && sudo apt install -y libsecret-tools xdotool wmctrl xclip scrot tesseract-ocr libfuse2t64 || sudo apt install -y libfuse2"
  fi

  configure_zorin_shortcuts "$bin"

  if [ "$open" -eq 1 ]; then
    if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      nohup "$bin" >/dev/null 2>&1 &
    else
      say "No desktop session found; start ORION from your app menu."
    fi
  fi
  say "ORION is installed in $bin"
}

main() {
  local version="${ORION_VERSION:-}" open=1
  local repo="${ORION_REPO:-${GITHUB_USER:-YOUR_USERNAME}/orion-bot}"
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) version="$2"; shift 2 ;;
      --no-open) open=0; shift ;;
      *) die "unknown option: $1" 64 ;;
    esac
  done
  if [ "$(id -u)" -eq 0 ]; then die "please run as your normal user (not sudo)"; fi
  have curl || die "curl is missing" 69
  local os arch name url tmp
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$arch" in aarch64) arch="arm64" ;; amd64) arch="x86_64" ;; esac
  name="$(asset_for "$os-$arch")" || die "unsupported platform $os $arch" 1
  url="${ORION_URL:-}"
  if [ -z "$url" ]; then
    if [ -n "$version" ]; then url="https://github.com/$repo/releases/download/$version/$name"
    else url="https://github.com/$repo/releases/latest/download/$name"
    fi
  fi
  tmp="$(mktemp -d)"
  trap "rm -rf '$tmp'" EXIT INT TERM
  say "ORION installer"
  say "-> downloading $url"
  curl -fL --progress-bar "$url" -o "$tmp/$name" || die "download failed: $url" 1
  if [ "$os" = Linux ]; then install_linux "$tmp/$name" "$open"; fi
}

main "$@"
