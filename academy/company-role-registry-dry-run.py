#!/usr/bin/env python3
"""Print a proposed company role registry. Never connects to or mutates a database."""
import argparse, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "academy" / "video-company-role-registry.json"

GROUPS = {
    "core-three": {
        "Vyom Construction": ["Vyom Construction"],
        "Game": ["Game"],
        "Video": ["Post-Production", "Movie", "Anime", "Cartoon", "Video/Ads", "Content1", "Content2"],
    }
}

def build_plan(data, companies=None, group=None):
    if group:
        if group not in GROUPS:
            raise ValueError(f"unknown company group: {group}")
        grouped = GROUPS[group]
        selected = {company for members in grouped.values() for company in members}
        company_groups = sorted(grouped)
    else:
        selected = set(companies or [d["company"] for d in data["departments"]])
        company_groups = []
    rows = [r for r in data["roles"] if r["company"] in selected]
    return {
        "mode": "dry-run",
        "database_mutation": False,
        "placement_policy": data["placement_policy"],
        "company_groups": company_groups,
        "selected_companies": sorted(selected),
        "role_count": len(rows),
        "roles": rows,
        "warnings": ["No DB writes or Supabase calls are implemented in this script.",
                     "Apply requires a separately reviewed migration and explicit approval."]
    }

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--company", action="append", help="Company name; repeat to select multiple")
    p.add_argument("--group", choices=sorted(GROUPS), help="Named company bundle; does not mutate the database")
    p.add_argument("--output", help="Optional JSON output path")
    args = p.parse_args()
    if args.group and args.company:
        p.error("--group cannot be combined with --company")
    data = json.loads(REGISTRY.read_text())
    plan = build_plan(data, args.company, args.group)
    rendered = json.dumps(plan, indent=2)
    if args.output:
        Path(args.output).write_text(rendered + "\n")
    print(rendered)

if __name__ == "__main__":
    main()
