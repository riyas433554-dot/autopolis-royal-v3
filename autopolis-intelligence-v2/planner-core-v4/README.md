# Planner Core v4

A deterministic, bounded text-plan decomposer using only Node.js built-ins.

## API

\`decompose(input, options)\` returns:

- \`steps\`: ordered nodes with \`id\`, \`description\`, \`depth\`, and \`parentId\`
- \`depth\`: maximum depth actually emitted
- \`maxDepth\`, \`maxSteps\`, \`recursive\`: normalized options
- \`truncated\`: true when depth or step bounds omit requested nodes

## Input rules

- \`input\` must be a string; null, undefined, numbers, arrays and objects throw \`TypeError\`.
- Blank lines are ignored.
- Non-recursive mode treats each nonblank line as one top-level step.
- Recursive mode uses \`>\` to express an explicit hierarchy. Example: \`Build > API > Auth\`.
- Repeated paths are deduplicated. IDs are SHA-256 hashes of a canonical JSON tuple \`[parentId, description, depth]\`.

## Options

| Option | Default | Bounds |
|---|---:|---|
| \`maxDepth\` | 0 | Integer 0–16 |
| \`maxSteps\` | 64 | Integer 1–1024 |
| \`recursive\` | \`maxDepth > 0\` | Boolean |

Null or omitted options produce all defaults. Invalid option types and fractional/out-of-range bounds throw \`TypeError\`.

## Run tests

\`\`\`bash
node --test index.test.js
\`\`\`
