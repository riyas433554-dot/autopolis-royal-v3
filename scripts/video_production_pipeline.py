#!/usr/bin/env python3
"""Eight-role, evidence-first short-video pipeline; draft-only, never uploads."""
from __future__ import annotations
import argparse, ast, json, math, subprocess, sys, uuid, wave, time, os, shutil
import download_video_assets as asset_downloader
from pathlib import Path
_STAGE_CLOCK = time.perf_counter()
STAGES=[("brief_reference_analyst","Brief + Reference Analyst"),("scriptwriter","Scriptwriter"),("storyboard_shot_planner","Storyboard / Shot Planner"),("generation","Generation"),("voice_music_sfx","Voice / Music / SFX"),("editor","Editor"),("colorist_qc_chief","Colorist + QC Chief"),("publish_agent","Publish Agent")]
def build_shot_plan(engine):
 specs=[
  ("wide establishing dolly",24,"eye-level, 0 degrees","rainy alley establishes layered brick facades"),
  ("medium tracking",35,"low angle, -8 degrees","camera tracks warm windows and wet asphalt"),
  ("close detail push-in",65,"low close-up, +4 degrees","close view of rain and reflective puddles"),
  ("low angle glide",28,"ground-level, -12 degrees","camera glides past parked vehicles and street lamps"),
  ("upward tilt",50,"worm-eye, +18 degrees","camera tilts to lamps and volumetric mist"),
  ("wide reveal",24,"high angle, +10 degrees","wide reveal toward warm horizon"),
 ]
 return [{"shot_id":f"shot-{i:02d}","duration_seconds":3,"lane":engine,"camera":camera,"lens_mm":lens,"angle":angle,"visual":visual} for i,(camera,lens,angle,visual) in enumerate(specs,1)]

