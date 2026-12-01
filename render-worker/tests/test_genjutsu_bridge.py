import pytest
from genjutsu_bridge import bind_workflow, cleanup_comfy_job_files, resolve_comfy_output_path, safe_relative_path, validate_bindings, validate_media_mapping

SUPABASE = "https://project.supabase.co"
VIDEO = "company/8/tasks/17/123e4567-e89b-12d3-a456-426614174000/drive.mp4"
IMAGE = "company/8/tasks/17/123e4567-e89b-12d3-a456-426614174001/character.png"

def signed(path):
    return {"path": path, "signed_url": SUPABASE + "/storage/v1/object/sign/autopolis-company-media/" + path + "?token=short"}

def test_media_mapping_requires_exact_task_company_and_supabase_signed_urls():
    mapped = validate_media_mapping(17, 8, [VIDEO, IMAGE], [signed(VIDEO), signed(IMAGE)], SUPABASE)
    assert len(mapped) == 2
    with pytest.raises(ValueError, match="task/company scope"):
        validate_media_mapping(17, 9, [VIDEO, IMAGE], [signed(VIDEO), signed(IMAGE)], SUPABASE)
    with pytest.raises(ValueError, match="configured Supabase Storage origin"):
        validate_media_mapping(17, 8, [VIDEO, IMAGE], [
            {**signed(VIDEO), "signed_url": "https://evil.example/storage/v1/object/sign/x"},
            signed(IMAGE),
        ], SUPABASE)

def test_media_mapping_rejects_wrong_order_and_traversal():
    with pytest.raises(ValueError, match="driving video"):
        validate_media_mapping(17, 8, [IMAGE, VIDEO], [signed(IMAGE), signed(VIDEO)], SUPABASE)
    assert not safe_relative_path("company/8/tasks/17/../private.mp4")
    assert not safe_relative_path("company/8/tasks/17/file\\\\name.mp4")

def test_workflow_bindings_are_checked_and_replaced_before_submission():
    workflow = {
        "1": {"class_type": "LoadVideo", "inputs": {"file": "source.mp4"}},
        "2": {"class_type": "LoadImage", "inputs": {"image": "character.png"}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "placeholder"}},
        "4": {"class_type": "SaveVideo", "inputs": {"video": ["1", 0]}},
    }
    bindings = {
        "video": {"node_id": "1", "input": "file"},
        "reference_images": [{"node_id": "2", "input": "image"}],
        "prompt": {"node_id": "3", "input": "text"},
        "output_node_ids": ["4"],
    }
    checked = validate_bindings(bindings, workflow, 1)
    graph = bind_workflow(workflow, bindings, ["autopolis/source.mp4", "autopolis/character.png"], "cinematic motion", 123)
    assert graph["1"]["inputs"]["file"] == "autopolis/source.mp4"
    assert graph["2"]["inputs"]["image"] == "autopolis/character.png"
    assert graph["3"]["inputs"]["text"] == "cinematic motion"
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
