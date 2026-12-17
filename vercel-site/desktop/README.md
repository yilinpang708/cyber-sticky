# Cyber Sticky for macOS

The current v2.3.0 desktop app is in [native](native/). The instructions below are for the earlier Tauri prototype.

This folder contains the Tauri wrapper for the existing Cyber Sticky website. The web source remains in the repository root and is copied into `desktop/dist` during development and packaging.

## Development

```bash
npm install
npm run desktop:dev
```

Press `Option + Space` while the app is running to bring it forward and create a new sticky note.

## Package

```bash
npm run desktop:build
```

The `.app` and `.dmg` outputs are written below `desktop/src-tauri/target/release/bundle/`.
