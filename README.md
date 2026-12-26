# Project Mirror

A small decision-support agent. It answers management questions such as "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?" from the supplied company data, with a reasoned and sourced recommendation. It recommends; a manager decides. It never changes company data.

An orchestrator asks up to six department experts (marketing, sales, operations, product, technology, finance) in parallel. Each expert queries only its own tables. The orchestrator compares their views, names conflicts and unknowns, and writes the answer in Turkish.

## Run it locally

You need [Node.js](https://nodejs.org) 22.19 or newer and pnpm. If `pnpm --version` fails, install it with `npm install --global pnpm`. No Cloudflare account and no API key are needed.

```sh
pnpm install
pnpm start
```

Open http://localhost:5173. The first start creates the local databases from `data/source/`.

### Without an API key

The ready questions work. They show a recorded answer of a real run when there is one. Otherwise:

- The budget question ("%30 artırmalı mıyız?") shows a **rule-based simulation**: the same agents and tools as a live run, with visible steps, evidence, charts, and a recommendation. No AI is used; the steps and rules were written in advance, and every figure is calculated from the data at that moment.
- The other ready questions show a **rule-based report**: a short answer with its reasons and a chart, then the tables and threshold checks. No AI is used here either; the rules were written in advance, a sentence appears only when the data supports it, and every figure is calculated from the data at that moment.

Free questions need a model.

### With an API key

1. Create a key in [Google AI Studio](https://aistudio.google.com/apikey). The free tier is enough.
2. Copy `.dev.vars.example` to `.dev.vars` and write the key after `GEMINI_API_KEY=`. Git ignores this file.
3. Restart `pnpm start`.

A free key allows about 15 calls per minute. A question that involves all six experts makes about 20 calls, so it can take one to two minutes locally.

### Users

The local version needs no access code. Choose a user at the top of the page; the role decides what the agents can reach.

| User | Finance tables | Management meeting notes |
|---|---|---|
| Top management | yes | yes |
| Finance | yes | no |
| Department employee | no | no |

The payroll detail file is not part of this repository.

## Checks

| Command | What it does |
|---|---|
| `pnpm run verify` | Lint, type checks, tests, build |
| `pnpm eval --dry-run` | Runs the agent evaluation cases against a scripted model, without a key |
| `pnpm eval` | Asks the real model and scores tool calls, figures, honesty, and access. Needs the key and uses about 160 calls |

## Where things are

| Folder | Content |
|---|---|
| `src/server/agents/` | Orchestrator, experts, prompts, run limits |
| `src/server/tools/` | `run_query`, `read_document`, `ask_expert`, `show_chart` |
| `src/server/access.ts` | The only place that decides who may reach what |
| `src/server/answer/` | Question flow, ready questions, answers without a model |
| `src/web/` | React screen |
| `data/source/` | The supplied company data |
| `evals/`, `tests/` | Agent evaluations, code tests |

## Deploy to Cloudflare

`pnpm run release` creates the three D1 databases, loads the data, deploys the Worker, and checks the result. It needs `pnpm exec cf auth login` once and, for the first release, a git-ignored `.env.production` file with `GEMINI_API_KEY`, `ACCESS_CODE`, and `SESSION_SECRET`. `pnpm run release --dry-run` only prints the steps.

After that, a push to `main` deploys code changes once the checks pass. This needs the GitHub secret `CLOUDFLARE_API_TOKEN` (role Workers Editor, limited to this Worker) and the variable `CLOUDFLARE_ACCOUNT_ID`.

## Limits

This is a prototype. The model can misread a figure or overstate a cause, so every answer lists the queries and documents behind it. The live demo sits behind an access code and has daily limits on questions and cost. It records questions, answers, and queries for seven days to find errors.
