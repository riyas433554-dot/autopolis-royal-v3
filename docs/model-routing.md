# Autopolis model routing

The agent runner selects a model for each task. Agent identity and role remain separate from the model; many agents can share a model, while task-specialized models can be configured.

## Providers

Existing NVIDIA configuration remains supported:

- `NVIDIA_API_KEY`
- Optional `AUTOPOLIS_LLM_MODEL` (otherwise the NVIDIA Nemotron default is used)

OpenAI-compatible providers can add Gemma, Qwen, or other models. Use a shared endpoint/key:

- `AUTOPOLIS_OPENAI_COMPAT_API_KEY`
- `AUTOPOLIS_OPENAI_COMPAT_BASE_URL` — full chat-completions endpoint
- `AUTOPOLIS_OPENAI_COMPAT_MODELS` — JSON array

Or give each provider its own secrets with `AUTOPOLIS_PROVIDER_<PROVIDER>_API_KEY` and `AUTOPOLIS_PROVIDER_<PROVIDER>_BASE_URL` (for example, `AUTOPOLIS_PROVIDER_QWEN_API_KEY`). Provider-specific settings take priority over the shared compatible endpoint/key.

Example value for `AUTOPOLIS_OPENAI_COMPAT_MODELS`:

```json
[
  { "provider": "qwen", "model": "Qwen/Qwen3-Coder", "tasks": ["coding"], "access": "free-tier" },
  { "provider": "gemma", "model": "google/gemma-3-27b-it", "tasks": ["planning"], "access": "free-tier" },
  { "provider": "qwen", "model": "Qwen/Qwen3-VL", "tasks": ["visual"], "access": "unknown" }
]
```

`tasks` accepts `coding`, `planning`, `video`, `visual`, `general`, or another task category inferred by the router. Exact task matches take priority over wildcard/default models. Models without an exact task match use a configured default/wildcard; if no wildcard is present, the first valid configured model is used for bootstrap/general fallback.

The `access` field is a configuration label, not proof of free usage. Provider quotas, account limits, licenses, and current model availability must be verified separately.

## Agent model assignments

Set `AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS` to a JSON object. An agent ID has highest priority, then a normalized role key, then task category:

```json
{
  "43": "qwen:Qwen/Qwen3-Coder",
  "role:planner": "gemma:google/gemma-3-27b-it",
  "video": "nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b"
}
```

Use `provider:model` to disambiguate models with identical names from different providers. An assignment to an unconfigured model fails closed instead of silently changing models.

## Leaderboard semantics

Operations → Model Leaderboard groups real `agent_runs` by agent, provider, and model. It displays attempts, completed runs, successful/failed outcomes, completed-run success rate, and mean recorded duration. This is observed workload, not a controlled benchmark. Provider/model values come from the inference run record, not the configured preference.

Independent verifier pass rate is intentionally shown as not tracked: the current run ledger does not store a separate verifier result. Do not interpret success rate as a verifier score.
