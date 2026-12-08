# Infinity-X GSI Toolkit

Cross-platform desktop updater & hardware toolkit for **any** device running **Project Infinity-X GSI** (macOS, Windows, Linux).

## Features
- **Universal GSI Dirty-Flash Updater:** Fetches the latest release from `Doze-off/ProjectInfinity-X_gsi`, auto-detects `GAPPS` vs `VANILLA` on the connected device, blocks redundant updates if already on the latest build, and flashes `system_<slot>` via `fastbootd` without wiping data.
- **Dynamic Hardware & Magisk Detection:**
  - Automatically detects `Magisk`, `Integrity-Box` / `PlayIntegrityFork` (one-click Play Integrity / Keybox refresh).
  - Dynamically exposes device-specific hardware controls (e.g. RedMagic `NX709J` cooling fan & capacitive shoulder triggers, plus automatic `NX709J` system patching during updates).
- **Universal Reboot Controls:** System, `fastbootd`, Bootloader, Recovery.
- **i18n:** English (default), Turkish, German, Spanish, French, Russian, and Chinese (`EN`, `TR`, `DE`, `ES`, `FR`, `RU`, `ZH`).

## Development
```bash
npm install
npm start
```

## Build Releases
```bash
npm run build:mac
npm run build:win
npm run build:linux
```
GitHub Actions (`.github/workflows/build.yml`) automatically builds `.dmg`, `.exe`, and `.AppImage` artifacts on version tags (`v*`).
