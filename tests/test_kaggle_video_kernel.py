import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KERNEL = ROOT / "kaggle/video-company-p3"
METADATA = KERNEL / "kernel-metadata.json"
NOTEBOOK = KERNEL / "autopolis_video_company.ipynb"
WORKFLOW = ROOT / ".github/workflows/kaggle-video-company.yml"


class KaggleVideoKernelContractTests(unittest.TestCase):
    def test_kernel_metadata_declares_private_gpu_notebook_and_owner_placeholder(self):
        data = json.loads(METADATA.read_text(encoding="utf-8"))
        self.assertEqual(data["id"], "KAGGLE_OWNER/autopolis-video-company-p3")
        self.assertEqual(data["kernel_type"], "notebook")
        self.assertTrue(data["is_private"])
        self.assertTrue(data["enable_gpu"])
        self.assertTrue(data["enable_internet"])
        self.assertEqual(data["machine_shape"], "NvidiaTeslaT4")
        self.assertEqual(data["code_file"], "autopolis_video_company.ipynb")

    def test_notebook_is_kaggle_native_and_has_single_shot_acceptance_gates(self):
        nb = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
        self.assertEqual(nb["nbformat"], 4)
        for index, cell in enumerate(nb["cells"]):
            if cell["cell_type"] == "code":
                compile("".join(cell["source"]), f"notebook-cell-{index}", "exec")
        code = "\n".join(
            line
            for cell in nb["cells"] if cell["cell_type"] == "code"
            for line in cell["source"]
        )
        self.assertNotIn("google.colab", code)
        self.assertIn("EmptyHunyuanLatentVideo", code)
        self.assertIn("KSampler", code)
        self.assertIn("SaveVideo", code)
        self.assertIn("'format.codec'", code)
        self.assertIn("'/kaggle/temp/ComfyUI'", code)
        self.assertIn("'/kaggle/temp/anime-shot-480p.mp4'", code)
        self.assertIn("(1920,1080)", code)
        self.assertIn("ffprobe", code)
        self.assertIn("receipt.json", code)
        self.assertRegex(code, r"3\.0\s*<=\s*duration\s*<=\s*5\.0")

    def test_workflow_is_manual_or_agent_event_and_validates_before_artifact(self):
        workflow = WORKFLOW.read_text(encoding="utf-8")
        self.assertRegex(workflow, r"workflow_dispatch:")
        self.assertIn("repository_dispatch:", workflow)
        self.assertIn("kaggle-video-run", workflow)
        self.assertIn("KAGGLE_API_TOKEN", workflow)
        self.assertIn("KAGGLE_USERNAME", workflow)
        self.assertIn("KAGGLE_KEY", workflow)
        self.assertNotIn("KAGGLE_USERNAME1", workflow)
        self.assertNotIn("KAGGLE_KEY1", workflow)
        self.assertIn("kaggle==2.2.5", workflow)
        self.assertIn("access_token", workflow)
        self.assertIn('test -n "$KAGGLE_API_TOKEN"', workflow)
        self.assertIn("Missing repository secret KAGGLE_API_TOKEN", workflow)
        self.assertNotIn("python - <<'PY'", workflow)
        self.assertIn("kaggle kernels push", workflow)
        self.assertIn("kaggle kernels status", workflow)
        self.assertIn("kaggle kernels output", workflow)
        self.assertIn("timeout-minutes: 360", workflow)
        self.assertNotIn("--timeout 18000", workflow)
        self.assertIn("seq 1 320", workflow)
        self.assertIn("ffprobe", workflow)
        self.assertIn("actions/upload-artifact@v4", workflow)
        self.assertNotIn("pull_request:", workflow)
        self.assertIn("  push:", workflow)
        self.assertIn("feat/piper-1080p-video-batch-20261205", workflow)
        self.assertIn("[run-kaggle-p3]", workflow)
        self.assertIn("github.event_name == 'push'", workflow)


if __name__ == "__main__":
    unittest.main()
