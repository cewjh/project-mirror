# Repository Guidelines for AI Agents

> Read `docs/NOW.md` before non-trivial work. `docs/` is git-ignored: it exists only on the owner's machine, so a fresh clone does not have it.

Project Mirror is a multi-agent decision-support system for company data, built for a case study. An orchestrator and six department experts use tools to answer management questions from the supplied data with a reasoned, sourced recommendation. It never takes the decision or changes company data.

## 1. Commands (Source of Truth)
- **Activate hooks (once per clone):** `git config core.hooksPath .githooks`
- **Install:** `pnpm install` (Node 22.19 or newer)
- **Dev:** `pnpm start`, then open `http://localhost:5173`. No Cloudflare login needed. It loads the local databases first (`pnpm run setup:local`); after a change in `data/source/` or a schema, delete `.cloudflare/state` so the new data loads.
- **Test:** `pnpm test`, one file: `pnpm test <path>`; whole screen in a browser: `pnpm run test:e2e` (own server without a key, port 5273)
- **Agent evals (real model, needs `GEMINI_API_KEY`):** `pnpm eval`, options `--ids a,b`, `--critical`, `--repeats 5`, `--thinking low`, `--label x`, `--dry-run`. Run after a change to a model, prompt, tool, or the dictionary. Never part of `verify` or CI; a full pass uses about 160 calls of a free key's daily limit.
- **Build:** `pnpm run build`; **format:** `pnpm run format`
- **Full verify (required before commit/PR):** `pnpm run verify` runs lint, type checks, and tests at the same time, then the build. The pre-commit hook and CI call it.
- **Release (owner's computer, only when the owner asks):** `pnpm run release` creates the databases, applies remote migrations, deploys, and runs a smoke test; `--dry-run` only prints the steps. Secrets come from the git-ignored `.env.production` on the first release. Code-only changes: a push to `main` or `next` deploys its own site after the checks pass (`ci.yml`). Database and secret changes still need a release.
- **Two sites:** `main` (locked on GitHub, tag `submission`) is what the company evaluates; its Worker is `project-mirror`. Work happens on `next`, whose Worker is `project-mirror-next`: release it with `pnpm run release --staging`, secrets in `.env.staging`, free Gemini key. Never run `cf deploy` without `--mode staging` from `next`: it would overwrite the submitted demo.
- **Cloudflare:** `cf d1` commands change the remote database unless `--local` is given. The project uses the `cf` CLI and `cloudflare.config.ts`. Do not add Wrangler.

## 2. Language
- **Everything in the repository is written in English:** code, identifiers, parameters, file and folder names, comments, tests, configuration, agent prompts, commit messages, and documentation.
- **Exceptions:** text shown to end users (Turkish UI and answers), Turkish test questions, the supplied source data (never renamed or translated), the delivery documents in `delivery/`, and the owner's working documents under `docs/`.
- Talk to the owner in plain Turkish and explain a technical term when it first appears.

## 3. Hard Boundaries
- **Source data is read-only.** The supplied case package is the only source of business facts.
- **Never feed `docs/case-study-cevaplari.md`, `docs/calisma-notlari.md`, or anything in `delivery/` to the application or its evals.** They contain the expected answers and restricted information. One exception, approved by the owner: their reasoning may be written as rules in `src/server/answer/budget-simulation.ts` (the budget question) and `src/server/answer/rule-answers.ts` (the question why sales did not rise), the answers without a model, and in what the two share in `rule-format.ts`. The files are never read or copied, and no prompt, eval, or model ever sees those modules or their answers.
- **Enforce access in code, never by prompt.** The user's role comes from the server, and restricted data must not reach the model or a derived number. `src/server/access.ts` is the only place that decides who may reach what, and `src/server/chats.ts` the only one that reads or writes saved chats.
- **The model decides what to calculate; SQL does the heavy arithmetic.** The orchestrator may do simple cross-department math and must show the operation. Every number in an answer traces back to a query result or a shown operation.
- **Logs hold names, counts, and times only:** never a question, an answer, SQL, or data. This includes `console.error` lines, which Workers Issues collects. **Agent traces (production) also hold the content:** question, answer, SQL, and tool results, so that a wrong answer can be explained. Only members of the Cloudflare account can read them; never copy their content into the repository.
- **The application must also run locally without an API key.**
- **Generated, never edited:** `migrations/*/0002_seed.sql` (by `scripts/build-seed.ts`) and `.cloudflare/`. `payroll_detail` is left out of `data/source/` on purpose: never add it.

## 4. Two-Stage Planning
- **Tiny fixes (1–2 files, clear scope):** implement directly and verify.
- **Non-trivial tasks:**
  1. Investigate first; never guess paths, schemas, or tooling.
  2. Present a concise summary plan with WHY in chat, with a **Decision Brief** for each open decision, then wait for the owner's approval.
  3. Write a zero-history plan to `docs/plans/active/<slug>.md` (`plan-feature`).
  4. Execute it with isolated subagents and a read-only blind reviewer (`orchestrate-work`), within the plan's file scope.
  5. Archive the plan and update `docs/NOW.md`.
- The owner makes product and architecture decisions. Record an idea as a decision only after approval.
- **Design & Research Discipline:**
  - **Smallest Complete Design:** Default to one unified mechanism that satisfies the request and all hard invariants; add extra modes, engines, phases, or abstractions only when a concrete bottleneck, platform limit, or isolation requirement justifies the permanent maintenance and UX cost. Small never means exposed: cover each known real risk with the smallest safeguard in the design itself; never defer it to **Ruled Out**. This guides which option you recommend; it is never a reason to hide the others.
  - **Lane Boundary:** Simplicity and conciseness apply strictly to architecture, code scope, and prose, never to reading specs/invariants, running verification tools, or reporting caveats.
  - **Decision Brief (the owner decides):** Bring the owner every architecture and technology decision: language, framework, database, AI model, hosting, external services, and how the parts of the system work together. Also bring any other decision that costs money, is hard to reverse, or affects data, security, or visible behavior. For each, give: what it is (explain an unfamiliar product in one sentence), 2–4 realistic options with their main benefit and cost, and your recommendation with its reason. Use one short block per decision, not a wide table. List small choices in one line. In chat, include only the limits and risks that affect the choice; put the full list in the plan file. **Ruled Out** holds only options the owner rejected or deferred, or that break a hard constraint.
  - **Scoped Guardrails & Effort Scaling:** Enforce true invariants under the hood at system/trust boundaries without adding defensive friction that defeats the feature's core value; handle localized tasks in one pass and spawn subagents when independent parallel research, heavy context isolation, or an independent review gate pays for the overhead.

## 5. Git, Testing & Guardrails
- Use Conventional Commits with one logical change per commit. Never pass `--no-verify`. No AI attribution or co-author lines in commits or pull requests; merge with fast-forward only.
- Commit, push, create a remote, or deploy only when the owner asks. The GitHub repository is public, so everything pushed can be read by anyone.
- Never claim that a check passes without its output after the final edit, and never relax a test or eval threshold to get a pass.
- Keep secrets in git-ignored `.env*` / `.dev.vars*` files or the platform's secret store. The owner enters the values.

## 6. On-Demand Documentation & Skills
- Local drafts: `docs/ARCHITECTURE.md`, `docs/INVARIANTS.md`.
- Open the matching skill in `.agents/skills/` before you start: planning → `plan-feature`; running a plan, reviews, subagents → `orchestrate-work`; tests, evals, checking a release → `testing-qa`; commit, push, pull request → `git-workflow`; milestone, long session, or blocker → `handoff`.
- When a change makes a line in this file wrong or fills a TBD, update that line in the same change.
