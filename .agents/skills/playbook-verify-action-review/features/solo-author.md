# Pass when the author is the only configured username

When the pull request author is the only configured username, the `action-review` commit status requires only the configured bots on the head commit. The `action-review` commit status is `success` after every configured bot approves that commit.

## Sub-features

- `waiting` posts a `pending` `action-review` commit status when `dee` is the author and `coderabbitai[bot]` has not approved the head commit.
- `bot-approved` posts a `success` `action-review` commit status after `coderabbitai[bot]` approves the head commit on that author-only pull request.
- `other-author` still posts a `pending` `action-review` commit status when `zed` opens the pull request and only the bot has approved.

## How to get to it (user POV)

- List one username in `.github/action-review.yml`.
- Open a pull request as that username.
- Wait for each configured bot to approve the head commit.

## Driving it with fake-github

Preconditions:

- The built action is `dist/index.js`.
- Cleanup has stopped any earlier stand-in.
- The stand-in is started with `CONFIGURATION` set to `fixtures/action-review-solo.yml`.

- **Launch only configured username.** Start the stand-in with `fixtures/action-review-solo.yml`.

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
  CONFIGURATION="${SKILL}/fixtures/action-review-solo.yml" \
  "${SKILL}/scripts/start-run.sh" --state "${EVIDENCE}/run.state" -- \
  "${NODE}" "${SKILL}/scripts/fake-github.ts"
"${SKILL}/scripts/wait-listener.sh" --state "${EVIDENCE}/run.state" --port 41731 --timeout 10
```

- **Waiting.** Copy `fixtures/author-dee.json`. The exit code is 0, stdout contains `coderabbitai[bot] has not approved the head commit.`, and the log matches `fixtures/expected/solo-waiting.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
mkdir -p "${EVIDENCE}/solo-author/scratch/.github"
cp "${SKILL}/fixtures/action-review-solo.yml" "${EVIDENCE}/solo-author/scratch/.github/action-review.yml"
cp "${SKILL}/fixtures/event.json" "${EVIDENCE}/solo-author/scratch/event.json"
cp "${SKILL}/fixtures/author-dee.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/solo-author/scratch" \
  --evidence "${EVIDENCE}/solo-author" \
  --label "waiting"
test "$(cat "${EVIDENCE}/solo-author/waiting.exit")" = "0"
grep -F -q "coderabbitai[bot] has not approved the head commit." "${EVIDENCE}/solo-author/waiting.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/solo-waiting.json"
```

- **Bot approved.** Copy `fixtures/bot-approved.json`. The exit code is 0, stdout contains `The required bots have approved the head commit.`, and the log matches `fixtures/expected/solo-bot-approved.json`.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/bot-approved.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/solo-author/scratch" \
  --evidence "${EVIDENCE}/solo-author" \
  --label "bot-approved"
test "$(cat "${EVIDENCE}/solo-author/bot-approved.exit")" = "0"
grep -q "The required bots have approved the head commit." "${EVIDENCE}/solo-author/bot-approved.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/solo-bot-approved.json"
```

- **Other author.** Copy `fixtures/bot-approved-other.json`. The exit code is 0, stdout contains `No code owner has approved the head commit.`, and the log matches `fixtures/expected/solo-other-author.json`. Restore the baseline stand-in configuration after this recipe by running Cleanup and Launch.

```bash
set -euo pipefail
SKILL=".agents/skills/playbook-verify-action-review"
EVIDENCE="${SKILL}/evidence"
NODE="$(mise which node)"
cp "${SKILL}/fixtures/bot-approved-other.json" "${EVIDENCE}/fixture.json"
: > "${EVIDENCE}/requests.jsonl"
"${SKILL}/scripts/run-action.sh" \
  --api-url "http://127.0.0.1:41731" \
  --workspace "${EVIDENCE}/solo-author/scratch" \
  --evidence "${EVIDENCE}/solo-author" \
  --label "other-author"
test "$(cat "${EVIDENCE}/solo-author/other-author.exit")" = "0"
grep -q "No code owner has approved the head commit." "${EVIDENCE}/solo-author/other-author.stdout"
"${NODE}" "${SKILL}/scripts/expect-requests.ts" "${EVIDENCE}/requests.jsonl" "${SKILL}/fixtures/expected/solo-other-author.json"
cp "${SKILL}/fixtures/baseline.json" "${EVIDENCE}/fixture.json"
```

## Gotchas

- The default Launch configuration lists more than one human. This recipe starts the stand-in with `fixtures/action-review-solo.yml`.
- A waiting `action-review` commit status still exits 0. Assert the request log for the `pending` `action-review` commit status.
- After this recipe, run Cleanup and Launch before a recipe that expects the default configuration.