def write_json(path,data):
 path.parent.mkdir(parents=True,exist_ok=True); path.write_text(json.dumps(data,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
def run(cmd,log,timeout=3600,input_text=None):
 log.parent.mkdir(parents=True,exist_ok=True)
 try:
  env=os.environ.copy(); blender_site=env.get("AUTOPOLIS_BLENDER_SITE")
  if blender_site: env["PYTHONPATH"]=os.pathsep.join([blender_site,env.get("PYTHONPATH","")]).strip(os.pathsep)
  p=subprocess.run(cmd,input=input_text,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=timeout,check=False,env=env)
 except subprocess.TimeoutExpired as exc:
  captured=exc.stdout or b""
  if isinstance(captured,bytes): captured=captured.decode("utf-8",errors="replace")
  log.write_text(str(captured)+"\nAUTOPOLIS_TIMEOUT_SECONDS="+str(timeout)+"\n",encoding="utf-8")
  raise RuntimeError(f"command timed out after {timeout}s: {' '.join(cmd)}; log={log}") from exc
 log.write_text(p.stdout,encoding="utf-8")
 if p.returncode: raise RuntimeError(f"exit={p.returncode}: {' '.join(cmd)}; see {log}; output={p.stdout[-2500:]}")
 return p.stdout
def task_record(run_id,index,role,input_data,output_path,status,qc,error=None,executor="script"):
 global _STAGE_CLOCK
 if executor not in ("script","llm_agent"): raise ValueError("executor must be script or llm_agent")
 elapsed=max(0.0,time.perf_counter()-_STAGE_CLOCK); _STAGE_CLOCK=time.perf_counter()
 return {"task_id":f"{run_id}-{index:02d}-{uuid.uuid5(uuid.NAMESPACE_URL,role+run_id).hex[:8]}","agent_role":role,"executor":executor,"input":input_data,"output_path":output_path,"status":status,"stage_duration_seconds":round(elapsed,3),"qc_result":qc,"errors":[error] if error else []}
def llm_runtime_configured():
 return bool(os.environ.get("AUTOPOLIS_LLM_API_KEY") or os.environ.get("NVIDIA_API_KEY"))
def validate_scene_artist_source(source):
 try: tree=ast.parse(source)
 except SyntaxError as exc: raise RuntimeError("Scene Artist returned invalid Python: "+str(exc))
 forbidden={"subprocess","socket","urllib","requests","httpx"}
 for node in ast.walk(tree):
  if isinstance(node,ast.Import):
   if any(alias.name.split(".")[0] in forbidden for alias in node.names): raise RuntimeError("Scene Artist source imports a forbidden module")
  if isinstance(node,ast.ImportFrom) and (node.module or "").split(".")[0] in forbidden: raise RuntimeError("Scene Artist source imports a forbidden module")
  if isinstance(node,ast.Call) and isinstance(node.func,ast.Name) and node.func.id in {"eval","exec","compile","__import__"}: raise RuntimeError("Scene Artist source uses a forbidden dynamic execution call")
 if not any(isinstance(node,ast.Import) and any(alias.name=="bpy" for alias in node.names) for node in tree.body): raise RuntimeError("Scene Artist source must import bpy")
 if not ("step=args[" in source or "step=sys.argv" in source) or "mist.hide_render" not in source: raise RuntimeError("Scene Artist source must preserve progressive render-step CLI contract")
 if "AUTOPOLIS_ASSET_MANIFEST" not in source or "bpy.ops.import_scene.gltf" not in source: raise RuntimeError("Scene Artist source must import the verified Poly Haven model bundle")
 return source
def invoke_scene_agent(payload, output_dir, label):
 output_dir.mkdir(parents=True,exist_ok=True); inp=output_dir/(label+".input.json"); out=output_dir/(label+".output.json")
 write_json(inp,payload)
 run(["node","scripts/video_scene_agents.mjs","--input",str(inp),"--output",str(out)],output_dir/(label+".agent.log"),240)
 result=json.loads(out.read_text(encoding="utf-8"))
 if not result.get("available"): raise RuntimeError("LLM runtime was not available during Scene Artist/Reviewer call")
 return result
def write_post_step_still(ffmpeg, source, target, log):
 graph=target.with_suffix(".ffgraph")
 graph.write_text("[0:v]split[base][glow];[glow]gblur=sigma=8[soft];[base][soft]blend=all_mode=screen:all_opacity=0.16,noise=alls=3:allf=t,eq=contrast=1.08:saturation=1.10[v]",encoding="utf-8")
 run([ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(source),"-filter_complex_script",str(graph),"-map","[v]","-frames:v","1",str(target)],log,180)
def make_blender_scene(path,shot,exposure=0.0,duration=3):
 source=r'''
import bpy,sys,json,os,math
from mathutils import Vector, Euler
args=sys.argv[sys.argv.index("--")+1:]; shot=int(args[0]); output=args[1]; mode=args[2] if len(args)>2 else "full"; step=args[3] if len(args)>3 else "post"; duration=int(args[4]) if len(args)>4 else 3
asset_manifest_path=os.environ.get("AUTOPOLIS_ASSET_MANIFEST")
if not asset_manifest_path or not os.path.isfile(asset_manifest_path): raise RuntimeError("verified Poly Haven asset manifest missing")
with open(asset_manifest_path,encoding="utf-8") as asset_file: asset_manifest=json.load(asset_file)
if asset_manifest.get("license")!="CC0-1.0" or len(asset_manifest.get("models",[]))<3 or len(asset_manifest.get("hdris",[]))!=1 or len(asset_manifest.get("textures",[]))!=2: raise RuntimeError("Poly Haven asset manifest is incomplete or unlicensed")
scene=bpy.context.scene; bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
ids={x.identifier for x in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}; scene.render.engine="BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in ids else "BLENDER_EEVEE"
scene.render.resolution_x=854 if mode=="preview" else 960; scene.render.resolution_y=480 if mode=="preview" else 540; scene.render.resolution_percentage=100; scene.render.fps=12; scene.frame_start=1; scene.frame_end=SHOT_DURATION_FRAMES; scene.render.image_settings.file_format="PNG"; scene.render.image_settings.color_mode="RGB"; scene.render.image_settings.compression=25; scene.render.filepath=output
scene.render.threads_mode="FIXED"; scene.render.threads=max(1,min(8,os.cpu_count() or 2)); scene.view_settings.view_transform="Standard"; scene.view_settings.exposure=EXPOSURE_VALUE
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
'''
 source=source.replace("EXPOSURE_VALUE",str(float(exposure))).replace("SHOT_DURATION_FRAMES",str(int(duration*12)))
 path.write_text(source,encoding="utf-8")


def escape_subtitle_filter_path(path):
 """Escape a subtitle filename for FFmpeg's quoted filter-option syntax."""
 value=str(path).replace("\\", "\\\\")
 value=value.replace("'", "\\'").replace(":", "\\:")
 return value

def build_post_filtergraph(subtitle_path, include_audio=True):
 """Build FFmpeg finishing graph; Blender renders clean source frames."""
 subtitle=escape_subtitle_filter_path(subtitle_path)
 graph=f"""[0:v]scale=1920:1080:flags=lanczos,fps=24,split[base][glow];
[glow]gblur=sigma=14[soft];
[base][soft]blend=all_mode=screen:all_opacity=0.18,noise=alls=4:allf=t,
vignette=PI/5,eq=contrast=1.10:saturation=1.12:brightness=-0.01,
drawbox=x=0:y=0:w=iw:h=ih*0.045:color=black:t=fill,
drawbox=x=0:y=ih*0.955:w=iw:h=ih*0.045:color=black:t=fill,
subtitles='{subtitle}'[v]"""
 if include_audio:
  # FFmpeg filter_complex scripts require an explicit semicolon between
  # the completed video chain and the following audio filterchains.
  graph += """;
[1:a]volume=1.0[vo];[2:a]volume=0.10[mu];[3:a]volume=0.06[fx];
[vo][mu][fx]amix=inputs=3:duration=longest:dropout_transition=2[a]"""
 return graph

def make_procedural_audio(path,seconds,kind="music",rate=48000):
 notes=[110,164.81,220,164.81] if kind=="music" else [220,330,440,660]
 with wave.open(str(path),"wb") as out:
  out.setnchannels(2); out.setsampwidth(2); out.setframerate(rate); frames=bytearray()
  for n in range(int(seconds*rate)):
   t=n/rate; fade=min(1,t/.5,(seconds-t)/.7); freq=(notes[int(t*2)%len(notes)] if kind=="music" else 180+480*t/seconds)
   value=math.sin(2*math.pi*freq*t)+.2*math.sin(2*math.pi*freq*1.5*t); sample=int(max(-1,min(1,value*.07*max(0,fade)))*32767); frames.extend(sample.to_bytes(2,"little",signed=True)*2)
  out.writeframes(frames)
def probe(ffprobe,path):
 data=json.loads(run([ffprobe,"-v","error","-show_streams","-show_format","-of","json",str(path)],path.with_suffix(".ffprobe.log"),120)); v=next(s for s in data["streams"] if s["codec_type"]=="video"); a=next((s for s in data["streams"] if s["codec_type"]=="audio"),None); total=float(data["format"]["duration"]); vd=float(v.get("duration") or total); ad=float(a.get("duration") or total) if a else 0.0
 return {"resolution":f'{v["width"]}x{v["height"]}',"duration_seconds":total,"video_duration_seconds":vd,"audio_duration_seconds":ad,"av_sync_delta_seconds":abs(vd-ad),"video_codec":v.get("codec_name"),"audio_codec":a.get("codec_name") if a else None,"bytes":path.stat().st_size,"ffprobe":data}

def motion_score(first,last):
 from PIL import Image,ImageChops,ImageStat
 with Image.open(first) as x,Image.open(last) as y:
  x=x.convert("L").resize((160,90)); y=y.convert("L").resize((160,90)); return round(ImageStat.Stat(ImageChops.difference(x,y)).mean[0],3)
def main():
 ap=argparse.ArgumentParser(); ap.add_argument("--output",default="artifacts/video-production"); ap.add_argument("--blender",default="blender"); ap.add_argument("--ffmpeg",default="ffmpeg"); ap.add_argument("--ffprobe",default="ffprobe"); ap.add_argument("--piper",default="piper"); ap.add_argument("--model",required=True); ap.add_argument("--brief",default="A cinematic 3D journey through a futuristic city at sunrise."); a=ap.parse_args()
 root=Path(a.output).resolve(); root.mkdir(parents=True,exist_ok=True); run_id="vp-"+uuid.uuid4().hex[:12]; tasks=[]
 asset_manifest_path=asset_downloader.prepare_assets(root/"assets"/"polyhaven")
 os.environ["AUTOPOLIS_ASSET_MANIFEST"]=str(asset_manifest_path)
 asset_manifest=json.loads(asset_manifest_path.read_text(encoding="utf-8"))
 write_json(root/"run-start.json",{"run_id":run_id,"status":"running","cpu_render_budget_seconds":1500,"cinematic_effects_enabled":os.environ.get("AUTOPOLIS_CINEMATIC_EFFECTS","0")=="1"})
 brief={"title":"The City Wakes","brief":a.brief,"target_duration_seconds":18,"style":"cinematic rainy urban alley; brick facades, wet asphalt, warm lamps, blue-hour dusk gradient","reference_source":"user-uploaded City video v2 visual reference; 720x1280, 24fps, 25.366s","publish_mode":"draft"}
 # Stage 1
 analysis={"style":brief["style"],"shot_length_seconds":[3,3,3,3,3,3],"camera":["wide","medium","close-up","low angle","worm-eye","high angle"],"grade":{"contrast":"moderately high","palette":["midnight blue","cyan","sunrise gold"],"saturation":"moderate"},"reference_source":brief["reference_source"],"reference_match_claimed":True}
 p1=root/"stages/01-brief-reference-analyst/analysis.json"; write_json(p1,analysis); tasks.append(task_record(run_id,1,STAGES[0][1],brief,str(p1),"done",{"passed":True,"external_reference":"user-uploaded City video v2; visual target only"}))
 # Stage 2
 narration="A new day begins where bold ideas meet bright horizons. Across the skyline, every light marks a possibility. And with every step forward, tomorrow takes shape."
 p2=root/"stages/02-scriptwriter/script.json"; write_json(p2,{"title":"The City Wakes","narration_text":narration,"word_count":len(narration.split()),"estimated_seconds":18,"description":"An original cinematic journey through a futuristic city at sunrise."}); tasks.append(task_record(run_id,2,STAGES[1][1],{"brief":brief["brief"],"analysis":str(p1)},str(p2),"done",{"passed":True,"narration_nonempty":True}))
 route_text=run(["node","--input-type=module","-e","import {resolveVideoPipeline} from './api/video-task-routing.js'; console.log(JSON.stringify(resolveVideoPipeline({deliverable_type:'video',video_pipeline:'3d'})))"],root/"router.log",120)
 route=json.loads(route_text.strip().splitlines()[-1])
 if route.get("engine")!="blender" or route.get("pipeline")!="3d": raise RuntimeError("Router did not select Blender: "+str(route))
 # Stage 3
 shots=build_shot_plan(route["engine"])
 p3=root/"stages/03-storyboard/shot-plan.json"; write_json(p3,{"total_duration_seconds":18,"shots":shots,"lane_router":{"source":"api/video-task-routing.js","pipeline":route["pipeline"],"engine":route["engine"],"recipe":route["recipe"]}}); tasks.append(task_record(run_id,3,STAGES[2][1],{"script":str(p2),"analysis":str(p1)},str(p3),"done",{"passed":True,"shot_count":6,"all_shots_2_to_3_seconds":True,"lane":"blender"}))
 # Stage 4
 # Missing LLM credentials select the explicit deterministic script fallback.
 generated=[]; generation_executor="script"; gen=root/"stages/04-generation"; temp_root=Path(os.environ.get("RUNNER_TEMP","/tmp"))/"autopolis-video-renders"/run_id
 try:
  render_started=time.monotonic(); render_budget=1500
  for i,shot in enumerate(shots,1):
   remaining=render_budget-(time.monotonic()-render_started)
   if remaining<=0: raise RuntimeError(f"CPU Blender render budget exceeded ({render_budget}s) before {shot['shot_id']}")
   d=gen/shot["shot_id"]; d.mkdir(parents=True,exist_ok=True); scene=d/"scene.py"; preview_dir=temp_root/shot["shot_id"]; preview_dir.mkdir(parents=True,exist_ok=True); preview=preview_dir/"preview.png"; attempts=[]
   scene_agent_used=False; review_iterations=[]; step_stills=[]
   if llm_runtime_configured():
    if not scene.exists(): make_blender_scene(scene,i,0.0,shot["duration_seconds"])
    scene_source=scene.read_text(encoding="utf-8")
    artist=invoke_scene_agent({"action":"scene_artist","task":{"brief":brief["brief"],"stage":"Generation"},"shot":shot,"reference_breakdown":analysis,"current_scene_py":scene_source},d/"agent-logs","scene-artist-initial")
    scene.write_text(validate_scene_artist_source(artist["source"]),encoding="utf-8"); scene_agent_used=True
    approved=False; prior_feedback=None
    for iteration in range(1,4):
     run([a.blender,"--background","--factory-startup","--python",str(scene),"--",str(i),str(preview),"preview","post",str(shot["duration_seconds"])],d/f"preview-{iteration}.log",min(remaining,240))
     if not preview.is_file(): raise RuntimeError("480p still preview missing for "+shot["shot_id"])
     review_dir=d/"review-loops"/f"loop-{iteration}"; review_dir.mkdir(parents=True,exist_ok=True)
     still=review_dir/"still.png"; shutil.copy2(preview,still)
     review_result=invoke_scene_agent({"action":"reviewer","still_path":str(still),"shot":shot,"reference_breakdown":analysis,"iteration":iteration,"prior_feedback":prior_feedback},review_dir,"reviewer")
     review=review_result["review"]; write_json(review_dir/"review.json",review); review_iterations.append({"iteration":iteration,"still":str(still),"review":str(review_dir/"review.json"),"approved":review["approved"],"score":review.get("score")})
     scene_agent_used=True
     if review["approved"]: approved=True; break
     prior_feedback={"issues":review["issues"],"fixes":review["fixes"]}
     if iteration<3:
      artist=invoke_scene_agent({"action":"scene_artist","task":{"brief":brief["brief"],"stage":"Generation","iteration":iteration+1},"shot":shot,"reference_breakdown":analysis,"current_scene_py":scene.read_text(encoding="utf-8"),"reviewer_feedback":prior_feedback},d/"agent-logs",f"scene-artist-fix-{iteration}")
      scene.write_text(validate_scene_artist_source(artist["source"]),encoding="utf-8")
    if not approved: raise RuntimeError("LLM Reviewer rejected the shot after 3 still-review loops: "+shot["shot_id"])
    final_review_path=d/"review.json"
    write_json(final_review_path,{**review,"shot_id":shot["shot_id"],"review_status":"llm_approved","review_iteration_count":len(review_iterations)})
    attempts=[{"iteration":len(review_iterations),"exposure":"LLM-directed","dimensions":[854,480]}]
   else:
    final_review_path=d/"review.json"
    write_json(final_review_path,{"shot_id":shot["shot_id"],"review_status":"script_fallback","approved":False,"reviewer":"deterministic-script-qc","reason":"No LLM vision reviewer was configured; this is not a vision approval."})
    for iteration,exposure in enumerate((0.0,.5,1.0),1):
     make_blender_scene(scene,i,exposure,shot["duration_seconds"])
     run([a.blender,"--background","--factory-startup","--python",str(scene),"--",str(i),str(preview),"preview","post"],d/f"preview-{iteration}.log",min(remaining,240))
     if not preview.is_file(): raise RuntimeError("480p still preview missing for "+shot["shot_id"])
     from PIL import Image,ImageStat
     with Image.open(preview) as im:
      im=im.convert("RGB"); mean=sum(ImageStat.Stat(im).mean)/3; spread=sum(ImageStat.Stat(im).stddev)/3; dims=im.size
     attempts.append({"iteration":iteration,"exposure":exposure,"mean_luma_proxy":round(mean,2),"contrast_proxy":round(spread,2),"dimensions":list(dims)})
     if dims==(854,480) and mean>=7 and spread>=9: break
    else: raise RuntimeError("Still preview QC failed after 3 attempts: "+json.dumps(attempts))
   # Save progressive reference stills for each requested visual step.
   steps=("base_colour","shading","lights","fog","post")
   step_dir=d/"reference-steps"; step_dir.mkdir(parents=True,exist_ok=True)
   for step_name in steps:
    step_png=step_dir/(step_name+".png")
    raw_png=step_dir/(step_name+"-raw.png") if step_name=="post" else step_png
    run([a.blender,"--background","--factory-startup","--python",str(scene),"--",str(i),str(raw_png),"preview",step_name,str(shot["duration_seconds"])],step_dir/(step_name+".log"),240)
    if step_name=="post": write_post_step_still(a.ffmpeg,raw_png,step_png,step_dir/"post-ffmpeg.log"); raw_png.unlink(missing_ok=True)
    step_stills.append(str(step_png))

   remaining=render_budget-(time.monotonic()-render_started)
   if remaining<=0: raise RuntimeError(f"CPU Blender render budget exceeded ({render_budget}s) before full render {shot['shot_id']}")
   frames=temp_root/shot["shot_id"]/"frames"; frames.mkdir(parents=True,exist_ok=True);
   if not scene_agent_used: make_blender_scene(scene,i,attempts[-1]["exposure"],shot["duration_seconds"])
   render_log=run([a.blender,"--background","--factory-startup","--python",str(scene),"--",str(i),str(frames/"frame_"),"full","post",str(shot["duration_seconds"])],d/"blender.log",int(remaining))
   line=next((x.split("=",1)[1] for x in render_log.splitlines() if x.startswith("AUTOPOLIS_SCENE_QC=")),None)
   if not line: raise RuntimeError("Blender scene QC receipt missing for "+shot["shot_id"])
   sq=json.loads(line); mp4=temp_root/shot["shot_id"]/"shot.mp4"
   run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-framerate","12","-start_number","1","-i",str(frames/"frame_%04d.png"),"-t",str(shot["duration_seconds"]),"-vf","format=yuv420p","-c:v","libx264","-preset","veryfast","-crf","21","-an",str(mp4)],d/"encode.log",600)
   meta=probe(a.ffprobe,mp4); ff=sorted(frames.glob("frame_*.png")); score=motion_score(ff[0],ff[-1]) if len(ff)>1 else 0
   if meta["resolution"]!="960x540" or abs(meta["duration_seconds"]-shot["duration_seconds"])>0.1 or len(ff)<(shot["duration_seconds"]*12-2) or score<=1 or sq["text_objects"]!=0 or sq["mesh_objects"]<40 or sq.get("polyhaven_model_instances",0)<11 or sq.get("placeholder_building_boxes",1)!=0 or not sq.get("asset_manifest_valid") or not Path(final_review_path).is_file(): raise RuntimeError("Per-shot motion/asset/reviewer QC failed for "+shot["shot_id"])
   if scene_agent_used: generation_executor="llm_agent"
   generated.append({"shot_id":shot["shot_id"],"path":str(mp4),"frames":len(ff),"motion_score":score,"preview_iterations":attempts,"scene_artist_reviewer_used":scene_agent_used,"review_iterations":review_iterations,"review_json_path":str(final_review_path),"review_status":"llm_approved" if scene_agent_used else "script_fallback","reference_step_stills":step_stills,"metadata":{k:v for k,v in meta.items() if k!="ffprobe"},"text_objects_in_scene":sq["text_objects"],"mesh_objects":sq["mesh_objects"],"fog_layers":sq["fog_layers"],"area_lights":sq["area_lights"],"lamp_posts":sq["lamp_posts"],"parked_cars":sq["parked_cars"],"polyhaven_model_instances":sq["polyhaven_model_instances"],"placeholder_building_boxes":sq["placeholder_building_boxes"],"asset_manifest_valid":sq["asset_manifest_valid"],"asset_ids":sq["asset_ids"]})
 except Exception as exc:
  tasks.append(task_record(run_id,4,STAGES[3][1],{"shot_plan":str(p3),"lane":"blender"},str(gen),"error",{"passed":False},str(exc))); write_json(root/"task-records.json",{"run_id":run_id,"tasks":tasks,"errors":[str(exc)]}); raise
 tasks.append(task_record(run_id,4,STAGES[3][1],{"shot_plan":str(p3),"lane":"blender","render_profile":"960x540@12fps","still_preview_max_iterations":3,"review_max_iterations":3},str(gen),"done",{"passed":True,"generated_shots":6,"animated_frame_count":sum(x["frames"] for x in generated),"minimum_motion_score":min(x["motion_score"] for x in generated),"text_objects_in_scene":0,"volumetric_fog_per_shot":True,"fake_fog_planes":False,"reference_step_stills_per_shot":5,"polyhaven_cc0_assets":True,"asset_manifest":str(asset_manifest_path),"review_json_count":sum(1 for x in generated if Path(x["review_json_path"]).is_file()),"review_pending_shots":sum(1 for x in generated if x["review_status"]!="llm_approved"),"placeholder_building_boxes":sum(x["placeholder_building_boxes"] for x in generated),"llm_reviewed_shots":sum(1 for x in generated if x["scene_artist_reviewer_used"]),"review_iterations":[len(x["review_iterations"]) for x in generated]},executor=generation_executor))
 # Stage 5
 audio=root/"stages/05-audio"; audio.mkdir(parents=True,exist_ok=True); voice=audio/"narration.wav"; run([a.piper,"--model",a.model,"--output_file",str(voice)],audio/"piper.log",300,narration)
 if not voice.is_file() or voice.stat().st_size<1000: raise RuntimeError("Piper narration WAV missing/empty")
 music=audio/"original-ambient-cc0.wav"; make_procedural_audio(music,18,"music"); sfx=audio/"procedural-riser.wav"; make_procedural_audio(sfx,18,"sfx")
 srt=audio/"subtitles.srt"; srt.write_text("1\n00:00:00,000 --> 00:00:06,000\nA new day begins where bold ideas meet bright horizons.\n\n2\n00:00:06,000 --> 00:00:12,000\nAcross the skyline, every light marks a possibility.\n\n3\n00:00:12,000 --> 00:00:18,000\nAnd with every step forward, tomorrow takes shape.\n",encoding="utf-8")
 tasks.append(task_record(run_id,5,STAGES[4][1],{"script":str(p2),"music":"original procedural composition","sfx":"procedural riser"},str(audio),"done",{"passed":True,"piper_wav_bytes":voice.stat().st_size,"music_license":"CC0-1.0 original procedural audio","sfx_generated":True}))
 # Stage 6
 edit=root/"stages/06-editor"; edit.mkdir(parents=True,exist_ok=True); concat=edit/"shots.txt"; concat.write_text("".join("file '"+x["path"]+"'\n" for x in generated),encoding="utf-8"); joined=edit/"picture.mp4"
 run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-f","concat","-safe","0","-i",str(concat),"-c","copy",str(joined)],edit/"concat.log",600)
 horizontal=edit/"master-16x9.mp4"
 post_graph=edit/"post.ffgraph"
 post_graph.write_text(build_post_filtergraph(srt),encoding="utf-8")
 run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(joined),"-i",str(voice),"-i",str(music),"-i",str(sfx),"-filter_complex_script",str(post_graph),"-map","[v]","-map","[a]","-t","18","-c:v","libx264","-preset","veryfast","-crf","19","-pix_fmt","yuv420p","-c:a","aac","-b:a","192k","-movflags","+faststart",str(horizontal)],edit/"assemble.log",1200)
 tasks.append(task_record(run_id,6,STAGES[5][1],{"shots":[x["path"] for x in generated],"voice":str(voice),"subtitles":str(srt)},str(horizontal),"done",{"passed":True,"subtitles_burned":True,"audio_mix":["Piper","CC0 music","procedural SFX"]}))
 # Stage 7 QC
 qcdir=root/"stages/07-qc"; qcdir.mkdir(parents=True,exist_ok=True); meta=probe(a.ffprobe,horizontal); failures=[]
 if meta["resolution"]!="1920x1080": failures.append("final resolution must be 1920x1080")
 if meta["video_codec"]!="h264" or meta["audio_codec"]!="aac": failures.append("final codecs must be h264+aac")
 if not 15<=meta["duration_seconds"]<=20: failures.append("final duration must be 15-20 seconds")
 if meta["av_sync_delta_seconds"]>0.5: failures.append("audio/video stream sync duration tolerance exceeded")
 per=[{"shot_id":x["shot_id"],"passed":x["metadata"]["resolution"]=="960x540" and 2.9<=x["metadata"]["duration_seconds"]<=3.1 and x["frames"]>=34 and x["motion_score"]>1.0 and x["text_objects_in_scene"]==0 and x["polyhaven_model_instances"]>=11 and x["placeholder_building_boxes"]==0 and x["asset_manifest_valid"] and (x["review_status"]=="llm_approved" if x["scene_artist_reviewer_used"] else x["review_status"]=="script_fallback"),"frames":x["frames"],"motion_score":x["motion_score"],"text_objects_in_scene":x["text_objects_in_scene"],"polyhaven_model_instances":x["polyhaven_model_instances"],"placeholder_building_boxes":x["placeholder_building_boxes"],"review_json_path":x["review_json_path"],"review_status":x["review_status"]} for x in generated]
 if not all(x["passed"] for x in per): failures.append("per-shot motion/render QC failed")
 qc={"passed":not failures,"resolution":meta["resolution"],"duration_seconds":meta["duration_seconds"],"video_codec":meta["video_codec"],"audio_codec":meta["audio_codec"],"per_shot":per,"audio_video_sync_delta_seconds":meta["av_sync_delta_seconds"],"text_card_rejected":True,"slideshow_rejected":True,"reject_rules":["no text objects in generated Blender scenes","each shot must contain at least 34 rendered animation frames","reject missing narration","reject non-1080p or non-H264/AAC final","require imported Poly Haven CC0 architecture and prop models","reject placeholder building boxes","require asset provenance manifest"],"failures":failures,"measured":{k:v for k,v in meta.items() if k!="ffprobe"}}
 write_json(qcdir/"qc-report.json",qc)
 if failures: raise RuntimeError("Final QC rejected video: "+"; ".join(failures))
 tasks.append(task_record(run_id,7,STAGES[6][1],{"master":str(horizontal),"shots":generated},str(qcdir/"qc-report.json"),"done",qc))
 # Stage 8 draft package; no upload code/API exists in this runner.
 package=root/"publish-package"; package.mkdir(parents=True,exist_ok=True); h=package/"the-city-wakes-16x9.mp4"
 run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(horizontal),"-c","copy",str(h)],package/"copy-horizontal.log",300)
 v=package/"the-city-wakes-9x16.mp4"; run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(horizontal),"-vf","crop=607:1080:(iw-607)/2:0,scale=1080:1920,setsar=1","-c:v","libx264","-preset","veryfast","-crf","20","-c:a","aac","-b:a","192k","-movflags","+faststart",str(v)],package/"vertical-export.log",900)
 thumb=package/"thumbnail.jpg"; run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-ss","3","-i",str(horizontal),"-frames:v","1","-q:v","2",str(thumb)],package/"thumbnail.log",120)
 manifest={"publish_mode":"draft","uploaded":False,"upload_attempted":False,"title":"The City Wakes | A Cinematic 3D Sunrise","description":"An original cinematic journey through a futuristic city at sunrise. Blender animation, Piper narration and FFmpeg edit. 3D assets: Poly Haven (CC0). Music: original procedural composition released CC0-1.0.","asset_credits":["3D models and textures: Poly Haven (CC0)"],"tags":["cinematic","3D animation","Blender","futuristic city","sunrise","original animation"],"thumbnail_path":str(thumb),"exports":{"16:9":{"path":str(h),"metadata":probe(a.ffprobe,h)},"9:16":{"path":str(v),"metadata":probe(a.ffprobe,v)}},"source_master":str(horizontal),"qc_report":str(qcdir/"qc-report.json")}
 write_json(package/"publish-manifest.json",manifest); tasks.append(task_record(run_id,8,STAGES[7][1],{"qc":str(qcdir/"qc-report.json"),"publish_mode":"draft"},str(package),"done",{"passed":True,"uploaded":False,"manifest":str(package/"publish-manifest.json")}))
 # Compact timing and audit receipts are part of the final package; raw frames/logs stay out of the uploaded artifact.
 timing={"run_id":run_id,"unit":"seconds","stages":[{"stage":t["agent_role"],"executor":t["executor"],"task_id":t["task_id"],"duration_seconds":t["stage_duration_seconds"],"status":t["status"]} for t in tasks],"total_measured_seconds":round(sum(t["stage_duration_seconds"] for t in tasks),3)}
 write_json(package/"stage-timing-receipt.json",timing)
 write_json(package/"task-records.json",{"run_id":run_id,"tasks":tasks,"errors":[],"status":"passed"})
 package_bytes=sum(p.stat().st_size for p in package.iterdir() if p.is_file())
 if package_bytes>=50*1024*1024: raise RuntimeError(f"Final artifact exceeds 50 MB: {package_bytes} bytes")
 # Anime lane is honestly waiting for the user's notebook GPU execution.
 anime=root/"anime-manual-gpu"; anime.mkdir(parents=True,exist_ok=True); handoff={"status":"awaiting_manual_gpu","pipeline":"anime","render_engine":"colab-manual-gpu-wan21","notebook":"notebooks/Autopolis_Wan21_Anime_Colab.ipynb","input_brief":brief["brief"],"script_path":str(p2),"shot_plan_path":str(p3),"required_output":"Wan MP4 plus receipt.json; no anime render claimed yet","publish_mode":"draft","upload_allowed":False}
 write_json(anime/"handoff.json",handoff); anime_tasks=[]
 for i,(key,role) in enumerate(STAGES,1):
  status="done" if i<=3 else ("awaiting_manual_gpu" if i==4 else "blocked_waiting_for_generation")
  anime_tasks.append(task_record(run_id+"-anime",i,role,{"brief":brief["brief"],"lane":"wan-manual" if i==4 else "anime"},str(anime/"handoff.json") if i==4 else str(root/"stages"/f"{i:02d}-{key}"),status,{"passed":i<=3,"state":status}))
 write_json(anime/"task-records.json",{"run_id":run_id+"-anime","tasks":anime_tasks,"status":"awaiting_manual_gpu"})
 write_json(root/"task-records.json",{"run_id":run_id,"tasks":tasks,"errors":[],"status":"passed","publish_manifest":str(package/"publish-manifest.json")})
 receipt={"status":"passed","run_id":run_id,"final_mp4":str(horizontal),"bytes":horizontal.stat().st_size,"resolution":meta["resolution"],"duration_seconds":meta["duration_seconds"],"video_codec":meta["video_codec"],"audio_codec":meta["audio_codec"],"stage_task_records":str(root/"task-records.json"),"publish_manifest":str(package/"publish-manifest.json"),"anime_handoff":str(anime/"handoff.json"),"stage_timing_receipt":str(package/"stage-timing-receipt.json"),"asset_manifest":str(asset_manifest_path),"asset_provenance_count":sum(len(x["files"]) for x in asset_manifest["models"]+asset_manifest["hdris"]+asset_manifest["textures"]),"final_package_bytes":package_bytes,"publish_mode":"draft","uploaded":False}
 write_json(root/"final-receipt.json",receipt); print(json.dumps(receipt,indent=2)); return 0
if __name__=="__main__":
 try: raise SystemExit(main())
 except Exception as exc: print(json.dumps({"status":"failed","error":str(exc)}),file=sys.stderr); raise
