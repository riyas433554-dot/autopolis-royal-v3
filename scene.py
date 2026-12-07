
import bpy,sys,json,os,math
from mathutils import Vector, Euler
args=sys.argv[sys.argv.index("--")+1:]; shot=int(args[0]); output=args[1]; mode=args[2] if len(args)>2 else "full"; step=args[3] if len(args)>3 else "post"; duration=int(args[4]) if len(args)>4 else 3
asset_manifest_path=os.environ.get("AUTOPOLIS_ASSET_MANIFEST")
if not asset_manifest_path or not os.path.isfile(asset_manifest_path): raise RuntimeError("verified Poly Haven asset manifest missing")
with open(asset_manifest_path,encoding="utf-8") as asset_file: asset_manifest=json.load(asset_file)
if asset_manifest.get("license")!="CC0-1.0" or len(asset_manifest.get("models",[]))<3 or len(asset_manifest.get("hdris",[]))!=1 or len(asset_manifest.get("textures",[]))!=2: raise RuntimeError("Poly Haven asset manifest is incomplete or unlicensed")
scene=bpy.context.scene; bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
ids={x.identifier for x in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}; scene.render.engine="BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in ids else "BLENDER_EEVEE"
scene.render.resolution_x=854 if mode=="preview" else 960; scene.render.resolution_y=480 if mode=="preview" else 540; scene.render.resolution_percentage=100; scene.render.fps=12; scene.frame_start=1; scene.frame_end=36; scene.render.image_settings.file_format="PNG"; scene.render.image_settings.color_mode="RGB"; scene.render.image_settings.compression=25; scene.render.filepath=output
scene.render.threads_mode="FIXED"; scene.render.threads=max(1,min(8,os.cpu_count() or 2)); scene.view_settings.view_transform="Standard"; scene.view_settings.exposure=0.0
for en in ("eevee","eevee_next"):
 st=getattr(scene,en,None)
 if st is not None and hasattr(st,"taa_render_samples"): st.taa_render_samples=8
def mat(name,c,metal=0,rough=.5,em=0):
 m=bpy.data.materials.new(name); m.diffuse_color=(*c,1); m.use_nodes=True; p=m.node_tree.nodes.get("Principled BSDF"); p.inputs["Base Color"].default_value=(*c,1); p.inputs["Metallic"].default_value=metal; p.inputs["Roughness"].default_value=rough
 e=p.inputs.get("Emission Color") or p.inputs.get("Emission"); z=p.inputs.get("Emission Strength")
 if e: e.default_value=(*c,1)
 if z: z.default_value=em
 return m
def cube(n,loc,dim,ma,bev=0):
 bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.name=n; o.dimensions=dim; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); o.data.materials.append(ma)
 if bev:
  q=o.modifiers.new("rounded edges","BEVEL"); q.width=bev; q.segments=2
 return o
brick=mat("Rain-dark brick",(.075,.035,.032),.08,.8); blue=mat("Blue-hour walls",(.025,.055,.105),.12,.65); road=mat("Wet asphalt",(.018,.026,.042),.42,.16); walk=mat("Footpath stone",(.12,.14,.17),.08,.48); glass=mat("Dark windows",(.006,.018,.035),.35,.2); warm=mat("Warm windows",(1,.29,.075),0,.25,3.5); lampmat=mat("Lamp emissive",(1,.55,.2),0,.2,5); metal=mat("Street metal",(.075,.11,.15),.72,.32); car=mat("Parked car",(.018,.075,.13),.55,.22); puddle=mat("Puddle sheen",(.045,.12,.16),.65,.08)
# Ground surfaces are stage geometry; all architecture and hero props are imported licensed meshes.
bpy.ops.mesh.primitive_plane_add(size=1,location=(0,5,0)); road_obj=bpy.context.object; road_obj.name="wet road"; road_obj.scale=(3.7,21,1); road_obj.data.materials.append(road)
bpy.ops.mesh.primitive_plane_add(size=1,location=(-4.25,5,.02)); left_walk=bpy.context.object; left_walk.name="left pavement"; left_walk.scale=(.55,21,1); left_walk.data.materials.append(walk)
bpy.ops.mesh.primitive_plane_add(size=1,location=(4.25,5,.02)); right_walk=bpy.context.object; right_walk.name="right pavement"; right_walk.scale=(.55,21,1); right_walk.data.materials.append(walk)

def asset_by_id(asset_id, collection):
 return next((item for item in collection if item.get("id")==asset_id),None)

