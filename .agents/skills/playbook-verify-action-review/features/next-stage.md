# Request the next stage

After the requested reviewer approves, the action requests one username from the next group when that username is not already requested. If `dee` is already requested when `ann` approves, the action does not request `dee` again.

## Sub-features

- `next-dee` requests `dee` for pull request 1 after `ann` approves.
- `still-pending` leaves the `action-review` commit status `pending`.

## How to get to it (user POV)

- Approve the pull request as the reviewer the current stage requested.

## Driving it with fake-github

Preconditions:

- Doctor has passed for this Launch.
- The stand-in is listening on port 41731.
- `ann` is the reviewer pull request 1 would request from the first group.

- **Approval.** Copy `fixtures/ann-approved.json` and run the action. The exit code is 0, stdout contains `Requested dee.`, and the log matches `fixtures/expected/next-stage.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/next-stage/scratch/.github"
cp "${SKILL}/fixtures/action-review.yml" "${EVIDENCE}/next-stage/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/next-stage/scratch/event.json"
cp "${SKILL}/fixtures/ann-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/next-stage/scratch" \
  --evidence "${EVIDENCE}/next-stage" \
  --label "next"
test "$(cat "${EVIDENCE}/next-stage/next.exit")" = "0"
grep -q "Requested dee." "${EVIDENCE}/next-stage/next.stdout"
grep -q "No code owner has approved the head commit." "${EVIDENCE}/next-stage/next.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/next-stage.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- An approval from `ann` does not set the `action-review` commit status to `success`. `dee` and `eve` are the code owners.
- Copy `ann-approved.json` after any earlier request. The stand-in keeps names it already appended to the fixture.
