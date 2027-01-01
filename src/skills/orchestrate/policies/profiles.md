# Execution Profiles

Profiles shift thresholds and appetite. They never lower correctness or mandatory security requirements, and
never impose a fixed agent cap.

| Aspect | Economy | Balanced (default) | Performance |
|---|---|---|---|
| Mode thresholds (router score) | +2 (prefer A/B) | as written | −2 (escalate sooner) |
| Spawn test | only for isolation, expertise or mandatory independent review | any listed benefit, net-positive | wall-clock gain alone suffices |
| Shared discovery | you, targeted | scout for large repos | scout + parallel area scouts |
| Context packages | minimal refs | standard | standard + pre-extracted snippets to save agent reads |
| Models | downshift routine work to haiku/sonnet | definition defaults | defaults. Inherit for critical path. |
| Independent review | high-risk changes only | high-risk changes (medium: self-review checklist) | medium+ risk |
| Competing investigations | no | when uncertainty is high | when uncertainty is medium+ |
| Verification | focused tests + one final suite | focused + integration suite | same as balanced, run in parallel where resources allow |
| Background agents | rarely | for long tasks | default for independent tasks |

Triggers (natural language, anywhere in the request): economy ← "economy", "minimize tokens", "cheap", "low cost".
performance ← "performance mode", "fast as possible", "prioritize speed", "parallelize aggressively".
"Comprehensive independent audit" raises review depth in any profile. Record the profile in `orch.mjs init --profile`.