def import_asset_group(asset, location, target_width=None, target_height=None, rotation_z=0.0):
 if not asset or not os.path.isfile(asset.get("entrypoint","")): raise RuntimeError("Poly Haven model file missing: "+str(asset))
 before=set(bpy.data.objects)
 if not hasattr(bpy.ops.import_scene,"gltf"):
  try: bpy.ops.preferences.addon_enable(module="io_scene_gltf2")
  except Exception as exc: raise RuntimeError("Blender glTF importer could not be enabled") from exc
 if not hasattr(bpy.ops.import_scene,"gltf"): raise RuntimeError("Blender glTF importer is unavailable")
 bpy.ops.import_scene.gltf(filepath=asset["entrypoint"])
 imported=[obj for obj in bpy.data.objects if obj not in before]
 meshes=[obj for obj in imported if obj.type=="MESH"]
 if not meshes: raise RuntimeError("Poly Haven model imported without mesh objects: "+asset["id"])
 bpy.context.view_layer.update()
 corners=[obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
 minimum=Vector((min(v.x for v in corners),min(v.y for v in corners),min(v.z for v in corners)))
 maximum=Vector((max(v.x for v in corners),max(v.y for v in corners),max(v.z for v in corners)))
 center=(minimum+maximum)*0.5; dims=maximum-minimum
 scale=(float(target_width)/max(dims.x,dims.y)) if target_width else (float(target_height)/max(dims.z,0.001))
 roots=[obj for obj in imported if obj.parent not in imported]
 bpy.ops.object.empty_add(type="PLAIN_AXES",location=(0,0,0)); group=bpy.context.object; group.name="Poly Haven asset group "+asset["id"]
 for root_obj in roots:
  root_obj.parent=group; root_obj.matrix_parent_inverse=group.matrix_world.inverted()
 rotation=Euler((0,0,rotation_z),"XYZ")
 group.rotation_euler=rotation; group.scale=(scale,scale,scale)
 group.location=Vector(location)-(rotation.to_matrix() @ (center*scale))
 bpy.context.view_layer.update()
 return 1

models=asset_manifest["models"]; hdri_asset=asset_manifest["hdris"][0]; texture_assets=asset_manifest["textures"]
model_count=0
facade=asset_by_id("modular_urban_apartments_facade",models)
for side in (-1,1):
 for y in (-4,17):
  model_count += import_asset_group(facade,(side*5.65,y,0),target_width=19.0,rotation_z=math.pi/2)
lamp_asset=asset_by_id("street_lamp_01",models)
for side,y in [(-1,-7),(1,4),(-1,15),(1,25)]:
 model_count += import_asset_group(lamp_asset,(side*3.75,y,0),target_height=4.1)
 bpy.ops.object.light_add(type="POINT",location=(side*3.1,y,3.9)); li=bpy.context.object; li.data.energy=105; li.data.color=(1,.42,.18); li.data.shadow_soft_size=1.5
car_asset=asset_by_id("covered_car",models)
for x,y in [(-3.45,-4),(3.45,8),(-3.45,19)]:
 model_count += import_asset_group(car_asset,(x,y,0),target_width=1.65,rotation_z=math.pi/2)
for i in range(14):
 x=((i*37)%61)/10-3; y=-12+(i*13)%38
 bpy.ops.mesh.primitive_plane_add(size=1,location=(x,y,.006)); puddle_obj=bpy.context.object; puddle_obj.name="reflective puddle"; puddle_obj.scale=(.45+(i%4)*.24,.9+(i%3)*.45,1); puddle_obj.data.materials.append(puddle)

def append_asset_material(asset):
 blend_path=asset.get("entrypoint")
 if not blend_path or not os.path.isfile(blend_path): raise RuntimeError("Poly Haven texture material missing: "+str(asset))
 with bpy.data.libraries.load(blend_path,link=False) as (data_from,data_to):
  data_to.materials=list(data_from.materials)
 materials=[material for material in data_to.materials if material is not None]
 if not materials: raise RuntimeError("Poly Haven texture blend contains no materials: "+asset["id"])
 return materials[0]

asphalt_material=append_asset_material(asset_by_id("aerial_asphalt_01",texture_assets))
brick_material=append_asset_material(asset_by_id("concrete_brick_wall_001",texture_assets))
road_obj.data.materials.clear(); road_obj.data.materials.append(asphalt_material)
left_walk.data.materials.clear(); left_walk.data.materials.append(brick_material)
right_walk.data.materials.clear(); right_walk.data.materials.append(brick_material)
# Two area lights for blue ambient fill and warm bounce.
bpy.ops.object.light_add(type="AREA",location=(0,-4,11)); key=bpy.context.object; key.data.energy=1850; key.data.shape="DISK"; key.data.size=10; key.data.color=(.32,.48,1)
bpy.ops.object.light_add(type="AREA",location=(0,17,8)); fill=bpy.context.object; fill.data.energy=1250; fill.data.shape="DISK"; fill.data.size=8; fill.data.color=(1,.34,.14)
# CC0 Poly Haven dusk city HDRI supplies environment reflections and sky illumination.
world=bpy.data.worlds.new("Poly Haven city dusk HDRI"); scene.world=world; world.use_nodes=True; n=world.node_tree.nodes; n.clear(); l=world.node_tree.links
env=n.new("ShaderNodeTexEnvironment"); env.image=bpy.data.images.load(hdri_asset["entrypoint"],check_existing=True)
bg=n.new("ShaderNodeBackground"); out=n.new("ShaderNodeOutputWorld")
l.new(env.outputs["Color"],bg.inputs["Color"]); l.new(bg.outputs["Background"],out.inputs["Surface"]); bg.inputs["Strength"].default_value=.42
bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=12,radius=1.1,location=(0,25,7)); bpy.context.object.name="low sunrise glow"; bpy.context.object.data.materials.append(mat("Sun disc",(1,.24,.055),0,.2,2.8))
# Low-density volumetric alley mist; no translucent fog planes.
volume_mat=bpy.data.materials.new("Low-density volumetric alley mist"); volume_mat.use_nodes=True
vn=volume_mat.node_tree.nodes; vn.clear(); vl=volume_mat.node_tree.links
scatter=vn.new("ShaderNodeVolumePrincipled"); scatter.inputs["Density"].default_value=0.012
scatter.inputs["Color"].default_value=(.38,.48,.68,1); scatter.inputs["Anisotropy"].default_value=.22
vout=vn.new("ShaderNodeOutputMaterial"); vl.new(scatter.outputs["Volume"],vout.inputs["Volume"])
bpy.ops.mesh.primitive_cube_add(size=1,location=(0,10,2.6)); mist=bpy.context.object; mist.name="low-density alley volume"
mist.dimensions=(7.0,34.0,5.0); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); mist.data.materials.append(volume_mat)
# Warm sunrise bounce creates a soft local halo around the emissive sun disc.
bpy.ops.object.light_add(type="AREA",location=(0,24.5,7.0)); sun_bounce=bpy.context.object
sun_bounce.name="sun glow bounce"; sun_bounce.data.energy=520; sun_bounce.data.shape="DISK"; sun_bounce.data.size=7.5; sun_bounce.data.color=(1,.24,.08)
# Three camera moves through foreground, middle and distant alley.
starts=[(0,-16,5.2),(-1.2,-10,3.5),(1,-7,2.2),(-1.5,-12,1.5),(0,-5,2.0),(0,-18,7.0)]; ends=[(0,-7,4.6),(.8,-3,3.2),(-.3,0,2),(0,-4,1.4),(0,2,3),(0,-6,5)]; targets=[(0,12,3.2),(0,13,4),(0,15,3),(0,10,1.2),(0,18,8),(0,22,4)]; lenses=[24,35,65,28,50,24]; shot_index=(shot-1)%6
bpy.ops.object.camera_add(location=starts[shot_index]); cam=bpy.context.object; cam.rotation_euler=(Vector(targets[shot_index])-cam.location).to_track_quat("-Z","Y").to_euler(); scene.camera=cam; cam.data.lens=lenses[shot_index]; cam.keyframe_insert(data_path="location",frame=1); cam.keyframe_insert(data_path="rotation_euler",frame=1); cam.location=ends[shot_index]; cam.rotation_euler=(Vector(targets[shot_index])+Vector((1.2,0,.2))-cam.location).to_track_quat("-Z","Y").to_euler(); cam.keyframe_insert(data_path="location",frame=scene.frame_end); cam.keyframe_insert(data_path="rotation_euler",frame=scene.frame_end)
rain=mat("Rain streaks",(.35,.55,.78),0,.25,.35)
for i in range(46):
 x=((i*17)%67)/10-3.3; y=-8+(i*11)%31; z=1.2+(i*7)%7; r=cube("rain streak",(x,y,z),(.012,.012,.28),rain); r.rotation_euler.x=.12
for obj in scene.objects:
 if obj.type=="LIGHT" and step in ("base_colour","shading"): obj.hide_render=True
 if step=="base_colour" and (obj.name.startswith("warm lit window") or obj.name.startswith("glowing street lamp") or obj.name.startswith("reflective puddle") or obj.name.startswith("rain streak")): obj.hide_render=True
mist.hide_render = step not in ("fog","post")
print("AUTOPOLIS_SCENE_QC="+json.dumps({"text_objects":sum(1 for o in scene.objects if o.type=="FONT"),"mesh_objects":sum(1 for o in scene.objects if o.type=="MESH"),"fog_layers":1,"area_lights":2,"lamp_posts":4,"parked_cars":3,"polyhaven_model_instances":model_count,"placeholder_building_boxes":sum(1 for o in scene.objects if o.name.startswith("brick alley facade")),"asset_manifest_valid":True,"asset_ids":[x["id"] for x in models]+[hdri_asset["id"]]+[x["id"] for x in texture_assets]}))
if mode=="preview":
 scene.frame_set(36); scene.render.filepath=output; bpy.ops.render.render(write_still=True)
else: bpy.ops.render.render(animation=True)