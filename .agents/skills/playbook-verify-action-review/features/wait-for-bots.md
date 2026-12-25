# Wait for bot approvals

When `bots` lists one or more bot logins, a ready pull request gets no username request until every bot in `bots`, other than the pull request author, has an `APPROVED` review on the head commit. After those reviews, the action requests one username from the lowest-priority group.

## Sub-features

- `waiting` requests no username while `coderabbitai[bot]` has not approved the head commit.
- `bots-approved` requests `ann` after `coderabbitai[bot]` approves the head commit.
- `next-dee` requests `dee` after `ann` approves the head commit.

## How to get to it (user POV)

- List one or more bot logins in `bots` in `.github/action-review.yml`.
- Mark a pull request ready for review.
- Wait for each configured bot, other than the pull request author, to approve the head commit.
- Approve the pull request as the username the current group requested.

## Driving it with fake-github

Preconditions:

- The built action is `dist/index.js`.
- Cleanup has stopped any earlier stand-in.
- The stand-in is started with `CONFIGURATION` set to `fixtures/action-review-bots.yml`.

- **Launch bots.** Start the stand-in with `fixtures/action-review-bots.yml`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mise run build
mkdir -p "${EVIDENCE}"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
PORT=41731 \
  FIXTURE="${EVIDENCE}/fixture.json" \
  EVIDENCE_FILE="${EVIDENCE}/requests.jsonl" \
  CONFIGURATION="${SKILL}/fixtures/action-review-bots.yml" \
  "${SKILL}/scripts/start-run.sh" --state "${EVIDENCE}/run.state" -- \
  "${NODE}" "${SKILL}/scripts/fake-github.ts"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
```

- **Waiting.** Copy `fixtures/baseline.json` and run the action. The exit code is 0, stdout contains `No code owner has approved the head commit.` and does not contain `Requested ann.`, and the log matches `fixtures/expected/bots-waiting.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/wait-for-bots/scratch/.github"
cp "${SKILL}/fixtures/action-review-bots.yml" "${EVIDENCE}/wait-for-bots/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/wait-for-bots/scratch/event.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/wait-for-bots/scratch" \
  --evidence "${EVIDENCE}/wait-for-bots" \
  --label "waiting"
test "$(cat "${EVIDENCE}/wait-for-bots/waiting.exit")" = "0"
grep -F -q "No code owner has approved the head commit." "${EVIDENCE}/wait-for-bots/waiting.stdout"
if grep -F -q "Requested ann." "${EVIDENCE}/wait-for-bots/waiting.stdout"; then
  exit 1
fi
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/bots-waiting.json"
```

- **Bots approved.** Copy `fixtures/bot-approved-other.json`. The exit code is 0, stdout contains `Requested ann.`, and the log matches `fixtures/expected/ready.json`. Restore the baseline fixture after this recipe.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/bot-approved-other.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/wait-for-bots/scratch" \
  --evidence "${EVIDENCE}/wait-for-bots" \
  --label "bots-approved"
test "$(cat "${EVIDENCE}/wait-for-bots/bots-approved.exit")" = "0"
grep -F -q "Requested ann." "${EVIDENCE}/wait-for-bots/bots-approved.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/ready.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

- **Next stage.** Copy `fixtures/bots-and-ann-approved.json`. The exit code is 0, stdout contains `Requested dee.`, and the log matches `fixtures/expected/next-stage.json`. Restore the baseline fixture after this recipe.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/bots-and-ann-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/wait-for-bots/scratch" \
  --evidence "${EVIDENCE}/wait-for-bots" \
  --label "next-dee"
test "$(cat "${EVIDENCE}/wait-for-bots/next-dee.exit")" = "0"
grep -F -q "Requested dee." "${EVIDENCE}/wait-for-bots/next-dee.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/next-stage.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- The default Launch configuration lists no `bots`. This recipe starts the stand-in with `fixtures/action-review-bots.yml`.
- A waiting `action-review` commit status still exits 0. Assert the request log for the missing reviewer request.
- After this recipe, run Cleanup and Launch before a recipe that expects the default configuration.
