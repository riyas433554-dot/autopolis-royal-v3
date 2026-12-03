# Provider routing (draft)

This branch isolates task-aware model selection from the older studio branch.

## Configuration
- `NVIDIA_API_KEY` enables the NVIDIA provider.
- `AUTOPOLIS_NVIDIA_MODEL` optionally selects its model (default: `nvidia/nemotron-3.5-super-vl-120b-a12b`).
- `AUTOPOLIS_NVIDIA_BASE_URL` optionally overrides only the NVIDIA endpoint.
- `AUTOPOLIS_LLM_API_KEY`, `AUTOPOLIS_LLM_MODEL`, and `AUTOPOLIS_LLM_BASE_URL` configure the custom OpenAI-compatible provider.
- `AUTOPOLIS_OPENAI_COMPAT_API_KEY`, `AUTOPOLIS_OPENAI_COMPAT_BASE_URL`, and `AUTOPOLIS_OPENAI_COMPAT_MODELS` configure additional compatible providers.
- Per-provider credentials/endpoints can use `AUTOPOLIS_PROVIDER_<PROVIDER>_API_KEY` and `AUTOPOLIS_PROVIDER_<PROVIDER>_BASE_URL`.
- `AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS` is a JSON object mapping agent IDs, `role:<role>`, or task types to a configured model/provider:model.

## Selection
Task type is inferred from explicit task type, deliverable type, title, description, or role. An agent-specific assignment overrides role assignment, which overrides task-type routing. Only configured open-weight models enter the compatible registry. Entries marked free-tier, quota-limited, or otherwise limited are excluded. Unknown categories fall back to the configured default/first usable model.

## Safety and limits
- This selects one provider/model before execution; it does **not** implement runtime 429/5xx failover, cooldowns, health scoring, or provider circuit breakers.
- No free-tier provider is automatically enrolled.
- A model assignment that names an unconfigured model fails closed.
- Custom endpoint settings cannot silently redirect NVIDIA traffic; use the NVIDIA-specific endpoint variable.
- This is a draft branch only. No production environment variables, secrets, database, deployments, or publishing settings were changed.
