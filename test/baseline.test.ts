import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { agentTargets } from "../agent.ts";
import type { Run } from "../providers.ts";
import { openStore, type Store } from "../store.ts";

const id = "libvirt:system:windows-test";
const baseline = "desktop-ready";
let folder: string;
let store: Store;
let power: string;
let actualPower: string | undefined;
let restores: number;
let restore: () => Promise<void>;

const run: Run = async (command, args) => {
	const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
	if (command !== "virsh") return { code: null, stdout: "", stderr: "" };
	if (args[1] !== "qemu:///system") return ok();
	if (args[2] === "list") return ok(` -    windows-test    ${power}\n 1    runner    running\n`);
	if (args[2] === "domstate") return ok(`${actualPower ?? power}\n`);
	assert.deepEqual(args.slice(2), ["snapshot-revert", "--domain", "windows-test", baseline]);
	restores++;
	await restore();
	return ok();
};

const session = (session: string) => agentTargets({ run, store, session });

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "test-machines-baseline-"));
	store = openStore(folder);
	power = "shut off";
	actualPower = undefined;
	restores = 0;
	restore = async () => {};
	await store.update((state) => {
		state.enabled.push(id);
		state.revertable.push(id);
		state.baselines[id] = baseline;
	});
});
afterEach(() => rm(folder, { recursive: true }));

it("resumes only the last session across release and restart; another claim makes it fresh again", async () => {
	const first = session("first");
	assert.match((await first.claim(id)).note, /desktop-ready/);
	await first.claim(id);
	await assert.rejects(session("second").claim(id), /another session/);
	await first.release(id);
	store = openStore(folder);
	const back = session("first");
	assert.match((await back.claim(id)).note, /resum/i);
	assert.equal(restores, 1);
	await back.revert(id, baseline);
	await back.release(id);
	const second = session("second");
	await second.claim(id);
	await second.release(id);
	await back.claim(id);
	assert.equal(restores, 4);
});

it("never grants a claim while restoring; a failed reset also clears the old resume right", async () => {
	const first = session("first");
	await first.claim(id);
	await first.release(id);
	const second = session("second");
	restore = async () => {
		assert.equal((await store.read()).claims[id], undefined);
		await assert.rejects(second.up(id), /claim/);
		await assert.rejects(first.claim(id), /prepar/);
		throw new Error("snapshot missing");
	};
	await assert.rejects(second.claim(id), /snapshot missing/);
	assert.equal((await store.read()).claims[id], undefined);
	store = openStore(folder);
	restore = async () => {};
	await session("first").claim(id);
	assert.equal(restores, 3);
});

it("refuses automatic resets of a live machine or without permission, and reserves the baseline name", async () => {
	const agent = session("first");
	power = "running";
	await assert.rejects(agent.claim(id), /shut down/i);
	power = "shut off";
	await store.update((state) => {
		state.revertable = [];
	});
	await assert.rejects(agent.claim(id), /allow/);
	assert.equal(restores, 0);
	assert.equal((await store.read()).claims[id], undefined);
	await store.update((state) => void state.revertable.push(id));
	await agent.claim(id);
	await assert.rejects(agent.snapshot(id, baseline), /baseline/);
});

it("rechecks the owner's permission after a slow restore without blocking other targets", async () => {
	restore = async () => {
		await store.update((state) => {
			state.enabled.push("libvirt:system:runner");
			state.revertable = [];
		});
		await session("other").claim("libvirt:system:runner");
	};
	await assert.rejects(session("first").claim(id), /allow/);
	const state = await store.read();
	assert.equal(state.claims[id], undefined);
	assert.equal(state.lastClaims[id], undefined);
	assert.equal(state.claims["libvirt:system:runner"], "other");
});

it("preserves resume when the power check catches stale discovery", async () => {
	const agent = session("first");
	await agent.claim(id);
	await agent.release(id);
	actualPower = "paused";
	await assert.rejects(session("second").claim(id), /shut down/);
	assert.match((await agent.claim(id)).note, /Resuming/);
	await store.update((state) => {
		state.revertable = [];
	});
	await agent.claim(id);
	assert.equal(restores, 1);
});
