"""Generate an original animated low-poly collectible with Blender 4.x."""
import hashlib
import json
import math
import os
from pathlib import Path

import bpy
from mathutils import Vector


def make_material(name, color, metallic=0.0, roughness=0.35):
    material = bpy.data.materials.new(name=name)
    material.diffuse_color = (*color, 1.0)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1.0)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    return material


def point_camera(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def main():
    output_dir = Path(os.environ.get(
        "AUTOPOLIS_ASSET_OUTPUT",
        Path(__file__).resolve().parents[1] / "assets" / "generated",
    ))
    output_dir.mkdir(parents=True, exist_ok=True)
    glb_path = output_dir / "collectible.glb"
    preview_path = output_dir / "collectible_preview.png"
    manifest_path = output_dir / "manifest.json"

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = 61
    scene.render.fps = 30
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"

    world = bpy.data.worlds.new("Autopolis_Studio_World") if not bpy.data.worlds else bpy.data.worlds[0]
    scene.world = world
    world.color = (0.025, 0.04, 0.08)

    root = bpy.data.objects.new("Autopolis_Procedural_Collectible", None)
    scene.collection.objects.link(root)

    crystal_material = make_material("Crystal_Blue_CC0", (0.04, 0.42, 0.78), 0.35, 0.22)
    ring_material = make_material("Ring_Gold_CC0", (0.95, 0.58, 0.08), 0.72, 0.24)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.72, location=(0, 0, 0))
    crystal = bpy.context.object
    crystal.name = "Collectible_Crystal"
    crystal.scale = (0.72, 0.72, 1.15)
    crystal.data.materials.append(crystal_material)
    crystal.parent = root
    for polygon in crystal.data.polygons:
        polygon.use_smooth = False

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.82, minor_radius=0.055,
        major_segments=16, minor_segments=6,
        location=(0, 0, 0),
    )
    ring = bpy.context.object
    ring.name = "Collectible_Orbit_Ring"
    ring.rotation_euler.x = math.radians(62)
    ring.data.materials.append(ring_material)
    ring.parent = root
    for polygon in ring.data.polygons:
        polygon.use_smooth = False

    root.rotation_euler.z = 0.0
    root.keyframe_insert(data_path="rotation_euler", index=2, frame=1)
    root.rotation_euler.z = math.tau
    root.keyframe_insert(data_path="rotation_euler", index=2, frame=61)
    root.location.z = 0.0
    root.keyframe_insert(data_path="location", index=2, frame=1)
    root.location.z = 0.12
    root.keyframe_insert(data_path="location", index=2, frame=31)
    root.location.z = 0.0
    root.keyframe_insert(data_path="location", index=2, frame=61)
    if root.animation_data and root.animation_data.action:
        for curve in root.animation_data.action.fcurves:
            for key in curve.keyframe_points:
                key.interpolation = "LINEAR"

    bpy.ops.object.camera_add(location=(3.2, -5.2, 2.8))
    camera = bpy.context.object
    camera.name = "Preview_Camera"
    point_camera(camera, (0, 0, 0))
    camera.data.lens = 55
    scene.camera = camera

    bpy.ops.object.light_add(type="AREA", location=(1.8, -2.8, 4.0))
    key_light = bpy.context.object
    key_light.data.energy = 520
    key_light.data.shape = "DISK"
    key_light.data.size = 4.0
    point_camera(key_light, (0, 0, 0))

    bpy.ops.object.light_add(type="AREA", location=(-3.0, 1.5, 1.8))
    fill_light = bpy.context.object
    fill_light.data.energy = 260
    fill_light.data.size = 3.0
    point_camera(fill_light, (0, 0, 0))

    scene.frame_set(1)
    scene.render.filepath = str(preview_path)
    bpy.ops.render.render(write_still=True)

    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    crystal.select_set(True)
    ring.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_animations=True,
        export_frame_range=True,
        export_apply=True,
        export_selected=True,
    )

    polygon_count = sum(len(obj.data.polygons) for obj in (crystal, ring))
    digest = hashlib.sha256(glb_path.read_bytes()).hexdigest()
    manifest = {
        "asset": "Autopolis Procedural Collectible",
        "file": glb_path.name,
        "preview": preview_path.name,
        "source_script": "game-starter/tools/generate_prop.py",
        "asset_origin": "original procedural geometry",
        "license": "CC0-1.0",
        "external_assets": [],
        "units": "meters",
        "blender_version": bpy.app.version_string,
        "frame_range": [scene.frame_start, scene.frame_end],
        "fps": scene.render.fps,
        "polygon_count": polygon_count,
        "animations": ["spin_and_float"],
        "sha256": digest,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print("AUTOPOLIS_ASSET_OK", json.dumps(manifest, sort_keys=True))


if __name__ == "__main__":
    main()
