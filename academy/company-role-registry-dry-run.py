#!/usr/bin/env python3
"""Print a proposed company role registry. Never connects to or mutates a database."""
import argparse, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "academy" / "video-company-role-registry.json"

def build_plan(data, companies=None):
    selected = set(companies or [d["company"] for d in data["departments"]])
    rows = [r for r in data["roles"] if r["company"] in selected]
    return {
        "mode": "dry-run",
        "database_mutation": False,
        "placement_policy": data["placement_policy"],
        "selected_companies": sorted(selected),
        "role_count": len(rows),
        "roles": rows,
        "warnings": ["No DB writes or Supabase calls are implemented in this script.",
                     "Apply requires a separately reviewed migration and explicit approval."]
    }

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--company", action="append", help="Company name; repeat to select multiple")
    p.add_argument("--output", help="Optional JSON output path")
    args = p.parse_args()
    data = json.loads(REGISTRY.read_text())
    plan = build_plan(data, args.company)
    rendered = json.dumps(plan, indent=2)
    if args.output:
        Path(args.output).write_text(rendered + "\n")
    print(rendered)

if __name__ == "__main__":
    main()
