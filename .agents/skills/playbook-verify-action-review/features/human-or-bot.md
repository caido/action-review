# Pass human-or-bot mode

In human-or-bot mode the `action-review` job passes when a configured bot or an eligible configured human reviewer has approved the head commit. The job still passes when the pull request author is the only configured human reviewer and a configured bot has approved.

## Sub-features

- `author-waiting` fails when `dee` is the author and neither `dee` nor `coderabbitai[bot]` has approved.
- `bot-approved` passes after `coderabbitai[bot]` approves the head commit on that author-only pull request.
- `human-approved` passes after `dee` approves the head commit when `zed` is the author.

## How to get to it (user POV)

- Set `mode: human-or-bot` in `.github/action-review.yml` with at least one bot login.
- Open a pull request whose author is the only configured human reviewer.
- Approve the head commit as the configured bot, or as an eligible human reviewer.

## Driving it with fake-github

Preconditions:

- The built action is `dist/index.js`.
- Cleanup has stopped any earlier stand-in.
- The stand-in is started with `CONFIGURATION` set to `fixtures/action-review-or.yml`.

- **Launch human-or-bot.** Start the stand-in with the human-or-bot configuration.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mise run build
cp "${SKILL}/fixtures/author-dee.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
PORT=41731 \
  FIXTURE="${EVIDENCE}/fixture.json" \
  EVIDENCE_FILE="${EVIDENCE}/requests.jsonl" \
  CONFIGURATION="${SKILL}/fixtures/action-review-or.yml" \
  "${SKILL}/scripts/start-run.sh" --state "${EVIDENCE}/run.state" -- \
  "${NODE}" "${SKILL}/scripts/fake-github.ts"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
```

- **Author waiting.** Copy `fixtures/author-dee.json`. The exit code is 1, stdout contains `No configured human reviewer or bot has approved the head commit.`, and the log matches `fixtures/expected/or-waiting.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/human-or-bot/scratch/.github"
cp "${SKILL}/fixtures/action-review-or.yml" "${EVIDENCE}/human-or-bot/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/human-or-bot/scratch/event.json"
cp "${SKILL}/fixtures/author-dee.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/human-or-bot/scratch" \
  --evidence "${EVIDENCE}/human-or-bot" \
  --label "author-waiting"
test "$(cat "${EVIDENCE}/human-or-bot/author-waiting.exit")" = "1"
grep -q "No configured human reviewer or bot has approved the head commit." "${EVIDENCE}/human-or-bot/author-waiting.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/or-waiting.json"
```

- **Bot approved.** Copy `fixtures/bot-approved.json`. The exit code is 0, stdout contains `coderabbitai[bot] has approved the head commit.`, and the log matches `fixtures/expected/or-bot-approved.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/bot-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/human-or-bot/scratch" \
  --evidence "${EVIDENCE}/human-or-bot" \
  --label "bot-approved"
test "$(cat "${EVIDENCE}/human-or-bot/bot-approved.exit")" = "0"
grep -F -q "coderabbitai[bot] has approved the head commit." "${EVIDENCE}/human-or-bot/bot-approved.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/or-bot-approved.json"
```

- **Human approved.** Copy `fixtures/human-or-approved.json`. The exit code is 0, stdout contains `A code owner has approved the head commit.`, and the log matches `fixtures/expected/or-human-approved.json`. Restore the baseline stand-in configuration after this recipe by running Cleanup and Launch.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/human-or-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/human-or-bot/scratch" \
  --evidence "${EVIDENCE}/human-or-bot" \
  --label "human-approved"
test "$(cat "${EVIDENCE}/human-or-bot/human-approved.exit")" = "0"
grep -q "A code owner has approved the head commit." "${EVIDENCE}/human-or-bot/human-approved.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/or-human-approved.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- The default Launch configuration has no `mode` field. This recipe starts the stand-in with `fixtures/action-review-or.yml`.
- Exit code 1 is the expected waiting result. `run-action.sh` still exits 0 after it records that code.
- After this recipe, run Cleanup and Launch before a recipe that expects the default configuration.
