---
name: playbook-verify-action-review
description: "Drive the action-review GitHub Action against a local GitHub stand-in. Use when checking staged reviewer requests or the action-review commit status."
---

# Verify action-review

Drive the built action against a local GitHub stand-in. Run every command from the repository root. The stand-in is the only GitHub the action talks to. `GITHUB_TOKEN` is the literal `verification-token`.

This action has no database, so these steps do not call `reset-guard.sh`.

## Launch

Build the action, record the bundle digest, and start the stand-in on port 41731.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mise trust -y
mise run build
mkdir -p "${EVIDENCE}"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${NODE}" --input-type=module -e 'import {createHash} from "node:crypto"; import {readFileSync} from "node:fs"; process.stdout.write(createHash("sha256").update(readFileSync("dist/index.js")).digest("hex") + "\n");' > "${EVIDENCE}/build.sha"
PORT=41731 \
  FIXTURE="${EVIDENCE}/fixture.json" \
  EVIDENCE_FILE="${EVIDENCE}/requests.jsonl" \
  CONFIGURATION="${SKILL}/fixtures/action-review.yml" \
  "${SKILL}/scripts/start-run.sh" --state "${EVIDENCE}/run.state" -- \
  "${NODE}" "${SKILL}/scripts/fake-github.ts"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
```

The stand-in is ready when it prints `listening 127.0.0.1:41731` and `wait-listener.sh` exits 0. Stop that process with Cleanup before a second Launch.

## Doctor

Run Doctor after Launch and again when a drive fails.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
current="$("${NODE}" --input-type=module -e 'import {createHash} from "node:crypto"; import {readFileSync} from "node:fs"; process.stdout.write(createHash("sha256").update(readFileSync("dist/index.js")).digest("hex") + "\n");')"
test "${current}" = "$(tr -d '\n' < "${EVIDENCE}/build.sha")"
curl --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --get --data-urlencode "probe=doctor" \
  --output "${EVIDENCE}/doctor-pull.json" \
  "http://127.0.0.1:41731/repos/acme/widgets/pulls/1"
"${NODE}" --input-type=module -e 'import {readFileSync} from "node:fs"; const body = JSON.parse(readFileSync(process.argv[1], "utf8")); if (typeof body.number !== "number" || body.number < 1) process.exit(1);' "${EVIDENCE}/doctor-pull.json"
```

Doctor passes when the listener belongs to the recorded run, the bundle digest matches Launch, and the stand-in returns a pull request number.

## Drive

Read `features/README.md`, then follow one feature file. Each recipe starts from the baseline fixture unless its preconditions say otherwise. Truncate `evidence/requests.jsonl` before the requests you want to compare.

## Evidence

Evidence is written to `.agents/skills/playbook-verify-action-review/evidence/`. That directory is gitignored. Cleanup leaves it in place.

A drive records the action stdout, stderr, and exit code, plus the stand-in's request log. Compare the log with `scripts/expect-requests.ts` and the expected file named in the feature. The comparison checks the username field `reviewers`, the `action-review` commit status, the verification token, and that no request dismisses a review or names a team.

## PR proof

Cite `mise run test` and the drive you ran. The evidence path is `.agents/skills/playbook-verify-action-review/evidence/`. Do not commit that directory.

## Cleanup

Stop the recorded stand-in. Leave the evidence directory in place.

```bash
SKILL=".agents/skills/playbook-verify-action-review"
"${SKILL}/scripts/stop-run.sh" --state "${SKILL}/evidence/run.state"
```

If `stop-run.sh` exits non-zero, stop. Do not signal the pid yourself.

## Helpers

- `scripts/start-run.sh --state <evidence>/run.state -- <command>` records the stand-in.
- `scripts/wait-listener.sh --state <evidence>/run.state --port 41731 --timeout 10` waits for that process to listen.
- `scripts/stop-run.sh --state <evidence>/run.state` stops that process group.
- `scripts/reset-guard.sh` is copied for the skill contract. This action has no database reset.
- `scripts/fake-github.ts` is the stand-in. Launch starts it with `PORT`, `FIXTURE`, `EVIDENCE_FILE`, and `CONFIGURATION`.
- `scripts/run-action.sh --api-url <url> --workspace <dir> --evidence <dir> --label <name>` runs `node dist/index.js` once.
- `scripts/expect-requests.ts <actual.jsonl> <expected.json>` exits non-zero when the log differs.
