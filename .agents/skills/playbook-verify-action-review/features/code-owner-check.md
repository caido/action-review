# Pass the code owner check

The `action-review` commit status stays `pending` until a code owner approves the head commit. The workflow job succeeds while that `action-review` commit status is `pending` or `success`.

## Sub-features

- `waiting` posts a `pending` `action-review` commit status while `dee` is requested and has not approved.
- `approved` posts a `success` `action-review` commit status after `dee` approves the head commit and does not request another username.
- `stale` posts a `pending` `action-review` commit status when `dee` approved an earlier commit.

## How to get to it (user POV)

- Look at the `action-review` commit status before a code owner approves the head commit.
- Approve the current head commit as a code owner.
- Approve an earlier commit and leave the head commit without that approval.

## Driving it with fake-github

Preconditions:

- Doctor has passed for this Launch.
- The stand-in is listening on port 41731.
- Pull request 1 would request `dee` from the last group.

- **Waiting.** Copy `fixtures/dee-requested.json`. The exit code is 0 and the log matches `fixtures/expected/code-owner-waiting.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/code-owner/scratch/.github"
cp "${SKILL}/fixtures/action-review.yml" "${EVIDENCE}/code-owner/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/code-owner/scratch/event.json"
cp "${SKILL}/fixtures/dee-requested.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/code-owner/scratch" \
  --evidence "${EVIDENCE}/code-owner" \
  --label "waiting"
test "$(cat "${EVIDENCE}/code-owner/waiting.exit")" = "0"
grep -q "No code owner has approved the head commit." "${EVIDENCE}/code-owner/waiting.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/code-owner-waiting.json"
```

- **Approved.** Copy `fixtures/dee-approved.json`. The exit code is 0, stdout contains `A code owner has approved the head commit.`, and the log matches `fixtures/expected/code-owner-approved.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/dee-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/code-owner/scratch" \
  --evidence "${EVIDENCE}/code-owner" \
  --label "approved"
test "$(cat "${EVIDENCE}/code-owner/approved.exit")" = "0"
grep -q "A code owner has approved the head commit." "${EVIDENCE}/code-owner/approved.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/code-owner-approved.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

- **Stale.** Copy `fixtures/dee-stale.json`. The exit code is 0, stdout contains `No code owner has approved the head commit.`, and the log matches `fixtures/expected/code-owner-stale.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/dee-stale.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/code-owner/scratch" \
  --evidence "${EVIDENCE}/code-owner" \
  --label "stale"
test "$(cat "${EVIDENCE}/code-owner/stale.exit")" = "0"
grep -q "No code owner has approved the head commit." "${EVIDENCE}/code-owner/stale.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/code-owner-stale.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- A waiting `action-review` commit status still exits 0. Assert the request log for the `pending` `action-review` commit status.
- A `success` `action-review` commit status has no `Requested` line. Assert the exit code and the request log.
