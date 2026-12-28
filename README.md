# Project Mirror

A multi-agent decision-support system for company data. A manager asks a question in plain language; a team of AI agents queries the databases, reads the documents, and answers with a reasoned recommendation and its sources. The system recommends, a person decides, and company data is never changed.

It was built for a case study about a fictional education technology company. All data is synthetic. The screen and the answers are in Turkish.

> **This is the `next` branch: work done after the submission.** The submitted version is the tag [`submission`](https://github.com/cewjh/project-mirror/tree/submission), which is also what `main` and the live demo below run.

- **Live demo:** https://project-mirror.cewjh-i.workers.dev (needs an access code)
- **Case study answers (Turkish):** [delivery/case-study.md](delivery/case-study.md)
- **Architecture and tech stack (Turkish):** [delivery/architecture.md](delivery/architecture.md)
- **Sample output (Turkish):** [delivery/sample-output.md](delivery/sample-output.md)

<img src="delivery/images/live-answer.png" width="480" alt="Live answer to the question whether to raise the marketing budget by 30%: a recommendation, a cash threshold check, and a chart of the contribution after marketing in three cases">

## What you can ask

Any question that the data of the six departments can answer. Some examples:

| Kind | Question |
|---|---|
| Figure | "Kasım'da kaç satış oldu?" (How many sales were there in November?) |
| Cause | "Lead artarken satış neden artmadı?" (Why did sales not rise while leads did?) |
| Capacity | "Satış ekibi Aralık'ta kaç lead'e yetişebilir?" (How many leads can the sales team handle in December?) |
| Forecast | "Aralık sonunda nakit, asgari rezervin altına iner mi?" (Will cash fall below the minimum reserve by the end of December?) |
| Decision | "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?" (Should we raise the marketing budget by 30% in December 2026?) |

These five are ready questions on the screen. Other questions are typed in freely, and follow-up questions work too.

## How it works

```mermaid
flowchart TD
  U[Manager's question] --> O[Orchestrator]
  O -- ask_expert, in parallel --> E[Marketing, sales, operations, product, technology, finance experts]
  E -- run_query --> D[(Company and finance databases)]
  E -- read_document --> F[Department reports]
  O -- read_document --> S[Strategy and meeting notes]
  O -- show_chart --> A[Answer with steps, charts, and evidence]
  O --> A
```

1. The **orchestrator** decides which departments the question concerns and asks their experts in parallel.
2. Each **expert** writes its own SQL against its own tables, corrects a query that fails, and reports facts, interpretation, and gaps separately.
3. The orchestrator compares the views, names conflicts and unknowns, and writes the answer.

| Tool | Used by | What it does |
|---|---|---|
| `ask_expert` | Orchestrator | Gives one department expert a question |
| `run_query` | Experts | Runs one read-only SQL query |
| `read_document` | Orchestrator, some experts | Returns a company document |
| `show_chart` | Orchestrator | Shows a chart, table, or threshold check with the answer |
| `report_hidden_data` | Orchestrator, for a user with limited access | Says below the headline which data the question needed but the user may not see |

What the design ensures:

- **Access is enforced in code, not by prompt.** The role comes from the server. Without finance access there is no finance expert, and the finance database is never queried.
- **Answers can be checked.** The steps appear live, and the queries, results, and documents behind an answer are listed below it.
- **Queries cannot write.** Agent SQL runs only as a sub-query of a single `SELECT`.
- **Old or incomplete data is flagged.** Tool results carry notes about it, for the agents and for the reader.
- **Agents are evaluated.** The evals score tool choice, figures, honesty, and access on 20 cases.

Built with TypeScript, the Vercel AI SDK, Gemini, Hono, React, and Cloudflare Workers with D1. In the live demo the orchestrator runs on Gemini Helium and the experts on Gemini 3.5 Flash-Lite. A local run uses Flash-Lite for all agents, so its answers can be less thorough.

## Run it locally

You need [Node.js](https://nodejs.org) 22.19 or newer and pnpm. If `pnpm --version` fails, install it with `npm install --global pnpm`. No Cloudflare account and no API key are needed.

```sh
pnpm install
pnpm start
```

Open http://localhost:5173. The first start creates the local databases from `data/source/`. After a change to that data or to a schema, delete `.cloudflare/state` and start again.

### Without an API key

The ready questions work, free questions do not. No AI is used: the rules were written in advance, and every figure is calculated from the data at that moment.

- The budget question shows a **rule-based simulation**: a scripted run that calls the same tools under the same access rules, with visible steps, evidence, charts, and a recommendation.
- The other ready questions show a **rule-based report**: a short answer with its reasons, then the tables and threshold checks.

### With an API key

1. Create a key in [Google AI Studio](https://aistudio.google.com/apikey). The free tier is enough.
2. Copy `.dev.vars.example` to `.dev.vars` and write the key after `GEMINI_API_KEY=`. Git ignores this file.
3. Restart `pnpm start`.

A free key allows about 15 calls per minute. A question that involves all six experts makes about 20 calls, so it can take one to two minutes locally.

### Users

The local version needs no access code. Choose a user at the top of the page; the role decides what the agents can reach.

| User | Finance data | Management meeting notes |
|---|---|---|
| Top management | yes | yes |
| Finance | yes | no |
| Department employee | no | no |

The ready question about cash is locked for a department employee. A free question about hidden data gets an explanation instead of a figure. The payroll detail in the original data package is not part of this repository.

## Checks

| Command | What it does |
|---|---|
| `pnpm run verify` | Lint, type checks, tests, build |
| `pnpm run test:e2e` | Tests the whole screen in a browser. Run `pnpm exec playwright install chromium` once before it |
| `pnpm eval` | Asks the real model and scores its answers. Needs the key and uses about 160 calls |
| `pnpm eval --dry-run` | Checks that the evals run, with a scripted model and no key. Its answers are placeholders, so the failed scores it lists are expected |

## Where things are

| Path | Content |
|---|---|
| `src/server/agents/` | Orchestrator, experts, prompts, run limits |
| `src/server/tools/` | The five tools |
| `src/server/access.ts` | The only place that decides who may reach what |
| `src/server/data/` | Query runner, data dictionary, documents, notes about old data |
| `src/server/answer/` | Question flow, ready questions, answers without a model |
| `src/web/` | React screen |
| `data/source/` | The supplied company data |
| `delivery/` | The case study answers, architecture, and sample output, in Turkish |
| `evals/`, `tests/`, `e2e/` | Agent evaluations, code tests, browser tests |

### Using other data

The agent loop and the tools do not depend on this company, but the descriptions of its data do. For another data set, change:

- the files in `data/source/`, the schemas in `migrations/`, and the loader `scripts/build-seed.ts`
- `src/server/access.ts`: departments, tables, documents, and roles
- `src/server/data/`: the data dictionary, documents, and notes
- `src/server/agents/prompts.ts`, `src/server/config.ts`, and `src/web/lib/answer.ts`: what each department covers, the date of the data, and the names on the screen
- `src/server/answer/`: the ready questions and their rule-based answers
- the cases in `evals/` and the tests that check figures

## Deploy to Cloudflare

`pnpm run release` creates the three D1 databases, loads the data, deploys the Worker, and checks the result. It needs `pnpm exec cf auth login` once and, for the first release, a git-ignored `.env.production` file with `GEMINI_API_KEY`, `ACCESS_CODE`, and `SESSION_SECRET`. `pnpm run release --dry-run` only prints the steps.

After that, a push to `main` deploys code changes once the checks pass. This needs the GitHub secret `CLOUDFLARE_API_TOKEN` (role Workers Editor, limited to this Worker) and the variable `CLOUDFLARE_ACCOUNT_ID`. In a copy of this repository, also replace the address (`SITE`) and the database ids (`D1_IDS`) in `.github/workflows/ci.yml` with your own.

### The test site of the `next` branch

`pnpm run release --staging` releases a second Worker, `project-mirror-next`, with its own databases and with the secrets in `.env.staging`. It shares nothing with the live demo. It is meant for a free Gemini key: all agents use Flash-Lite and calls wait for the limit per minute, as in a local run. Without `--staging` the script refuses to run outside `main`.

To see agent traces, turn on agent tracing in the Observability settings of the Cloudflare account. Errors of the live app are grouped on the Issues page of the Worker.

## Limits

This is a prototype. The model can misread a figure or overstate a cause, so check an important answer against the evidence listed below it. The live demo sits behind an access code and has daily limits on questions and cost. It records questions, answers, and queries for seven days to find errors.
