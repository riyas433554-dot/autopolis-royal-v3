# Autopolis Godot Android Starter

A small original 2D touch-first game starter built for Godot 4.4.1.

## Included
- CharacterBody2D movement and jump
- Six collectible loop and score counter
- Touch controls plus keyboard controls
- Pause, resume and restart
- Original procedural shapes only; no external/copyrighted assets
- Android arm64 debug APK export preset

## Local checks
Open this folder in Godot 4.4.1, run the main scene, or run the smoke script:

\`\`\`sh
godot --headless --path . --editor --quit
godot --headless --path . --script tests/smoke.gd
\`\`\`

Android export requires Java 17, Android SDK platform/build-tools 35, and Godot 4.4.1 Android export templates. The CI workflow installs these and uploads the debug APK as an artifact. Debug APKs are unsigned and are not Play Store releases.

## 3D asset preview

The companion Blender pipeline generates an animated collectible GLB, a PNG preview and a license/provenance manifest. See ASSET_PIPELINE.md for the reproducible workflow.
