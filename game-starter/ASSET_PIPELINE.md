# Free-first 3D asset pipeline

## Contract
1. Blender generates original geometry and animation; no downloaded meshes, textures, fonts or copyrighted source assets.
2. Each asset is exported as GLB 2.0 plus a PNG preview and JSON provenance manifest.
3. Manifest records license, source script, units, Blender version, frame range, FPS, polygon count and SHA-256.
4. Godot imports the GLB as a PackedScene; projects should reference generated assets under res://assets/generated/.
5. FFmpeg may be used downstream for video previews/compositing, but it is not a 3D source generator.

## Reproduce
Use Blender 4.0.2 or a compatible Blender 4.x build:

    AUTOPOLIS_ASSET_OUTPUT="$PWD/assets/generated" blender --background --factory-startup --python tools/generate_prop.py
    python tools/verify_asset.py assets/generated
    godot --headless --editor --path . --quit
    godot --headless --path . --script tests/asset_import_smoke.gd

The sample is a low-poly collectible crystal with a rotating ring and a 60-frame float/spin animation. It is original procedural geometry and is marked CC0-1.0. Check every future source asset's license separately; do not infer that all assets are CC0 because this sample is.
