# Read the base branch configuration

The action judges a pull request against `.github/action-review.yml` on the base branch. A workspace file that names a different reviewer does not change the request.

## Sub-features

- `workspace-differs` requests `ann` from the base branch configuration when the workspace file lists `mallory`.

## How to get to it (user POV)

- Open a pull request that edits `.github/action-review.yml`.
- Wait for the `action-review` commit status.

## Driving it with fake-github

Preconditions:

- Doctor has passed for this Launch.
- The stand-in is listening on port 41731.
- The stand-in serves `fixtures/action-review.yml` at the base SHA.

- **Workspace differs.** Copy `fixtures/workspace-action-review.yml` into the scratch workspace and run the action on the baseline fixture. The exit code is 0, stdout contains `Requested ann.`, and the log matches `fixtures/expected/ready.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/base-branch/scratch/.github"
cp "${SKILL}/fixtures/workspace-action-review.yml" "${EVIDENCE}/base-branch/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/base-branch/scratch/event.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/base-branch/scratch" \
  --evidence "${EVIDENCE}/base-branch" \
  --label "differs"
test "$(cat "${EVIDENCE}/base-branch/differs.exit")" = "0"
grep -q "Requested ann." "${EVIDENCE}/base-branch/differs.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/ready.json"
```

## Gotchas

- A request for `mallory` means the action read the workspace file.
- The contents request uses the fixture base SHA `base123`.
