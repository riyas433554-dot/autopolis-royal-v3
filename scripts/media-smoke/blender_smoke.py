import bpy
import hashlib
import json
import math
import os
import sys
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if len(args) != 2:
    raise RuntimeError("Expected output image path and receipt path")
image_path, receipt_path = args

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
engine_ids = {item.identifier for item in scene.render.bl_rna.properties["engine"].enum_items}
scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engine_ids else "BLENDER_EEVEE"
scene.render.resolution_x = 320
scene.render.resolution_y = 240
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = image_path
scene.render.film_transparent = False

bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0))
cube = bpy.context.object
cube.name = "SmokeCube"

bpy.ops.object.camera_add(location=(4, -6, 4))
camera = bpy.context.object
camera.name = "SmokeCamera"
direction = Vector((0, 0, 0)) - camera.location
camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
scene.camera = camera

bpy.ops.object.light_add(type="AREA", location=(2, -4, 5))
light = bpy.context.object
light.data.energy = 650
light.data.shape = "DISK"
light.data.size = 5
light.rotation_euler = (math.radians(25), 0, math.radians(20))

scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "8"
bpy.ops.render.render(write_still=True)

if not os.path.isfile(image_path) or os.path.getsize(image_path) < 100:
    raise RuntimeError("Blender render output missing or too small")
with open(image_path, "rb") as source:
    digest = hashlib.sha256(source.read()).hexdigest()
receipt = {
    "tool": "blender",
    "version": bpy.app.version_string,
    "engine": scene.render.engine,
    "result": "passed",
    "artifact": os.path.basename(image_path),
    "bytes": os.path.getsize(image_path),
    "sha256": digest,
}
with open(receipt_path, "w", encoding="utf-8") as output:
    json.dump(receipt, output, indent=2)
print("BLENDER_SMOKE_PASS", json.dumps(receipt))
