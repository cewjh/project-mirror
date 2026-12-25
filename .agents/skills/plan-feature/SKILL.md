---
name: plan-feature
description: Use when planning any non-trivial feature, module, or refactor.
---

# Plan a Feature

1. Investigate the target files first. Handle one or two lookups directly; send only broad exploration to a read-only research subagent.
2. Present a short summary plan in chat: diagnosis, options, WHY, scope, and non-goals. The owner decides, so wait for approval.
3. For each proposed part, say what it does, how it works, why it is needed, and give an example from the real data.
4. Write a self-contained plan to `docs/plans/active/<slug>.md` in English with: goal, non-goals, locked decisions, ruled-out options, file scope, contracts, atomic commits with proof commands, pitfalls, and verification checkpoints. Never refer to earlier chat.
5. Execute it with `orchestrate-work`, then move it to `docs/plans/archive/`.
