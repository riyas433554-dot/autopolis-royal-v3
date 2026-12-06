#!/usr/bin/env python3
"""Eight-role, evidence-first short-video pipeline; draft-only, never uploads."""
from __future__ import annotations
import argparse, json, math, subprocess, sys, uuid, wave, time, os
from pathlib import Path
_STAGE_CLOCK = time.perf_counter()
STAGES=[("brief_reference_analyst","Brief + Reference Analyst"),("scriptwriter","Scriptwriter"),("storyboard_shot_planner","Storyboard / Shot Planner"),("generation","Generation"),("voice_music_sfx","Voice / Music / SFX"),("editor","Editor"),("colorist_qc_chief","Colorist + QC Chief"),("publish_agent","Publish Agent")]
def write_json(path,data):
 path.parent.mkdir(parents=True,exist_ok=True); path.write_text(json.dumps(data,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
def run(cmd,log,timeout=3600,input_text=None):
 log.parent.mkdir(parents=True,exist_ok=True)
 try:
  p=subprocess.run(cmd,input=input_text,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=timeout,check=False)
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
def make_blender_scene(path,shot):
 source=r'''
import bpy,sys,json,os
from mathutils import Vector
args=sys.argv[sys.argv.index("--")+1:]; shot=int(args[0]); output=args[1]
scene=bpy.context.scene; bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
engine_ids={x.identifier for x in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}; scene.render.engine="BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engine_ids else "BLENDER_EEVEE"; scene.render.resolution_x=1920; scene.render.resolution_y=1080; scene.render.resolution_percentage=100; scene.render.fps=24; scene.frame_start=1; scene.frame_end=144
scene.render.image_settings.file_format="PNG"; scene.render.image_settings.color_mode="RGB"; scene.render.filepath=output; scene.world.color=(0.008,0.018,0.045)
# CPU-safe EEVEE sample count; keep 1920x1080 and all 144 frames.
for engine_name in ("eevee","eevee_next"):
 settings=getattr(scene,engine_name,None)
 if settings is not None and hasattr(settings,"taa_render_samples"): settings.taa_render_samples=8
scene.render.threads_mode="FIXED"; scene.render.threads=max(1,min(8,os.cpu_count() or 2))
def mat(name,color,metal=0,em=0):
 m=bpy.data.materials.new(name); m.diffuse_color=(*color,1); m.use_nodes=True; b=m.node_tree.nodes.get("Principled BSDF"); b.inputs["Base Color"].default_value=(*color,1); b.inputs["Metallic"].default_value=metal
 e=b.inputs.get("Emission Color") or b.inputs.get("Emission")
 if e: e.default_value=(*color,1)
 s=b.inputs.get("Emission Strength")
 if s: s.default_value=em
 return m
glass=mat("Midnight glass",(0.018,0.055,0.12),.65); cyan=mat("Window emission",(.02,.55,.95),.15,3.2); gold=mat("Sunrise",(1,.28,.055),.1,3.0); floor=mat("Reflective plaza",(.018,.035,.07),.72)
fb=floor.node_tree.nodes.get("Principled BSDF"); fb.inputs["Roughness"].default_value=.16
if "Coat Weight" in fb.inputs: fb.inputs["Coat Weight"].default_value=.35
bpy.ops.mesh.primitive_plane_add(size=160,location=(0,0,-.1)); bpy.context.object.data.materials.append(floor)
for i in range(15):
 x=(i-7)*2.6; h=3+((i*13)%8)*1.3; bpy.ops.mesh.primitive_cube_add(size=1,location=(x,5,h/2)); o=bpy.context.object; o.dimensions=(1.8,2.8,h); o.data.materials.append(glass); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
 # Two columns of individually emissive windows per facade, with a small subset dimmed for natural variation.
 for z in range(1,int(h),2):
  for col in range(2):
   bpy.ops.mesh.primitive_cube_add(size=1,location=(x-.55+col*.95,3.56,z))
   w=bpy.context.object; w.dimensions=(.035,.045,.48); w.data.materials.append(cyan if (i+z+col)%5 else gold)
bpy.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=24,radius=1.25,location=(0,7,6)); sun=bpy.context.object; sun.data.materials.append(gold)
bpy.ops.object.light_add(type="AREA",location=(0,-8,16)); key=bpy.context.object; key.data.energy=4200; key.data.shape="DISK"; key.data.size=14
bpy.ops.object.light_add(type="AREA",location=(-10,4,8)); fill=bpy.context.object; fill.data.energy=1800; fill.data.color=(.08,.3,1); fill.data.size=10
# Expensive cinematic effects are opt-in; default keeps lightweight world, emissive windows, reflective plaza.
if os.environ.get("AUTOPOLIS_CINEMATIC_EFFECTS","0")=="1":
 world=bpy.data.worlds.new("Blue-hour to sunrise gradient"); scene.world=world; world.use_nodes=True
 wn=world.node_tree.nodes; wn.clear(); sky=wn.new("ShaderNodeTexSky"); sky.sky_type="NISHITA"; sky.sun_elevation=.22; sky.sun_rotation=2.2; sky.air_density=1.1; sky.dust_density=1.4
 bg=wn.new("ShaderNodeBackground"); bg.inputs["Strength"].default_value=.32; out=wn.new("ShaderNodeOutputWorld"); world.node_tree.links.new(sky.outputs["Color"],bg.inputs["Color"]); world.node_tree.links.new(bg.outputs["Background"],out.inputs["Surface"])
 scene.use_nodes=True; cn=scene.node_tree.nodes; cn.clear(); rl=cn.new("CompositorNodeRLayers"); glare=cn.new("CompositorNodeGlare"); glare.glare_type="FOG_GLOW"; glare.quality="MEDIUM"; glare.threshold=1.2; glare.size=7; glare.mix=-.88; comp=cn.new("CompositorNodeComposite"); scene.node_tree.links.new(rl.outputs["Image"],glare.inputs["Image"]); scene.node_tree.links.new(glare.outputs["Image"],comp.inputs["Image"])
starts=[(18,-30,13),(-10,-18,8),(1,-28,5)]; ends=[(12,-25,11),(-2,-13,7),(1,-16,4)]; targets=[(0,4,3.4),(0,5,4),(0,4,3)]
bpy.ops.object.camera_add(location=starts[shot-1]); cam=bpy.context.object; cam.rotation_euler=(Vector(targets[shot-1])-cam.location).to_track_quat("-Z","Y").to_euler(); scene.camera=cam; cam.data.lens=[38,55,32][shot-1]
cam.keyframe_insert(data_path="location",frame=1); cam.keyframe_insert(data_path="rotation_euler",frame=1)
cam.location=ends[shot-1]; orbit_target=Vector(targets[shot-1])+Vector((2.2 if shot!=2 else -2.0,0,.25)); cam.rotation_euler=(orbit_target-cam.location).to_track_quat("-Z","Y").to_euler(); cam.keyframe_insert(data_path="location",frame=144); cam.keyframe_insert(data_path="rotation_euler",frame=144)
sun.location.z=5.2; sun.keyframe_insert(data_path="location",frame=1); sun.location.z=6.3; sun.keyframe_insert(data_path="location",frame=144)
scene.view_settings.view_transform="Standard"; scene.render.image_settings.compression=20
print("AUTOPOLIS_SCENE_QC="+json.dumps({"text_objects":sum(1 for o in scene.objects if o.type=="FONT"),"mesh_objects":sum(1 for o in scene.objects if o.type=="MESH")}))
bpy.ops.render.render(animation=True)
'''
 path.write_text(source,encoding="utf-8")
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
 write_json(root/"run-start.json",{"run_id":run_id,"status":"running","cpu_render_budget_seconds":1500,"cinematic_effects_enabled":os.environ.get("AUTOPOLIS_CINEMATIC_EFFECTS","0")=="1"})
 brief={"title":"The City Wakes","brief":a.brief,"target_duration_seconds":18,"style":"cinematic 3D; midnight-blue architecture, cyan lights, warm sunrise","reference_source":"brief-only; no external reference supplied","publish_mode":"draft"}
 # Stage 1
 analysis={"style":brief["style"],"shot_length_seconds":[6,6,6],"camera":["wide establishing dolly","medium architectural tracking","low forward glide"],"grade":{"contrast":"moderately high","palette":["midnight blue","cyan","sunrise gold"],"saturation":"moderate"},"reference_source":brief["reference_source"],"reference_match_claimed":False}
 p1=root/"stages/01-brief-reference-analyst/analysis.json"; write_json(p1,analysis); tasks.append(task_record(run_id,1,STAGES[0][1],brief,str(p1),"done",{"passed":True,"external_reference":"not supplied"}))
 # Stage 2
 narration="A new day begins where bold ideas meet bright horizons. Across the skyline, every light marks a possibility. And with every step forward, tomorrow takes shape."
 p2=root/"stages/02-scriptwriter/script.json"; write_json(p2,{"title":"The City Wakes","narration_text":narration,"word_count":len(narration.split()),"estimated_seconds":18,"description":"An original cinematic journey through a futuristic city at sunrise."}); tasks.append(task_record(run_id,2,STAGES[1][1],{"brief":brief["brief"],"analysis":str(p1)},str(p2),"done",{"passed":True,"narration_nonempty":True}))
 route_text=run(["node","--input-type=module","-e","import {resolveVideoPipeline} from './api/video-task-routing.js'; console.log(JSON.stringify(resolveVideoPipeline({deliverable_type:'video',video_pipeline:'3d'})))"],root/"router.log",120)
 route=json.loads(route_text.strip().splitlines()[-1])
 if route.get("engine")!="blender" or route.get("pipeline")!="3d": raise RuntimeError("Router did not select Blender: "+str(route))
 # Stage 3
 shots=[{"shot_id":f"shot-0{i}","duration_seconds":6,"lane":route["engine"],"camera":cam,"visual":vis} for i,(cam,vis) in enumerate([("wide establishing dolly","sunrise reveals the full skyline"),("medium architectural tracking","camera tracks glowing windows and glass towers"),("low forward glide","low glide toward the warm horizon")],1)]
 p3=root/"stages/03-storyboard/shot-plan.json"; write_json(p3,{"total_duration_seconds":18,"shots":shots,"lane_router":{"source":"api/video-task-routing.js","pipeline":route["pipeline"],"engine":route["engine"],"recipe":route["recipe"]}}); tasks.append(task_record(run_id,3,STAGES[2][1],{"script":str(p2),"analysis":str(p1)},str(p3),"done",{"passed":True,"shot_count":3,"all_shots_3_to_8_seconds":True,"lane":"blender"}))
 # Stage 4
 generated=[]; gen=root/"stages/04-generation"
 try:
  render_started=time.monotonic(); render_budget=1500
  for i,shot in enumerate(shots,1):
   remaining=render_budget-(time.monotonic()-render_started)
   if remaining<=0: raise RuntimeError(f"CPU Blender render budget exceeded ({render_budget}s) before {shot['shot_id']}")
   d=gen/shot["shot_id"]; frames=d/"frames"; frames.mkdir(parents=True,exist_ok=True); scene=d/"scene.py"; make_blender_scene(scene,i); render_log=run([a.blender,"--background","--factory-startup","--python",str(scene),"--",str(i),str(frames/"frame_")],d/"blender.log",int(remaining))
   qc_line=next((line.split("=",1)[1] for line in render_log.splitlines() if line.startswith("AUTOPOLIS_SCENE_QC=")),None)
   if not qc_line: raise RuntimeError("Blender scene QC receipt missing for "+shot["shot_id"])
   scene_qc=json.loads(qc_line)
   mp4=d/"shot.mp4"; run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-framerate","24","-start_number","1","-i",str(frames/"frame_%04d.png"),"-t","6","-vf","format=yuv420p","-c:v","libx264","-preset","veryfast","-crf","20","-an",str(mp4)],d/"encode.log",900)
   meta=probe(a.ffprobe,mp4); frame_files=sorted(frames.glob("frame_*.png"))
   score=motion_score(frame_files[0],frame_files[-1]) if len(frame_files)>1 else 0
   if meta["resolution"]!="1920x1080" or not 5.9<=meta["duration_seconds"]<=6.1 or len(frame_files)<140 or score<=1.0 or scene_qc["text_objects"]!=0 or scene_qc["mesh_objects"]<10: raise RuntimeError("Per-shot motion/scene QC failed for "+shot["shot_id"])
   generated.append({"shot_id":shot["shot_id"],"path":str(mp4),"frames":len(frame_files),"motion_score":score,"metadata":{k:v for k,v in meta.items() if k!="ffprobe"},"text_objects_in_scene":scene_qc["text_objects"],"mesh_objects":scene_qc["mesh_objects"]})
 except Exception as exc:
  tasks.append(task_record(run_id,4,STAGES[3][1],{"shot_plan":str(p3),"lane":"blender"},str(gen),"error",{"passed":False},str(exc))); write_json(root/"task-records.json",{"run_id":run_id,"tasks":tasks,"errors":[str(exc)]}); raise
 tasks.append(task_record(run_id,4,STAGES[3][1],{"shot_plan":str(p3),"lane":"blender"},str(gen),"done",{"passed":True,"generated_shots":3,"animated_frame_count":sum(x["frames"] for x in generated),"minimum_motion_score":min(x["motion_score"] for x in generated),"text_objects_in_scene":0}))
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
 run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(joined),"-i",str(voice),"-i",str(music),"-i",str(sfx),"-filter_complex","[0:v]subtitles='"+str(srt).replace(":","\\:")+"',eq=contrast=1.08:saturation=1.12[v];[1:a]volume=1.0[vo];[2:a]volume=0.10[mu];[3:a]volume=0.06[fx];[vo][mu][fx]amix=inputs=3:duration=longest:dropout_transition=2[a]","-map","[v]","-map","[a]","-t","18","-c:v","libx264","-preset","veryfast","-crf","19","-pix_fmt","yuv420p","-c:a","aac","-b:a","192k","-movflags","+faststart",str(horizontal)],edit/"assemble.log",1200)
 tasks.append(task_record(run_id,6,STAGES[5][1],{"shots":[x["path"] for x in generated],"voice":str(voice),"subtitles":str(srt)},str(horizontal),"done",{"passed":True,"subtitles_burned":True,"audio_mix":["Piper","CC0 music","procedural SFX"]}))
 # Stage 7 QC
 qcdir=root/"stages/07-qc"; qcdir.mkdir(parents=True,exist_ok=True); meta=probe(a.ffprobe,horizontal); failures=[]
 if meta["resolution"]!="1920x1080": failures.append("final resolution must be 1920x1080")
 if meta["video_codec"]!="h264" or meta["audio_codec"]!="aac": failures.append("final codecs must be h264+aac")
 if not 15<=meta["duration_seconds"]<=20: failures.append("final duration must be 15-20 seconds")
 if meta["av_sync_delta_seconds"]>0.5: failures.append("audio/video stream sync duration tolerance exceeded")
 per=[{"shot_id":x["shot_id"],"passed":x["metadata"]["resolution"]=="1920x1080" and 5.9<=x["metadata"]["duration_seconds"]<=6.1 and x["frames"]>=140 and x["motion_score"]>1.0 and x["text_objects_in_scene"]==0,"frames":x["frames"],"motion_score":x["motion_score"],"text_objects_in_scene":x["text_objects_in_scene"]} for x in generated]
 if not all(x["passed"] for x in per): failures.append("per-shot motion/render QC failed")
 qc={"passed":not failures,"resolution":meta["resolution"],"duration_seconds":meta["duration_seconds"],"video_codec":meta["video_codec"],"audio_codec":meta["audio_codec"],"per_shot":per,"audio_video_sync_delta_seconds":meta["av_sync_delta_seconds"],"text_card_rejected":True,"slideshow_rejected":True,"reject_rules":["no text objects in generated Blender scenes","each shot must contain at least 140 rendered animation frames","reject missing narration","reject non-1080p or non-H264/AAC final"],"failures":failures,"measured":{k:v for k,v in meta.items() if k!="ffprobe"}}
 write_json(qcdir/"qc-report.json",qc)
 if failures: raise RuntimeError("Final QC rejected video: "+"; ".join(failures))
 tasks.append(task_record(run_id,7,STAGES[6][1],{"master":str(horizontal),"shots":generated},str(qcdir/"qc-report.json"),"done",qc))
 # Stage 8 draft package; no upload code/API exists in this runner.
 package=root/"publish-package"; package.mkdir(parents=True,exist_ok=True); h=package/"the-city-wakes-16x9.mp4"
 run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(horizontal),"-c","copy",str(h)],package/"copy-horizontal.log",300)
 v=package/"the-city-wakes-9x16.mp4"; run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-i",str(horizontal),"-vf","crop=607:1080:(iw-607)/2:0,scale=1080:1920,setsar=1","-c:v","libx264","-preset","veryfast","-crf","20","-c:a","aac","-b:a","192k","-movflags","+faststart",str(v)],package/"vertical-export.log",900)
 thumb=package/"thumbnail.jpg"; run([a.ffmpeg,"-y","-hide_banner","-loglevel","error","-ss","3","-i",str(horizontal),"-frames:v","1","-q:v","2",str(thumb)],package/"thumbnail.log",120)
 manifest={"publish_mode":"draft","uploaded":False,"upload_attempted":False,"title":"The City Wakes | A Cinematic 3D Sunrise","description":"An original cinematic journey through a futuristic city at sunrise. Blender animation, Piper narration and FFmpeg edit. Music: original procedural composition released CC0-1.0.","tags":["cinematic","3D animation","Blender","futuristic city","sunrise","original animation"],"thumbnail_path":str(thumb),"exports":{"16:9":{"path":str(h),"metadata":probe(a.ffprobe,h)},"9:16":{"path":str(v),"metadata":probe(a.ffprobe,v)}},"source_master":str(horizontal),"qc_report":str(qcdir/"qc-report.json")}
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
 receipt={"status":"passed","run_id":run_id,"final_mp4":str(horizontal),"bytes":horizontal.stat().st_size,"resolution":meta["resolution"],"duration_seconds":meta["duration_seconds"],"video_codec":meta["video_codec"],"audio_codec":meta["audio_codec"],"stage_task_records":str(root/"task-records.json"),"publish_manifest":str(package/"publish-manifest.json"),"anime_handoff":str(anime/"handoff.json"),"stage_timing_receipt":str(package/"stage-timing-receipt.json"),"final_package_bytes":package_bytes,"publish_mode":"draft","uploaded":False}
 write_json(root/"final-receipt.json",receipt); print(json.dumps(receipt,indent=2)); return 0
if __name__=="__main__":
 try: raise SystemExit(main())
 except Exception as exc: print(json.dumps({"status":"failed","error":str(exc)}),file=sys.stderr); raise
