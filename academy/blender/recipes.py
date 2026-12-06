"""Blender 4.x reusable recipes for Academy exercises. Run inside Blender's Python."""
import bpy, math
from mathutils import Vector

def reset_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.materials, bpy.data.curves, bpy.data.cameras, bpy.data.lights):
        pass

def principled(name, color, roughness=0.55, metallic=0.0):
    mat=bpy.data.materials.new(name); mat.diffuse_color=(*color,1)
    mat.use_nodes=True; bs=mat.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value=(*color,1)
    bs.inputs["Roughness"].default_value=roughness
    bs.inputs["Metallic"].default_value=metallic
    return mat

def create_blockout():
    # Explicitly marked blockout only; practical exam must replace with approved assets.
    bpy.ops.mesh.primitive_cube_add(size=2, location=(0,0,1))
    obj=bpy.context.object; obj.name="BLOCKOUT_ONLY_building"
    obj.data.materials.append(principled("Blockout clay",(0.18,0.2,0.23)))
    return obj

def add_area_light(name, location, energy, color, size, target=(0,0,0)):
    data=bpy.data.lights.new(name,"AREA"); data.energy=energy; data.color=color; data.shape="DISK"; data.size=size
    obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj); obj.location=location
    obj.rotation_euler=(Vector(target)-obj.location).to_track_quat("-Z","Y").to_euler()
    return obj

def configure_fog(density=0.008, color=(0.55,0.62,0.72)):
    scene=bpy.context.scene
    scene.world=bpy.data.worlds.new("Academy Mist World") if not scene.world else scene.world
    scene.world.use_nodes=True
    nodes=scene.world.node_tree.nodes; links=scene.world.node_tree.links
    bg=nodes.get("Background")
    vol=nodes.new("ShaderNodeVolumePrincipled"); vol.inputs["Color"].default_value=(*color,1)
    vol.inputs["Density"].default_value=density; vol.inputs["Anisotropy"].default_value=0.25
    out=nodes.get("World Output")
    links.new(vol.outputs["Volume"],out.inputs["Volume"])
    return vol

def add_sun_glow(energy=2.0, angle=math.radians(8), color=(1.0,0.72,0.42)):
    data=bpy.data.lights.new("Warm Sun","SUN"); data.energy=energy; data.angle=angle; data.color=color
    obj=bpy.data.objects.new("Warm Sun",data); bpy.context.collection.objects.link(obj)
    obj.rotation_euler=(math.radians(25),0,math.radians(-25))
    return obj

def camera_lens(name="Academy Camera", location=(8,-12,6), target=(0,0,1), lens=50):
    data=bpy.data.cameras.new(name); data.lens=lens
    cam=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(cam); cam.location=location
    cam.rotation_euler=(Vector(target)-cam.location).to_track_quat("-Z","Y").to_euler()
    bpy.context.scene.camera=cam
    return cam

def setup_preview(width=854,height=480):
    scene=bpy.context.scene; scene.render.resolution_x=width; scene.render.resolution_y=height
    scene.render.resolution_percentage=100; scene.render.image_settings.file_format="PNG"
    scene.render.engine="BLENDER_EEVEE_NEXT"

def load_cc0_asset(asset_kind, filepath, collection_name="CC0 Imported Assets"):
    """Load user-downloaded CC0 files. .blend appends objects; image files become texture images."""
    collection=bpy.data.collections.get(collection_name) or bpy.data.collections.new(collection_name)
    if collection.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(collection)
    path=bpy.path.abspath(filepath)
    if path.lower().endswith(".blend"):
        with bpy.data.libraries.load(path,link=False) as (src,dst):
            dst.objects=list(src.objects)
        for obj in dst.objects:
            if obj:
                collection.objects.link(obj)
        return {"kind":asset_kind,"loaded_objects":[o.name for o in dst.objects if o]}
    image=bpy.data.images.load(path,check_existing=True)
    image.pack()
    return {"kind":asset_kind,"image":image.name,"filepath":path}

def validate_no_placeholders():
    blocked=[o.name for o in bpy.data.objects if any(t in o.name.lower() for t in ("blockout","placeholder","proxy","temp_geo"))]
    if blocked: raise RuntimeError("Placeholder geometry is not exam-ready: "+", ".join(blocked))
    return True
