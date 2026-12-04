# Specialist Scorer v2

Fail-closed routing engine for scoring and selecting specialists.

## Files

- `index.js` — scoring engine (Node built-ins only, ES module)
- `test.js` — `node:test` test suite
- `README.md` — this file

## Usage

```js
import { computeScore, selectBestSpecialist } from './index.js';

const specialist = {
  id: 'spec-1',
  available: true,
  managementSubnet: '10.0.0.0/24',
  skills: ['routing', 'bgp'],
  level: 3,
  lastAssignment: '2024-01-01T00:00:00Z',
  successHistory: { total: 10, successes: 8 },
};

const task = {
  requiredSkills: ['routing'],
  managementSubnet: '10.0.0.5',
  complexity: 3,
};

const result = computeScore(specialist, task);
// { specialistId, eligible, score, breakdown, reasons }

const best = selectBestSpecialist([specialist], task);
// returns the scored specialist object or null
```

## Scoring dimensions

| Dimension | Weight | Range | Notes |
|---|---|---|---|
| capability | 0.30 | 0–1 | fraction of required skills possessed |
| availability | 0.25 | 0–1 | 1.0 if available, else 0.0 |
| successHistory | 0.20 | 0–1 | successes / total; 0.5 when no history |
| recency | 0.15 | 0–1 | decays over 30 days since last assignment |
| complexity | 0.10 | 0–1 | 1.0 when level matches task complexity |

Weights can be overridden via `options.weights`.

## Hard safety gates (fail closed)

- `available !== true` → ineligible, score `-Infinity`
- management-subnet mismatch → ineligible, score `-Infinity`
- user gate throws → ineligible (`gate_threw`)
- user gate returns anything other than `true` → ineligible (`gate_rejected`)

## Timestamps

- Invalid / missing timestamps → neutral recency `0.5`
- Future timestamps → treated as `now` (age 0, recency `1.0`)
- `options.now` overrides the reference time (defaults to `Date.now()`)

## Tie-breaking

Deterministic: highest score wins; ties broken by `specialistId` ascending.

## Tests

Run with Node built-ins only:

```bash
node test.js
```

All tests use `node:test` and `node:assert/strict`. No external dependencies.
