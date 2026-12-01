import pytest
from genjutsu_bridge import bind_workflow, build_genjutsu_prompt, check_workflow_object_info, cleanup_comfy_job_files, compute_frame_plan, is_production_ready, resolve_comfy_output_path, safe_relative_path, should_keep_source_audio, validate_bindings, validate_media_mapping, validate_media_paths

SUPABASE = "https://project.supabase.co"
VIDEO = "company/8/tasks/17/123e4567-e89b-12d3-a456-426614174000/drive.mp4"
IMAGE = "company/8/tasks/17/123e4567-e89b-12d3-a456-426614174001/character.png"
REFVIDEO = "company/8/tasks/17/123e4567-e89b-12d3-a456-426614174002/style-reference.mp4"

def signed(path):
    return {"path": path, "signed_url": SUPABASE + "/storage/v1/object/sign/autopolis-company-media/" + path + "?token=short"}

def test_media_mapping_requires_exact_task_company_and_supabase_signed_urls():
    mapped = validate_media_mapping(17, 8, [VIDEO, IMAGE], [signed(VIDEO), signed(IMAGE)], SUPABASE)
    assert len(mapped) == 2
    video_ref = validate_media_mapping(17, 8, [VIDEO, REFVIDEO], [signed(VIDEO), signed(REFVIDEO)], SUPABASE)
    assert video_ref[1]["extension"] == ".mp4"
    with pytest.raises(ValueError, match="task/company scope"):
        validate_media_mapping(17, 9, [VIDEO, IMAGE], [signed(VIDEO), signed(IMAGE)], SUPABASE)
    with pytest.raises(ValueError, match="exact private object path"):
        validate_media_mapping(17, 8, [VIDEO, IMAGE], [
            {**signed(VIDEO), "signed_url": SUPABASE + "/storage/v1/object/sign/autopolis-company-media/" + IMAGE + "?token=wrong-object"},
            signed(IMAGE),
        ], SUPABASE)
    with pytest.raises(ValueError, match="exact private object path"):
        validate_media_mapping(17, 8, [VIDEO, IMAGE], [
            {**signed(VIDEO), "signed_url": "https://evil.example/storage/v1/object/sign/autopolis-company-media/" + VIDEO + "?token=wrong-host"},
            signed(IMAGE),
        ], SUPABASE)

def test_media_mapping_rejects_wrong_order_and_traversal():
    with pytest.raises(ValueError, match="driving video"):
        validate_media_mapping(17, 8, [IMAGE, VIDEO], [signed(IMAGE), signed(VIDEO)], SUPABASE)
    assert not safe_relative_path("company/8/tasks/17/../private.mp4")
    assert not safe_relative_path("company/8/tasks/17/file\\name.mp4")

def test_workflow_bindings_are_checked_and_replaced_before_submission():
    workflow = {
        "1": {"class_type": "LoadVideo", "inputs": {"file": "source.mp4"}},
        "2": {"class_type": "LoadImage", "inputs": {"image": "character.png"}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "placeholder"}},
        "4": {"class_type": "SaveVideo", "inputs": {"video": ["1", 0]}},
        "5": {"class_type": "WanAnimateToVideo", "inputs": {"width": 832, "height": 480, "length": 77}},
        "6": {"class_type": "KSampler", "inputs": {"seed": 0}},
    }
    bindings = {
        "video": {"node_id": "1", "input": "file"},
        "reference_images": [{"node_id": "2", "input": "image"}],
        "prompt": {"node_id": "3", "input": "text"},
        "seed": {"node_id": "6", "input": "seed"},
        "width": {"node_id": "5", "input": "width"},
        "height": {"node_id": "5", "input": "height"},
        "frames": {"node_id": "5", "input": "length"},
        "output_node_ids": ["4"],
    }
    validate_bindings(bindings, workflow, 1)
    graph = bind_workflow(workflow, bindings, ["autopolis/source.mp4", "autopolis/character.png"],
                          "cinematic motion", 123, width=1920, height=1080, frames=65)
    assert graph["1"]["inputs"]["file"] == "autopolis/source.mp4"
    assert graph["2"]["inputs"]["image"] == "autopolis/character.png"
    assert graph["3"]["inputs"]["text"] == "cinematic motion"
    assert graph["5"]["inputs"] == {"width": 1920, "height": 1080, "length": 65}
    assert graph["6"]["inputs"]["seed"] == 123
    assert graph["4"]["inputs"]["video"] == ["1", 0]
    with pytest.raises(ValueError, match="missing node/input"):
        validate_bindings({**bindings, "video": {"node_id": "99", "input": "file"}}, workflow, 1)

