---
name: pt-github-pr
description: >
  Use when the user asks to create a pull request, update a PR, merge a PR, or
  manage PRs for Peers-Touch. Covers the GitHub/gh channel and the self-hosted
  Gitea channel (central remote at 10.37.246.80, often without an API token)
  including the authenticated-browser create-and-merge path. Standardized
  titles, bodies, labels, issue linking, and parallel-agent sync.
stage: "DELIVER"
requires: ["commits pushed to feature branch"]
produces: ["open or merged PR with evidence recorded"]
next: "pt-github-review"
---

# PR Management — GitHub & Self-hosted Gitea

Create and manage Pull Requests with standardized descriptions and evidence.
The canonical remote is self-hosted Gitea for the Peers-Touch integration
(`central`); the `gh`/GitHub path applies when the remote is `peers-labs`/
GitHub and `gh` is authenticated.

## Channel selection

Resolve the platform from the actual remote; do not assume GitHub:

```bash
git remote -v
```

| Remote / host | Channel |
|---------------|---------|
| `github.com/peers-labs/peers-touch` + authenticated `gh` | `gh` CLI sections below |
| `central` → `ssh://git@10.37.246.80:2222/shuxian/peers-touch.git`, web `http://10.37.246.80:3000` | [Self-hosted Gitea channel](#self-hosted-gitea-channel-no-api-token) (SSH push + authenticated browser) |

In linked worktrees the shared integration remote is commonly named `central`,
not `origin`. Push with `git push -u central <branch>`.

## Prerequisites

- `gh` CLI installed and authenticated (`gh auth status`)
- Current branch pushed to remote (`git push -u origin <branch>`)

## PR Modes

- **Explicit Plan PR**: the caller supplies the exact frozen Plan Version.
  Validate it directly and include its completion obligations and evidence.
- **Standalone PR**: no Plan is supplied. Derive scope from the Git range and
  record absent formal Acceptance as `NOT RUN/UNPROVEN`.

Plan absence never forces a draft PR and never creates placeholder workflow
state. Push and PR creation remain separately authorized operations.

## PR Creation Workflow

### 1. Pre-flight Checks

Classify the current worktree without requiring a Plan:

```bash
python3 tooling/scripts/execution-plan.py \
  --allow-untracked
```

When a Plan is supplied, validate that explicit path separately. Otherwise
continue from the current Git range without creating workflow state.

```bash
# Verify gh auth
gh auth status

# Ensure branch is pushed
git push -u origin "$(git branch --show-current)"

# Check for existing PR on this branch
gh pr list --head "$(git branch --show-current)" --state open
```

### 2. Run Submit-Time Review Pipeline

When the user asks to submit an MR/PR, run the quality lifecycle before creating
or updating the PR. Default to `origin/master` unless the user specifies another
base branch.

```bash
git fetch origin

make review-submit REVIEW_BASE=origin/master \
  INTEGRATION_PLAN=<external-plan> INTEGRATION_RESULTS=<external-results> \
  INTEGRATION_REVIEW=<external-independent-review>
```

If the selected completion scope includes non-CI Gates, pass
`ACCEPTANCE_RUN=<original-complete-run.json>` from the existing Runner. The
Gap Detector checks that original current-source proof after CI execution;
the CI aggregate alone cannot prove Gates it did not run.

This pipeline generates quality evidence, runs strict review framework checks,
validates acceptance structure, plans acceptance gates, runs selected `ci-*`
acceptance gates for the selected range or explicit Plan, invokes
`pt-acceptance-gap-detector`, and renders the available evidence. It does not
require a Development Session or create workflow state.

If the pipeline fails:

- do not open a normal ready-for-review PR;
- fix the failure when it is actionable;
- or ask the user whether to open a draft PR that explicitly lists evidence gaps;
- or record an owner-approved waiver in the PR body.

The generated evidence artifacts are immutable external Evidence Store roles:

- `quality-evidence` / `quality-markdown`
- `quality-evidence` / `quality-json`
- `acceptance-report` / `report`

Inspect them with:

```bash
python3 tooling/scripts/acceptance-artifact.py cat \
  --gate <gate-id> --role <role>
```

### 3. Analyze Changes

```bash
# Get the diff against the target branch (usually main)
git log --oneline origin/master..HEAD
git diff --stat origin/master..HEAD
```

### 4. Determine PR Metadata

#### Title

Use the same Conventional Commits format as commit messages:

```
<type>(<scope>): <concise description>
```

If the PR contains a single commit, reuse its message as the title.
If multiple commits, summarize the overall change.

#### Labels

Map from commit types and changed file paths:

| Commit type | Label |
|-------------|-------|
| `feat` | `enhancement` |
| `fix` | `bug` |
| `docs` | `docs` |
| `refactor` | `refactor` |
| `test` | `test` |
| `ci` | `ci` |
| `perf` | `performance` |

Platform labels are auto-assigned by the labeler workflow based on file paths.

#### Reviewers

If the user specifies reviewers, include them. Otherwise, omit (rely on CODEOWNERS or manual assignment).

### 5. Generate PR Body

Use the project PR template structure. Fill in each section based on actual changes:

```markdown
## Summary / 概述

<EN: Brief description of what this PR does and why>
<CN: 简要描述本 PR 做了什么、为什么做>

## Execution Plans / 执行计划

<Tracked: - `docs/architecture/<taxonomy>/<domain>/execution-plans/<plan>/plan.md`>
<Standalone: - None>

## Changes / 变更内容

- <EN: change 1 / CN: 变更 1>
- <EN: change 2 / CN: 变更 2>

## Motivation / 动机

<EN: Why is this change needed?>
<CN: 为什么需要这个变更？>

## Type / 变更类型

- [x] `<type>` — <EN description> / <CN 描述>

## Scope / 影响范围

- [x] <affected platform/module>

## Test Plan / 测试计划

- [x] <EN: how it was tested / CN: 如何测试的>

## Quality Evidence / 质量证据

- Execution plan:
- Range:
- Review profiles:
- Matched knowledge:
- Acceptance impacted features:
- Evidence gaps:
- Unproven scope:

## Framework Growth Opportunities / 框架成长机会

- knowledge:
- acceptance:
- hard rules / fixtures:
- skill:
- CI / tooling:
- no-growth justification:

## Related Issues / 关联 Issue

Closes #<issue number>

## AI Traceability / AI 溯源

- Tool / 工具: <tool name>
- Model / 模型: <model name>
```

**Important**: PR title uses English only (Conventional Commits format).
PR body uses bilingual (EN + CN) for all descriptive sections.
Each section header is bilingual. Content within each section should
provide both English and Chinese descriptions.

### 6. Create PR

```bash
gh pr create \
  --title "<type>(<scope>): <description>" \
  --body "$(cat <<'EOF'
<generated PR body>
EOF
)" \
  --label "<label1>,<label2>" \
  --base main
```

For draft PRs (work in progress):

```bash
gh pr create --draft \
  --title "<type>(<scope>): <description>" \
  --body "<body>"
```

## PR Update Operations

### Update title or body

```bash
gh pr edit <pr-number> --title "<new title>"
gh pr edit <pr-number> --body "<new body>"
```

### Add labels

```bash
gh pr edit <pr-number> --add-label "<label1>,<label2>"
```

### Add reviewers

```bash
gh pr edit <pr-number> --add-reviewer "<user1>,<user2>"
```

### Mark ready for review

```bash
gh pr ready <pr-number>
```

### View PR status

```bash
gh pr view <pr-number>
gh pr checks <pr-number>
gh pr diff <pr-number>
```

### Merge PR

```bash
# Verify final source and live server policy; execute only with merge authorization.
python3 tooling/scripts/review/integration_gate.py github-merge \
  --repository peers-labs/peers-touch --pr <pr-number> \
  --ours <current-pr-head> --theirs <current-base-head> --candidate auto \
  --plan <external-plan> --results <external-results> \
  --review <external-independent-review> --execute
```

Use a clean materialized candidate and the accepted target branch's verifier.
The wrapper requires current PR approval, the shared source-bound evidence
and active GitHub strict required-check policy. Do not use raw `gh pr merge`,
`--admin`, stale checks, or `--skip-ci-gates` as an alternate release path.
For external evidence publication and check reruns, follow
`docs/architecture/engineering/quality/integration-review.md`.

### List PRs

```bash
# Open PRs
gh pr list

# PRs by author
gh pr list --author "@me"

# PRs with specific label
gh pr list --label "station"
```

## Self-hosted Gitea channel (no API token)

Use this when `git remote -v` shows `central` on `10.37.246.80` and there is no
usable Gitea API credential. This is the verified fast loop for parallel-agent
integration (PRs #66–#73).

### Auth reality (verified)

- SSH push works with the existing key on port `2222`; `git push -u central <branch>`
  succeeds and prints the web compare/new-PR URL.
- There is no Gitea token in the environment, `~/.netrc`, macOS Keychain, or git
  credential helper. Unauthenticated REST returns `403 Only signed in user is
  allowed`. `git credential fill` can hang on the interactive askpass — do not
  probe it with a long timeout in an automation loop.
- The operator's Chrome has a live Gitea session. The reliable create/merge path
  is the authenticated browser (`browser_use` subagent or the TRAE Chrome
  automation), not the API.
- SSH push options `-o pull_request.create` do **not** create a PR when the push
  is `Everything up-to-date` (no ref update); do not rely on them for an
  already-pushed branch.

### REST API alternative (HTTP Basic, verified PR #94)

When browser automation is unavailable (subagent viewport unavailable, no live
Chrome session), the REST API works with the `shuxian` account credentials
documented by the separate `local-gitea` skill. Never hardcode the password in
the repo, PR body, or shell history. Use a temporary netrc and delete it in the
same command chain:

```bash
umask 077
printf 'machine 10.37.246.80\nlogin shuxian\npassword <from-local-gitea-skill>\n' \
  > /tmp/.gitea-netrc.$$ && chmod 600 /tmp/.gitea-netrc.$$
# List existing PRs for the head branch before creating (state=all).
curl -s --netrc-file /tmp/.gitea-netrc.$$ \
  "http://10.37.246.80:3000/api/v1/repos/shuxian/peers-touch/pulls?state=all&head=shuxian:<branch>"
# Create / update: POST or PATCH /api/v1/repos/shuxian/peers-touch/pulls[/<n>]
curl -s --netrc-file /tmp/.gitea-netrc.$$ -X POST \
  "http://10.37.246.80:3000/api/v1/repos/shuxian/peers-touch/pulls" \
  -H "Content-Type: application/json" --data @/tmp/pr.json
rm -f /tmp/.gitea-netrc.$$ /tmp/pr.json
```

A push to the same head branch updates the open PR automatically; PATCH the body
when verification scope changes. Merging still follows the guarded merge rules
(no force/admin bypass) and should prefer the authenticated browser when a
merge decision needs checks/approvals.

### Workflow

1. **Sync and branch from current master** (parallel agents merge frequently):

   ```bash
   git fetch central
   git checkout -b <type>/<scope>-<short> central/master
   # ...minimal, focused change + focused verification...
   git push -u central "$(git branch --show-current)"
   ```

2. **Create + merge via the authenticated browser.** Delegate to a `browser_use`
   subagent and give it the exact compare URL, English Conventional-Commit title,
   and a body containing Root cause / Changes / Verification / evidence gaps.
   Use the compare URL form:

   ```text
   http://10.37.246.80:3000/shuxian/peers-touch/compare/master...<branch>
   ```

   Instruct the browser agent to:

   - Stop and report `LOGIN_REQUIRED` if the compare page redirects to login with
     no session; never type credentials.
   - Create the PR.
   - If it is mergeable with no blocking checks/approvals, merge with the
     repository default. This Gitea is `autodetect manual`: some PRs offer Squash
     (prefer it when available), others only a default merge commit.
   - If master moved, accept an offered **Update branch** only when the merge is
     clean; never force-push, bypass protection, or admin-merge.
   - Report PR number, URL, merged yes/no, and the merge commit.

3. **Re-sync the integration branch after merge:**

   ```bash
   git fetch central
   git checkout deploy/chat-native-master   # or the selected integration branch
   git merge --ff-only central/master
   ```

   Do not recreate a branch that other agents are using.

### PR body for the fast integration loop

The bilingual template above is required for formal/standalone PRs. For small
integration fixes under active parallel development, a concise English body is
accepted if it still states: root cause with run/commit evidence, exact files,
verification commands/results, and any `UNPROVEN` scope. Never claim a Gate is
Proven without a current-source canonical EvidenceStore seal.

### Worktree / lock and Station caveats

- A stale `index.lock` can be left in the shared main git dir
  (`<main-repo>/.git/worktrees/<worktree>/index.lock`) by the IDE/Xcode git
  integration. Before removing it, confirm with `lsof <lock>` that no process
  holds it and that its mtime is old; then remove and run `git add`+`commit` in
  one retry chain. Never delete a lock an active git process holds.
- Acceptance Gates that bind the live Station block with
  `STATION_COMMIT_MISMATCH` until the disposable Profile is redeployed to the
  current HEAD: `PT_ENV_REPO=<env-repo> make station`. This is a source-binding
  guard, not a git failure. Re-run the Gate after redeploy for a current PROVEN.

## Branch Naming Convention

When creating feature branches, use:

```
<type>/<scope>-<short-description>
```

Examples:
- `feat/desktop-notification-bell`
- `fix/station-auth-refresh`
- `refactor/proto-core-cleanup`
- `docs/mobile-setup-guide`

## Anti-Patterns

- **Never** create a PR without pushing the branch first
- **Never** require a placeholder Plan or Development Session for standalone work
- **Never** override explicit user no-Plan intent to satisfy PR tooling
- **Never** create a normal ready-for-review PR before running the submit-time review pipeline
- **Never** leave the PR description empty — always fill the template
- **Never** omit quality evidence, evidence gaps, or unproven scope from the PR body
- **Never** force-push to a PR branch that others are reviewing
- **Never** merge your own PR without at least one approval (when team size > 1)
- **Never** include unrelated changes in a PR — keep PRs focused
- **Never** burn time hunting a Gitea API token or letting `git credential fill`
  hang on the self-hosted host: use the SSH push + authenticated-browser channel
  documented above
- **Never** remove an `index.lock` that `lsof` shows a live git process holds;
  only clear a stale, holder-free lock and commit in one atomic retry chain
