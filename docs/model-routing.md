# Autopolis open-weight model routing

Agent identities and roles are independent from model weights. Many agents can share the same open-weight model, while task routing and explicit agent/role assignments select the best configured model.

## Core model pool

The active compatible-provider registry accepts only entries marked `modelType: "open-weight"`. Hosted free-tier, trial, rate-limited, or quota-limited entries are excluded from the active registry. Do not add them as permanent fleet models.

NVIDIA's configured Nemotron default remains supported. Set `AUTOPOLIS_NVIDIA_ACCESS` to the actual service tier; if it is a free/quota-limited tier, the NVIDIA endpoint is filtered out of the active pool. Use a dedicated or self-hosted inference endpoint for non-free-quota operation. Other open-weight model families can be configured through OpenAI-compatible inference endpoints, including:

- Qwen (Alibaba)
- Gemma (Google)
- GLM / ChatGLM (Zhipu)
- InternLM (Shanghai AI Laboratory)
- Yi (01.AI)

These are model families, not a guarantee that every checkpoint or hosted endpoint is currently available. Do not add DeepSeek to this project’s routing pool unless the user explicitly changes that restriction.

## Compatible providers

Use a shared endpoint/key:

- `AUTOPOLIS_OPENAI_COMPAT_API_KEY`
- `AUTOPOLIS_OPENAI_COMPAT_BASE_URL` — full chat-completions endpoint
- `AUTOPOLIS_OPENAI_COMPAT_MODELS` — JSON array

Or configure provider-specific credentials:

- `AUTOPOLIS_PROVIDER_<PROVIDER>_API_KEY`
- `AUTOPOLIS_PROVIDER_<PROVIDER>_BASE_URL`

Example:

```json
[
  { "provider": "qwen", "model": "Qwen/Qwen3-Coder", "tasks": ["coding"], "modelType": "open-weight", "access": "configured" },
  { "provider": "gemma", "model": "google/gemma-3-27b-it", "tasks": ["planning"], "modelType": "open-weight", "access": "configured" },
  { "provider": "glm", "model": "GLM-Open-Checkpoint", "tasks": ["general"], "modelType": "open-weight", "access": "configured" },
  { "provider": "internlm", "model": "InternLM-Open-Checkpoint", "tasks": ["visual"], "modelType": "open-weight", "access": "configured" }
]
```

Replace example model identifiers with the exact checkpoint names supported by the configured inference endpoint. The service must actually serve the model; listing a model does not download or host its weights.

`modelType` must be `open-weight` for compatible models to enter the active registry. `access` describes the inference service, not the model license. Avoid access values such as `free`, `free-tier`, `free-quota`, `trial`, `limited`, `rate-limited`, or `quota-limited`; these are filtered out. Open weights still require compute and may require a paid dedicated endpoint or self-hosted GPU.

## Routing and assignments

Task-specialized entries are preferred over wildcard/default models. An agent ID has highest assignment priority, then normalized role, then task category. Use `provider:model` to disambiguate identical model names. An assignment to a model that is not configured fails closed.

## Leaderboard

Operations → Model Leaderboard groups actual `agent_runs` by agent, provider, and model. It shows observed attempts, completed outcomes, completed-run success rate, and average recorded duration. It is not a controlled benchmark; independent verifier pass rate is not yet stored.
