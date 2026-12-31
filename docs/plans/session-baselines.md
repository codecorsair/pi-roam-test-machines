# Session-aware VM baselines

## Status

Active: implementation tested in isolation. Independent review next. Activation is separate.

## Request and scope

Default to a fresh Windows test VM. Keep work for the same Roam session if nobody else claimed it. No live VM, state, host permissions or running plugin changes.

## Git identity

`feature/session-baselines` from `main` at `86b45cfb6da4430cad9b3938816b3fa71253776d` in `.worktrees/session-baselines`. Owner approved omitting the untracked demo video and independent settings worktree.

## Acceptance criteria

- Unknown or changed claimant restores the configured baseline before gaining access. An active claim excludes other sessions.
- Release preserves the VM. The last successful session can resume across a server restart. Explicit fresh starts use the existing revert tool.
- Only opted-in, enabled local libvirt VMs with owner revert permission. No destructive automatic reset of a running or paused machine. Restore failures must not grant access.

## Approved implementation plan and gates

JB confirmed the session policy. Persist baseline and resume metadata in plugin state. Serialize competing claims. Exercise through simulated providers before independent review. No UI changes. Owner confirmation required for live baseline validation and rollout.

## Ownership

Pi owns plugin code, tests and docs. Reviewer is read-only.

## Verification matrix

- Worktree: `node --test test/{agent,baseline,hidden,providers}.test.ts` passed 21 tests.
- Isolated copy with the existing SDK 1.12.0, Node 26.15.1 and simulated providers: `tsc -p .`, Biome 2.3.5, all 40 Node tests including Chromium and the worker harness, and packed plugin validation passed. The plugin name warning predates this feature. No dependency changes.

## Review

Pending pinned diff.

## Integration and rollback

Keep off the loaded branch until approval. Discard the isolated branch before activation, or revert the product commit. No guest changes to roll back in this step.

## Checkpoints and blockers

Source synchronized. No live destructive tests authorized.
