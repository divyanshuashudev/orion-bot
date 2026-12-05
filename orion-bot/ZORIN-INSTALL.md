# Installing & Auto-Updating ORION on Zorin OS (17 & 18)

## 1. One-Line Install Command (Recommended)

Replace `YOUR_USERNAME` with your GitHub username and run in Terminal on Zorin OS:

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/orion-bot/main/get.sh | bash -s -- YOUR_USERNAME/orion-bot
```

What this single command does automatically:
1. Clones or updates your `orion-bot` GitHub repository in `~/.local/share/orion-repo`.
2. Installs Zorin OS dependencies (`libwebkit2gtk-4.1-0`, `libasound2t64` or `libasound2`, `libfuse2t64` or `libfuse2`, `libayatana-appindicator3-1`, `libsecret-tools`, `xdotool`, `wmctrl`, `xclip`, `scrot`, `tesseract-ocr`).
3. Downloads `ORION-linux-x64.AppImage` from your GitHub Releases — or builds it locally on Zorin OS if no CI release exists yet.
4. Creates `~/.local/bin/orion` (with `WEBKIT_DISABLE_DMABUF_RENDERER=1` so the overlay never renders invisible on Zorin OS), adds the **ORION** icon and entry to your Zorin Menu (`~/.local/bin/orion --panel`), binds `<Super><Shift>F23` (Copilot key) to `orion --talk`, enables `orion-updater.timer`, and opens the ORION panel.

## 2. How to Check If ORION Is Installed & Why It Might Not Show Up

Run in Terminal:

```bash
ls -la ~/Applications/ORION.AppImage ~/.local/bin/orion ~/.local/share/applications/orion.desktop
systemctl --user status orion-updater.timer --no-pager || true
```

If `~/Applications/ORION.AppImage` exists but nothing appeared on screen:
- Launch `~/.local/bin/orion --panel` (sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` and opens the settings panel directly).
- On Zorin OS GNOME, ORION starts in the system tray / background unless `--panel` is opened or **"Hey ORION"** / the **Copilot key** summons it. Enable **"Zorin AppIndicators"** in Extension Manager if the tray icon is hidden.

## 3. Auto-Updating Whenever You Push to GitHub

Every push to `main` builds a fresh Zorin OS `AppImage` via `.github/workflows/zorin-auto-update.yml`. Your Zorin OS timer runs `~/.local/bin/orion-update` every 15 minutes automatically, or you can run `~/.local/bin/orion-update` anytime for an instant update.
