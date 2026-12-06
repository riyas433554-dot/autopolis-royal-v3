import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "academy" / "company-role-registry-dry-run.py"


def run_plan(*companies):
    command = [sys.executable, str(SCRIPT)]
    for company in companies:
        command.extend(["--company", company])
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=True)
    return json.loads(result.stdout)


def test_full_registry_is_155_roles_and_dry_run_only():
    plan = run_plan()
    assert plan["mode"] == "dry-run"
    assert plan["database_mutation"] is False
    assert plan["role_count"] == 155
    assert len(plan["roles"]) == 155
    assert all(role["placement"] == "graduate_only" for role in plan["roles"])
    assert all(role.get("tool") and role.get("input") and role.get("output") and role.get("qc") for role in plan["roles"])


def test_initial_placement_scope_is_only_postproduction_and_video_ads():
    plan = run_plan("Post-Production", "Video/Ads")
    assert plan["database_mutation"] is False
    assert plan["selected_companies"] == ["Post-Production", "Video/Ads"]
    assert plan["role_count"] == 22
    assert {role["company"] for role in plan["roles"]} == {"Post-Production", "Video/Ads"}
    assert all(role["placement"] == "graduate_only" for role in plan["roles"])


def test_unknown_company_produces_empty_safe_dry_run():
    plan = run_plan("Not a real company")
    assert plan["mode"] == "dry-run"
    assert plan["database_mutation"] is False
    assert plan["role_count"] == 0
    assert plan["roles"] == []
