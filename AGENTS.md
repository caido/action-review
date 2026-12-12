# Agent guide

This repository is the action-review GitHub Action. Engineering standards live in the caido/engineering repository on the main branch.

## Commands

Install tools with `mise install`, then install packages with `mise run setup`.

- `mise run typecheck`
- `mise run lint`
- `mise run test`
- `mise run build`
- `mise run formatting` (requires Nix with flakes; `mise install` does not install Nix)
- `mise run zizmor`
- `mise run vale`
- `mise run lychee`
- `mise run exact-versions`
- `mise run lockfiles`
- `mise run minimum-release-age`

## Verification

Drive the action with `.agents/skills/playbook-verify-action-review/SKILL.md`.
