# Pass a trusted-bot author

When the pull request author is a login in `trusted-bots`, the action requests no username. The `action-review` commit status is `success` without a human approval and without a bot approval. Any other author keeps the existing reviewer request and approval requirements.

## Sub-features

- `trusted-author` posts a `success` `action-review` commit status when `renovate[bot]` opens the pull request and no reviewer has approved.
- `other-author` still requests `ann` and posts a `pending` `action-review` commit status when `zed` opens the pull request under the same configuration after `coderabbitai[bot]` approves the head commit.
- `untrusted-bot` still requests `ann` and posts a `pending` `action-review` commit status when `renovate[bot]` opens the pull request and `trusted-bots` is unset.

## How to get to it (user POV)

- List `renovate[bot]` in `trusted-bots` in `.github/action-review.yml`.
- Open a pull request as `renovate[bot]`.
- Open a pull request as any other author in that repository.

## Driving it with fake-github

Preconditions:

- The built action is `dist/index.js`.
- Cleanup has stopped any earlier stand-in.
- The stand-in is started with `CONFIGURATION` set to `fixtures/action-review-trusted.yml`.

- **Launch trusted bots.** Start the stand-in with `fixtures/action-review-trusted.yml`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mise run build
mkdir -p "${EVIDENCE}"
cp "${SKILL}/fixtures/author-renovate.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
PORT=41731 \
  FIXTURE="${EVIDENCE}/fixture.json" \
  EVIDENCE_FILE="${EVIDENCE}/requests.jsonl" \
  CONFIGURATION="${SKILL}/fixtures/action-review-trusted.yml" \
  "${SKILL}/scripts/start-run.sh" --state "${EVIDENCE}/run.state" -- \
  "${NODE}" "${SKILL}/scripts/fake-github.ts"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
```

- **Trusted author.** Copy `fixtures/author-renovate.json`. The exit code is 0, stdout contains `The pull request author is a trusted bot.` and does not contain `Selected reviewer:` or `Required bot`, and the log matches `fixtures/expected/trusted-bot.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/trusted-bot/scratch/.github"
cp "${SKILL}/fixtures/action-review-trusted.yml" "${EVIDENCE}/trusted-bot/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/trusted-bot/scratch/event.json"
cp "${SKILL}/fixtures/author-renovate.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/trusted-bot/scratch" \
  --evidence "${EVIDENCE}/trusted-bot" \
  --label "trusted-author"
test "$(cat "${EVIDENCE}/trusted-bot/trusted-author.exit")" = "0"
grep -F -q "The pull request author is a trusted bot." "${EVIDENCE}/trusted-bot/trusted-author.stdout"
if grep -F -q "Selected reviewer:" "${EVIDENCE}/trusted-bot/trusted-author.stdout"; then
  exit 1
fi
if grep -F -q "Required bot" "${EVIDENCE}/trusted-bot/trusted-author.stdout"; then
  exit 1
fi
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/trusted-bot.json"
```

- **Other author.** Copy `fixtures/bot-approved-other.json`. The exit code is 0, stdout contains `Requested ann.` and `No code owner has approved the head commit.`, and the log matches `fixtures/expected/trusted-other-author.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/bot-approved-other.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/trusted-bot/scratch" \
  --evidence "${EVIDENCE}/trusted-bot" \
  --label "other-author"
test "$(cat "${EVIDENCE}/trusted-bot/other-author.exit")" = "0"
grep -F -q "Requested ann." "${EVIDENCE}/trusted-bot/other-author.stdout"
grep -F -q "No code owner has approved the head commit." "${EVIDENCE}/trusted-bot/other-author.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/trusted-other-author.json"
```

- **Untrusted bot.** Stop the trusted stand-in, start Launch with the default configuration, and copy `fixtures/author-renovate.json`. The exit code is 0, stdout contains `Requested ann.`, and the log matches `fixtures/expected/ready.json`. Restore the baseline fixture after this recipe.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
"${SKILL}/scripts/stop-run.sh" --state "${EVIDENCE}/run.state"
mkdir -p "${EVIDENCE}"
cp "${SKILL}/fixtures/author-renovate.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
PORT=41731 \
  FIXTURE="${EVIDENCE}/fixture.json" \
  EVIDENCE_FILE="${EVIDENCE}/requests.jsonl" \
  CONFIGURATION="${SKILL}/fixtures/action-review.yml" \
  "${SKILL}/scripts/start-run.sh" --state "${EVIDENCE}/run.state" -- \
  "${NODE}" "${SKILL}/scripts/fake-github.ts"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
mkdir -p "${EVIDENCE}/trusted-bot/scratch/.github"
cp "${SKILL}/fixtures/action-review.yml" "${EVIDENCE}/trusted-bot/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/trusted-bot/scratch/event.json"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/trusted-bot/scratch" \
  --evidence "${EVIDENCE}/trusted-bot" \
  --label "untrusted-bot"
test "$(cat "${EVIDENCE}/trusted-bot/untrusted-bot.exit")" = "0"
grep -F -q "Requested ann." "${EVIDENCE}/trusted-bot/untrusted-bot.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/ready.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- The default Launch configuration lists no `trusted-bots`. This recipe starts the stand-in with `fixtures/action-review-trusted.yml`.
- A waiting `action-review` commit status still exits 0 for any author who is not a trusted bot. Assert the request log for the `pending` `action-review` commit status.
- After this recipe, run Cleanup and Launch before a recipe that expects the default configuration.
