# Skip fork reviewer requests

A fork pull request skips reviewer requests. The action still tries to post the `action-review` commit status. The read-only token cannot write that `action-review` commit status, and the workflow job succeeds for that skip.

## Sub-features

- `fork-waiting` skips the reviewer request, tries to post a `pending` `action-review` commit status, and exits 0 while no code owner has approved.
- `fork-approved` skips the reviewer request, tries to post a `success` `action-review` commit status, and exits 0 after `dee` approves the head commit.

## How to get to it (user POV)

- Open a pull request from a fork.
- Approve the head commit as a code owner.

## Driving it with fake-github

Preconditions:

- Doctor has passed for this Launch.
- The stand-in is listening on port 41731.
- A reviewer request on a fork fixture returns 403.

- **Waiting.** Copy `fixtures/fork.json` and run the action. The exit code is 0, stdout contains `No code owner has approved the head commit.`, stdout does not contain `Requested`, and the log matches `fixtures/expected/fork.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/fork-review/scratch"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/fork-review/scratch/event.json"
cp "${SKILL}/fixtures/fork.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/fork-review/scratch" \
  --evidence "${EVIDENCE}/fork-review" \
  --label "waiting"
test "$(cat "${EVIDENCE}/fork-review/waiting.exit")" = "0"
grep -q "No code owner has approved the head commit." "${EVIDENCE}/fork-review/waiting.stdout"
if grep -q "Requested" "${EVIDENCE}/fork-review/waiting.stdout"; then
  exit 1
fi
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/fork.json"
```

- **Approved.** Copy `fixtures/fork-approved.json`. The exit code is 0, stdout contains `A code owner has approved the head commit.`, and the log matches `fixtures/expected/fork-approved.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/fork-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/fork-review/scratch" \
  --evidence "${EVIDENCE}/fork-review" \
  --label "approved"
test "$(cat "${EVIDENCE}/fork-review/approved.exit")" = "0"
grep -q "A code owner has approved the head commit." "${EVIDENCE}/fork-review/approved.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/fork-approved.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- The stand-in returns 403 for a reviewer request and an `action-review` commit status write on a fork fixture. A skipped reviewer request and a tolerated `action-review` commit status write keep the workflow job from failing for those 403 responses.
- A waiting fork still exits 0. Assert the request log for the `action-review` commit status write attempt.