def test_comfy_input_and_output_files_are_removed_after_job(tmp_path):
    input_root = tmp_path / 'comfy-input'
    output_root = tmp_path / 'comfy-output'
    input_job = input_root / 'autopolis' / '8' / '17' / 'job_1'
    output_job = output_root / 'autopolis' / 'job_1'
    input_job.mkdir(parents=True)
    output_job.mkdir(parents=True)
    (input_job / 'source.mp4').write_bytes(b'private')
    output_file = output_job / 'render.mp4'
    output_file.write_bytes(b'generated')
    item = {'filename':'render.mp4','subfolder':'autopolis/job_1','type':'output'}
    assert resolve_comfy_output_path(str(output_root), item) == output_file.resolve()
    cleanup_comfy_job_files({'comfy_input_dir':str(input_root),'comfy_output_dir':str(output_root)},
                            'autopolis/8/17/job_1', item)
    assert not input_job.exists()
    assert not output_file.exists()

def test_comfy_output_path_rejects_traversal(tmp_path):
    with pytest.raises(RuntimeError, match='unsafe'):
        resolve_comfy_output_path(str(tmp_path), {'filename':'../outside.mp4','subfolder':'','type':'output'})

def test_workflow_readiness_reports_missing_custom_nodes_and_model_files():
    workflow = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "wan2.2_animate_14B_bf16.safetensors"}},
        "2": {"class_type": "DWPreprocessor", "inputs": {"bbox_detector": "yolox_l.torchscript.pt"}},
        "3": {"class_type": "CustomVideoNode", "inputs": {}},
    }
    object_info = {
        "UNETLoader": {"input": {"required": {"unet_name": ["COMBO", {"options": ["other-model.safetensors"]}]}}},
        "DWPreprocessor": {"input": {"required": {"bbox_detector": ["COMBO", {"options": ["other-detector.pt"]}]}}},
    }
    result = check_workflow_object_info(workflow, object_info)
    assert result["missing_nodes"] == ["CustomVideoNode"]
    assert result["missing_models"] == ["DWPreprocessor.bbox_detector=yolox_l.torchscript.pt",
                                        "UNETLoader.unet_name=wan2.2_animate_14B_bf16.safetensors"]

def test_frame_plan_preserves_orientation_and_limits_single_window():
    landscape = compute_frame_plan({'duration_seconds': 4.0, 'width': 1920, 'height': 1080})
    assert landscape['frames'] % 4 == 1
    assert landscape['output_width'] == 1920 and landscape['output_height'] == 1088
    portrait = compute_frame_plan({'duration_seconds': 4.0, 'width': 1080, 'height': 1920})
    assert portrait['output_width'] == 1088 and portrait['output_height'] == 1920
    with pytest.raises(RuntimeError, match='single-window recast limit'):
        compute_frame_plan({'duration_seconds': 6.0, 'width': 1920, 'height': 1080})

def test_worker_job_payload_stores_only_scoped_object_paths(tmp_path, monkeypatch):
    import json
    import genjutsu_bridge as bridge
    monkeypatch.setattr(bridge, "DB_PATH", str(tmp_path / "jobs.sqlite"))
    bridge.init_db()
    body = {
        "task_id": 17, "company_id": 8, "action": "genjutsu_recast",
        "input_paths": [VIDEO, IMAGE], "request": "recast",
    }
    job_id, status = bridge.enqueue_job(body)
    row = bridge.get_job(job_id)
    stored = json.loads(row["payload"])
    assert status == "queued"
    assert stored["input_paths"] == [VIDEO, IMAGE]
    assert "media_inputs" not in stored and "signed_url" not in row["payload"]

def test_media_paths_are_validated_without_persisting_download_tokens():
    assert validate_media_paths(17, 8, [VIDEO, IMAGE]) == [VIDEO, IMAGE]
    assert validate_media_paths(17, 8, [VIDEO, REFVIDEO]) == [VIDEO, REFVIDEO]
    with pytest.raises(ValueError, match="task/company scope"):
        validate_media_paths(17, 8, [VIDEO.replace("company/8/", "company/9/"), IMAGE])

def test_recast_prompt_preserves_camera_motion_and_removes_preview_marker():
    prompt = build_genjutsu_prompt("[PREVIEW-ONLY] [KEEP-SOURCE-AUDIO] [SILENT-DELIVERABLE] Keep the source action.")
    assert not prompt.lower().startswith("[preview-only]")
    assert "camera movement" in prompt
    assert "temporal" not in prompt
    assert "avoid flicker, warping" in prompt
    assert "[KEEP-SOURCE-AUDIO]" not in prompt\n    assert "[SILENT-DELIVERABLE]" not in prompt

def test_source_audio_is_omitted_unless_explicitly_authorized():
    assert not should_keep_source_audio("recast this clip", True)
    assert should_keep_source_audio("[KEEP-SOURCE-AUDIO] preserve licensed source audio", True)
    assert not should_keep_source_audio("[KEEP-SOURCE-AUDIO] keep audio", False)

def test_final_production_ready_requires_visual_and_audio_completion():
    assert is_production_ready(True, True)
    assert not is_production_ready(True, False)
    assert not is_production_ready(False, True)
