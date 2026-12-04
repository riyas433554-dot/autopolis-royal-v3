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
- Input is normalized to Unicode NFC and capped at 100,000 UTF-16 code units before parsing.
- Blank lines are ignored.
- Non-recursive mode treats each nonblank line as one top-level step; \`>\` remains literal text in this mode.
- Recursive mode uses \`>\` to express an explicit hierarchy. Escape a literal \`>\` as \`\\>\` and a literal backslash as \`\\\\\`. Example: \`Build > API > Auth\`.
- Empty hierarchy segments (for example \`A >> B\`, \`> A\`, or \`A >\`) throw \`TypeError\`.
- Repeated full paths are deduplicated. IDs are SHA-256 hashes of a canonical JSON tuple \`[parentId, description, depth]\`.
- Nodes are emitted depth-first in input-line order. The \`truncated\` flag is true when either the depth or step limit omits nodes.
- With \`recursive: true\` and \`maxDepth: 0\`, only the root segment is emitted and \`truncated\` is true if child segments were present.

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
