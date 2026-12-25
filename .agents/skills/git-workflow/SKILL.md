---
name: git-workflow
description: Use when planning commits, creating branches, committing changes, or preparing pull requests.
---

# Git Workflow

1. Commit or push only when the owner asks. Use short-lived branches off `main`; direct commits are fine during the initial setup if the owner agrees.
2. Keep each commit atomic and independently verifiable. Use Conventional Commits in English.
3. Before each commit, review `git status` and `git diff --cached` for secrets, local-only files, and unrelated edits. Run the verify command when it exists.
4. Never pass `--no-verify`.
5. Check off the matching item in the active plan.
