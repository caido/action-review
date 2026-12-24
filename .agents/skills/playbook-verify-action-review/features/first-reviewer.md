# Request the first reviewer

A ready pull request gets one reviewer from the first group. A draft gets none. The author is skipped. The next pull request number rotates to the next username.

## Sub-features

- `ready-ann` requests `ann` for pull request 1.
- `draft-none` requests nobody while the pull request is a draft.
- `author-bob` requests `bob` when `ann` is the author.
- `rotation-bob` requests `bob` for pull request 2.

## How to get to it (user POV)

- Mark a pull request ready for review.
- Open a pull request that is still a draft.
- Open a pull request whose author is the username rotation would have selected.
- Open the next pull request number.

## Driving it with fake-github

Preconditions:

- Doctor has passed for this Launch.
- The stand-in is listening on port 41731.
- No other drive is using `evidence/fixture.json`.

- **Ready.** Copy the baseline fixture and run the action. The exit code is 0, stdout contains `Requested ann.` and `No code owner has approved the head commit.`, and the log matches `fixtures/expected/ready.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/first-reviewer/scratch/.github"
cp "${SKILL}/fixtures/action-review.yml" "${EVIDENCE}/first-reviewer/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/first-reviewer/scratch/event.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/first-reviewer/scratch" \
  --evidence "${EVIDENCE}/first-reviewer" \
  --label "ready"
test "$(cat "${EVIDENCE}/first-reviewer/ready.exit")" = "0"
grep -q "Requested ann." "${EVIDENCE}/first-reviewer/ready.stdout"
grep -q "No code owner has approved the head commit." "${EVIDENCE}/first-reviewer/ready.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/ready.json"
```

- **Draft.** Copy `fixtures/draft.json` and run again. The exit code is 0 and the log matches `fixtures/expected/draft.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/draft.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/first-reviewer/scratch" \
  --evidence "${EVIDENCE}/first-reviewer" \
  --label "draft"
test "$(cat "${EVIDENCE}/first-reviewer/draft.exit")" = "0"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/draft.json"
```

- **Author.** Copy `fixtures/author-ann.json` and `fixtures/event.json`. The log matches `fixtures/expected/author.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/author-ann.json" "${EVIDENCE}/fixture.json"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/first-reviewer/scratch/event.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/first-reviewer/scratch" \
  --evidence "${EVIDENCE}/first-reviewer" \
  --label "author"
test "$(cat "${EVIDENCE}/first-reviewer/author.exit")" = "0"
grep -q "Requested bob." "${EVIDENCE}/first-reviewer/author.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/author.json"
```

- **Rotation.** Copy `fixtures/pull-2.json` and `fixtures/event-2.json`. The log matches `fixtures/expected/rotation.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/pull-2.json" "${EVIDENCE}/fixture.json"
cp "${SKILL}/fixtures/event-2.json" "${EVIDENCE}/first-reviewer/scratch/event.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/first-reviewer/scratch" \
  --evidence "${EVIDENCE}/first-reviewer" \
  --label "rotation"
test "$(cat "${EVIDENCE}/first-reviewer/rotation.exit")" = "0"
grep -q "Requested bob." "${EVIDENCE}/first-reviewer/rotation.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/rotation.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/first-reviewer/scratch/event.json"
```

## Gotchas

- Doctor's probe is also written to `requests.jsonl`. Truncate that file after Doctor and before the action.
- Pull request 2 returns 404 until both the fixture and `event.json` use number 2.
- `Requested ann.` is absent for a draft. Assert the request log, not that sentence.
