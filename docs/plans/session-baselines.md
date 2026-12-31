# Session-aware VM baselines

## Status

Verified and independently approved on the feature branch. Live validation and activation await the owner.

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

- Worktree: `node --test test/{agent,baseline,hidden,providers}.test.ts` passed 22 tests.
- Isolated copy with the existing SDK 1.12.0, Node 26.15.1 and simulated providers: `tsc -p .`, Biome 2.3.5, all 42 Node tests including Chromium and the worker harness, and packed plugin validation passed. The plugin name warning predates this feature. No dependency changes.

## Review

Independent read-only reviewer `baseline-review` requested a fix for owner release clearing resume history at `f4ba43b`. Fixed in `faab499` with server handler and stale power tests. Standards and specification approved on follow-up. Parent Pi was the only mutator.

- Clean before and after review, tree `f1c3421e9f9eb1472817915f2754306f9b3e8e75`.
- `git diff --binary --full-index --find-renames 86b45cfb6da4430cad9b3938816b3fa71253776d...faab4991da9576d3185996168862b018c629db8f --`
- Reviewer confirmed SHA-256 `c3d9e850d77b3114e12a74079058d41ed9321d1a8b82b0e74af112a8bc2763e5`.

## Integration and rollback

Keep off the loaded branch until approval. Discard the isolated branch before activation, or revert the product commit. No guest changes to roll back in this step.

## Checkpoints and blockers

Source synchronized at the recorded base. No live destructive tests authorized. The owner must confirm baseline and guest recovery before the first reset. Direct libvirt access remains outside the claim policy.
