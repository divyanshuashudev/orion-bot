# Installing & Auto-Updating ORION on Zorin OS (17 & 18)

## 1. Quick Installation on Zorin OS

Open Terminal on Zorin OS and clone your `orion-bot` repository (replace `YOUR_USERNAME` with your GitHub username):

```bash
git clone https://github.com/YOUR_USERNAME/orion-bot.git
cd orion-bot
chmod +x zorin-setup.sh
./zorin-setup.sh
```

What `zorin-setup.sh` sets up automatically:
1. Installs all Zorin OS runtime dependencies (`libfuse2t64` or `libfuse2`, `libsecret-tools`, `xdotool`, `wmctrl`, `xclip`, `scrot`, `tesseract-ocr`, `libasound2`).
2. Downloads your rolling `ORION-linux-x64.AppImage` from GitHub Releases — or automatically compiles ORION locally on Zorin OS if no CI build exists yet.
3. Installs ORION to `~/Applications/ORION.AppImage` and adds **ORION** to your Zorin Menu.
4. Binds your dedicated PC **Copilot key** (`<Super><Shift>F23`) in GNOME Settings to summon and talk to ORION.
5. Enables a background `systemd --user` timer (`orion-updater.timer`) that checks your GitHub repo every 15 minutes and automatically updates & restarts ORION whenever you push changes.

## 2. How Auto-Updating Works When You Push to GitHub

1. Every time you push commits to `main` (or `master`) in your GitHub `orion-bot` repository, `.github/workflows/zorin-auto-update.yml` automatically builds `ORION-linux-x64.AppImage` on `ubuntu-22.04` (glibc 2.35 compatible with Zorin OS 17 & 18) and updates the rolling `latest` GitHub Release.
2. On your Zorin OS machine, `orion-updater.timer` runs `orion-update` every 15 minutes (and at login). When a new commit or release is detected, it downloads the new `ORION.AppImage` (or pulls & rebuilds from git if Rust is installed), replaces it atomically, and restarts ORION.
3. Want to update immediately after a `git push` without waiting 15 minutes? Run:

```bash
~/.local/bin/orion-update
```
