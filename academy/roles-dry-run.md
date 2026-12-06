# Company role registry — dry-run only

Total proposed roles: 155. No database mutation is performed. The registry script only prints JSON. Publishing company is draft-only. Construction roles require licensed/safety review gates before operational use.

| Company | Proposed roles |
|---|---:|
| Post-Production | 14 |
| Movie | 10 |
| Anime | 9 |
| Cartoon | 8 |
| Video/Ads | 8 |
| Content1 | 8 |
| Content2 | 8 |
| City Operator | 10 |
| Game | 12 |
| Publishing | 8 |
| Vyom Construction | 60 |
| **Total** | **155** |

## Placement gate
Only agents with Academy graduation status `graduated`, passing practical evidence and independent evaluation may be placed in company membership. `enrolled`, `training`, `failed`, or `vision_blocked` agents remain unplaced. Placement is proposed only for **Post-Production** and **Video/Ads** first; all other departments remain dry-run proposals.

## Role detail schema
Every role in `video-company-role-registry.json` includes its tool, required input, expected output, QC acceptance rule and `graduate_only` placement constraint. No hiring, membership insert, DB migration or company mutation is included.
