#!/usr/bin/env bash
# Zorin OS 17 & 18 setup script for ORION
# Installs runtime dependencies for AppImage, GNOME Keyring, screen automation (X11/Wayland),
# and binds the hardware Copilot key (<Super><Shift>F23 / XF86Assistant) to `orion --talk`.

set -euo pipefail

echo "==> Installing Zorin OS runtime dependencies for ORION..."
sudo apt-get update
sudo apt-get install -y \
  libsecret-tools \
  xdotool \
  wmctrl \
  xclip \
  scrot \
  tesseract-ocr \
  libasound2 \
  xdg-utils

# FUSE 2 package name differs between Zorin OS 17 (libfuse2) and Zorin OS 18 (libfuse2t64)
sudo apt-get install -y libfuse2t64 2>/dev/null || sudo apt-get install -y libfuse2

ORION_BIN="${HOME}/Applications/ORION.AppImage"
if ! [ -x "$ORION_BIN" ] && command -v orion >/dev/null 2>&1; then
  ORION_BIN="$(command -v orion)"
fi

if command -v gsettings >/dev/null 2>&1; then
  echo "==> Configuring Copilot key shortcut (<Super><Shift>F23) -> $ORION_BIN --talk"
  BASE="/org/gnome/settings-daemon/plugins/media-keys"
  PATH_ID="${BASE}/custom-keybindings/orion-copilot/"
  EXISTING="$(gsettings get org.gnome.settings-daemon.plugins.media-keys custom-keybindings 2>/dev/null || echo "@as []")"
  if ! printf '%s' "$EXISTING" | grep -q "$PATH_ID"; then
    if [ "$EXISTING" = "@as []" ] || [ "$EXISTING" = "[]" ]; then
      gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings "['${PATH_ID}']"
    else
      gsettings set org.gnome.settings-daemon.plugins.media-keys custom-keybindings "${EXISTING%]*}, '${PATH_ID}']"
    fi
  fi
  gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${PATH_ID}" name "ORION Voice (Copilot Key)"
  gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${PATH_ID}" command "\"${ORION_BIN}\" --talk"
  gsettings set "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${PATH_ID}" binding "<Super><Shift>F23"
fi

echo "==> Done! Launch ORION and say \"Hey ORION\" or press your Copilot key."
