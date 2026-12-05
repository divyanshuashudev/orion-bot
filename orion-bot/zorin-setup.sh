#!/usr/bin/env bash
# Zorin OS 17 & 18 full installer + GitHub auto-updater setup for ORION.
# Run inside your cloned `orion-bot` folder:
#   chmod +x zorin-setup.sh && ./zorin-setup.sh

set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "Please run ./zorin-setup.sh as your normal Zorin OS user (not sudo)."
  exit 1
fi

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CFG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/orion"
APP_DIR="${ORION_APP_DIR:-$HOME/Applications}"
APPIMAGE="$APP_DIR/ORION.AppImage"
LOCAL_BIN="$HOME/.local/bin"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/128x128/apps"
SYSTEMD_USER_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

mkdir -p "$CFG_DIR" "$APP_DIR" "$LOCAL_BIN" "$APPS_DIR" "$ICONS_DIR" "$SYSTEMD_USER_DIR"
printf '%s\n' "$REPO_DIR" > "$CFG_DIR/repo.path"

echo "==> [1/6] Installing Zorin OS runtime dependencies for ORION..."
sudo apt-get update
sudo apt-get install -y \
  curl \
  git \
  libwebkit2gtk-4.1-0 \
  libsecret-tools \
  xdotool \
  wmctrl \
  xclip \
  scrot \
  tesseract-ocr \
  libayatana-appindicator3-1 \
  xdg-utils

# Audio and FUSE 2 package names differ between Zorin OS 17 (Ubuntu 22.04) and Zorin OS 18 (Ubuntu 24.04 t64 transition)
sudo apt-get install -y libasound2t64 2>/dev/null || sudo apt-get install -y libasound2
sudo apt-get install -y libfuse2t64 2>/dev/null || sudo apt-get install -y libfuse2 || true

# Optional Wayland helpers (non-fatal if unavailable on Zorin OS Core X11)
sudo apt-get install -y ydotool grim wtype >/dev/null 2>&1 || true

# Detect GitHub owner/repo automatically from git origin
ORIGIN_URL="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
if [[ "$ORIGIN_URL" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
  printf '%s\n' "${BASH_REMATCH[1]}" > "$CFG_DIR/repo.slug"
  echo "==> Detected GitHub repository: ${BASH_REMATCH[1]}"
fi

echo "==> [2/6] Installing auto-updater command ($LOCAL_BIN/orion-update)..."
chmod +x "$REPO_DIR/orion-update.sh"
cp "$REPO_DIR/orion-update.sh" "$LOCAL_BIN/orion-update"
chmod +x "$LOCAL_BIN/orion-update"

echo "==> [3/6] Downloading prebuilt ORION AppImage or building from source..."
if ! "$LOCAL_BIN/orion-update" --force || [ ! -x "$APPIMAGE" ]; then
  echo "==> No GitHub Actions release found yet; installing build dependencies to compile ORION locally on Zorin OS..."
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev \
    build-essential \
    file \
    libxdo-dev \
    libssl-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
    libasound2-dev \
    patchelf \
    gstreamer1.0-plugins-base \
    gstreamer1.0-plugins-good

  if ! command -v node >/dev/null 2>&1; then
    echo "==> Installing Node.js 22..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi

  if ! command -v cargo >/dev/null 2>&1; then
    echo "==> Installing Rust toolchain..."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  fi
  if [ -f "$HOME/.cargo/env" ]; then
    # shellcheck disable=SC1091
    source "$HOME/.cargo/env"
  fi

  if ! cargo tauri --version >/dev/null 2>&1; then
    cargo install tauri-cli --version "^2" --locked
  fi

  (
    cd "$REPO_DIR/showcase/tauri/sidecar"
    npm ci || npm install
  )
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
  if [ -z "$BUILT_APPIMAGE" ] || [ ! -f "$BUILT_APPIMAGE" ]; then
    echo "error: Local build finished without producing an AppImage." >&2
    exit 1
  fi
  cp "$BUILT_APPIMAGE" "$APPIMAGE"
  chmod +x "$APPIMAGE"
  git -C "$REPO_DIR" rev-parse HEAD > "$CFG_DIR/installed-sha" 2>/dev/null || true
fi

# Install Zorin OS launcher wrapper (fixes WebKitGTK DMABUF blank-overlay issue on Zorin OS 17/18)
cat > "$LOCAL_BIN/orion" <<EOF
#!/usr/bin/env bash
export WEBKIT_DISABLE_DMABUF_RENDERER=1
if [ ! -e /dev/fuse ]; then
  export APPIMAGE_EXTRACT_AND_RUN=1
fi
exec "$APPIMAGE" "\$@"
EOF
chmod +x "$LOCAL_BIN/orion"

if [ -f "$REPO_DIR/showcase/tauri/src-tauri/icons/128x128.png" ]; then
  cp "$REPO_DIR/showcase/tauri/src-tauri/icons/128x128.png" "$ICONS_DIR/orion.png"
fi

echo "==> [4/6] Creating Zorin OS desktop menu launcher..."
cat > "$APPS_DIR/orion.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=ORION
Comment=ORION AI desktop companion for Zorin OS
Exec=$LOCAL_BIN/orion --panel
Icon=orion
Terminal=false
Categories=Utility;Accessory;
StartupNotify=true
EOF
update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true

echo "==> [5/6] Configuring hardware Copilot key (<Super><Shift>F23) -> orion --talk..."
if command -v gsettings >/dev/null 2>&1; then
  BASE="/org/gnome/settings-daemon/plugins/media-keys"
  PATH_ID="${BASE}/custom-keybindings/orion-copilot/"
  EXISTING="$(gsettings get org.gnome.settings-daemon.plugins.media-keys custom-keybindings 2>/dev/null || echo "@as []")"
  if ! printf '%s' "$EXISTING" | grep -q "$PATH_ID"; then
    if [ "$EXISTING" = "@as []" ] || [ "$EXISTING" = "[]" ]; then
      gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings "['${PATH_ID}']" || true
    else
      gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings "${EXISTING%]*}, '${PATH_ID}']" || true
    fi
  fi
  gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${PATH_ID}" name "ORION Voice (Copilot Key)" || true
  gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${PATH_ID}" command "$LOCAL_BIN/orion --talk" || true
  gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${PATH_ID}" binding "<Super><Shift>F23" || true
fi

echo "==> [6/6] Enabling automatic background GitHub updates (systemd user timer every 15 min)..."
cat > "$SYSTEMD_USER_DIR/orion-updater.service" <<EOF
[Unit]
Description=ORION GitHub Auto-Updater
After=network-online.target

[Service]
Type=oneshot
ExecStart=$LOCAL_BIN/orion-update
EOF

cat > "$SYSTEMD_USER_DIR/orion-updater.timer" <<EOF
[Unit]
Description=Check GitHub orion-bot every 15 minutes for ORION updates

[Timer]
OnBootSec=2min
OnUnitActiveSec=15min
Persistent=true

[Install]
WantedBy=timers.target
EOF

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user daemon-reload || true
  systemctl --user enable --now orion-updater.timer || true
fi

echo ""
echo "==> ORION is installed on Zorin OS!"
echo "    AppImage:       $APPIMAGE"
echo "    Launcher:       $LOCAL_BIN/orion"
echo "    Auto-updater:   systemctl --user status orion-updater.timer (checks every 15 min)"
echo "    Manual update:  ~/.local/bin/orion-update"
echo "    Open panel now: ~/.local/bin/orion --panel"
if [ -x "$APPIMAGE" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  nohup "$LOCAL_BIN/orion" --panel >/dev/null 2>&1 &
fi
