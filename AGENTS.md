# Repository Guidelines for AI Agents

> Read `docs/NOW.md` before non-trivial work. `docs/` is git-ignored: it exists only on the owner's machine, so a fresh clone does not have it.

Project Mirror is a small decision-support agent for a case study. It answers management questions from the supplied company data with a reasoned, sourced recommendation. It never takes the decision or changes company data.

## 1. Commands (Source of Truth)
- **Activate hooks (once per clone):** `git config core.hooksPath .githooks`
- **Install:** `pnpm install` (Node 22.19 or newer)
- **Dev:** `pnpm start`, then open `http://localhost:5173`. No Cloudflare login needed.
- **Test:** `pnpm test`, one file: `pnpm test <path>`
- **Build:** `pnpm run build`; **format:** `pnpm run format`
- **Full verify (required before commit/PR):** `pnpm run verify` runs lint, type checks, and tests at the same time, then the build. The pre-commit hook and CI call it.
- **Cloudflare:** the project uses the `cf` CLI and `cloudflare.config.ts`. Do not add Wrangler.

## 2. Language
- **Everything in the repository is written in English:** code, identifiers, parameters, file and folder names, comments, tests, configuration, agent prompts, commit messages, and documentation.
- **Exceptions:** text shown to end users (Turkish UI and answers), Turkish test questions, the supplied source data (never renamed or translated), and the owner's working documents under `docs/`.
- Talk to the owner in plain Turkish and explain a technical term when it first appears.

## 3. Repository Map & Hard Boundaries
- `docs/`: local-only research, plans, and delivery documents.
- `src/server/`: Hono API on Cloudflare Workers. `src/web/`: React screen. `src/shared/`: types used by both.
- `tests/`: Vitest tests. `.cloudflare/`: generated types and build output, never edited or committed.
- **Source data is read-only.** The supplied case package is the only source of business facts.
- **Never feed `docs/case-study-cevaplari.md` or `docs/calisma-notlari.md` to the application or its evals.** They contain the expected answers and restricted information.
- **Enforce access in code, never by prompt.** The user's role comes from the server, and restricted data must not reach the model or a derived number.
- **The model decides what to calculate; SQL does the heavy arithmetic.** The orchestrator may do simple cross-department math and must show the operation. Every number in an answer traces back to a query result or a shown operation.
- **The application must also run locally without an API key.**

## 4. Two-Stage Planning
- **Tiny fixes (1–2 files, clear scope):** implement directly and verify.
- **Non-trivial tasks:**
  1. Investigate first; never guess paths, schemas, or tooling.
  2. Present a concise summary plan with options and WHY in chat, then wait for the owner's approval.
  3. Write a zero-history plan to `docs/plans/active/<slug>.md` (`plan-feature`).
  4. Execute it with isolated subagents and a read-only blind reviewer (`orchestrate-work`), within the plan's file scope.
  5. Archive the plan and update `docs/NOW.md`.
- The owner makes product and architecture decisions. Record an idea as a decision only after approval.
- Prefer the smallest design that meets the need.

## 5. Git, Testing & Guardrails
- Use Conventional Commits with one logical change per commit. Never pass `--no-verify`.
- Commit, push, create a remote, or deploy only when the owner asks. The GitHub repository starts private.
- Never claim that a check passes without its output after the final edit, and never relax a test or eval threshold to get a pass.
- Keep secrets in git-ignored `.env*` / `.dev.vars*` files or the platform's secret store. The owner enters the values.

## 6. On-Demand Documentation & Skills
- Local drafts: `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`.
- Skills under `.agents/skills/`: `plan-feature`, `orchestrate-work`, `git-workflow`, `handoff`, `testing-qa`.
- When a change makes a line in this file wrong or fills a TBD, update that line in the same change.
