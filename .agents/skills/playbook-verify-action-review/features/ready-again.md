# Return to ready

A pull request that is marked ready, moved back to draft, and marked ready again keeps the reviewer already requested. The action does not request that username a second time.

## Sub-features

- `first-ready` requests `ann` once.
- `back-to-draft` adds no reviewer request.
- `ready-again` adds no reviewer request.

## How to get to it (user POV)

- Mark the pull request ready for review.
- Convert it to a draft.
- Mark it ready for review again.

## Driving it with fake-github

Preconditions:

- Doctor has passed for this Launch.
- The stand-in is listening on port 41731.
- The request log is truncated once, before the first run, and kept for the later runs.

- **Three states.** Run the action on the baseline, then on `fixtures/draft-requested.json`, then on `fixtures/ready-requested.json`. The combined log matches `fixtures/expected/ready-again.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/ready-again/scratch/.github"
cp "${SKILL}/fixtures/action-review.yml" "${EVIDENCE}/ready-again/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/ready-again/scratch/event.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/ready-again/scratch" \
  --evidence "${EVIDENCE}/ready-again" \
  --label "first"
cp "${SKILL}/fixtures/draft-requested.json" "${EVIDENCE}/fixture.json"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/ready-again/scratch" \
  --evidence "${EVIDENCE}/ready-again" \
  --label "draft"
cp "${SKILL}/fixtures/ready-requested.json" "${EVIDENCE}/fixture.json"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/ready-again/scratch" \
  --evidence "${EVIDENCE}/ready-again" \
  --label "again"
test "$(cat "${EVIDENCE}/ready-again/first.exit")" = "1"
test "$(cat "${EVIDENCE}/ready-again/draft.exit")" = "1"
test "$(cat "${EVIDENCE}/ready-again/again.exit")" = "1"
grep -q "Requested ann." "${EVIDENCE}/ready-again/first.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/ready-again.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- Truncating the log between runs hides the duplicate you are trying to rule out.
- The first run appends `ann` to the fixture. The later copies replace that file on purpose.
