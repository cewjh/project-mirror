---
name: testing-qa
description: Use when writing tests, running verification gates, checking the source data, or evaluating agent answers.
---

# Testing & QA

Commands are in section 1 of `AGENTS.md`; what each test folder covers is in section 3. Rules:

1. **Data checks:** source files load completely, daily and monthly totals match, and key figures match an independent calculation.
2. **Deterministic tests:** cover calculations, access rules, limits, and answers without a model with a mocked model, without an API key.
3. **AI evals:** run only after the deterministic tests pass. Use Turkish questions and check numbers, sources, tool use, and saying "unknown" when the data has no answer. Test the model that runs in production, not only the cheaper one.
4. **Security cases:** a restricted number must not leak directly, through a derived value, or through the combined answer.
5. **Medium and large changes, before the push:** cover every changed user-facing behavior with an end-to-end test and run the whole end-to-end suite; `verify` does not include it.
6. **Medium and large changes, after the release:** try the main user scenarios end to end on the live test site, with real services instead of mocks. Tell a failure of the change from an outside limit by the logs, clean up the test data, and report what was not tried.
7. Turn every escaped bug into a permanent test. Never lower a threshold to get a pass.
