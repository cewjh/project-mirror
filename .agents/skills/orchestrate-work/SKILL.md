---
name: orchestrate-work
description: Use when routing or running a planned task from docs/plans/active, a multi-stage workflow, or an engineering audit.
---

# Orchestrate Work

## Principles
1. **Isolate noise:** give broad scanning, large implementations, and long logs to subagents. Do tiny 1–2 file fixes directly.
2. **Producer is not reviewer:** an independent blind reviewer without file-editing tools (in Claude Code, an agent type without `Edit`/`Write`) audits every non-trivial implementation and every fix to a finding.
3. **Control cost:** use at most 3–4 subagents, prefer a mid-tier model, cap reading and searching, and tell the owner the expected cost before large work.

## Flow
1. Split the plan into work packages. Run packages in parallel only when their files do not overlap.
2. Give each subagent the exact paths, contracts, file ownership, proof commands, and return format. It has no chat history. If an approved decision cannot be carried out or a new one comes up, it stops that part and reports it; bring it to the owner as a **Decision Brief** (`AGENTS.md`, section 4).
3. Review each package: `VERDICT: PASS` or `VERDICT: BLOCKED` with findings. Loop fix and re-review until `PASS`.
4. Run the full verify command and a final audit. Push or deploy only when the owner has asked for it, then test the live result.
