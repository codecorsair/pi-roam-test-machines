// Tart VMs against a played Mac: found with their snapshot copies folded away, and replaced only while off.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Run } from "../providers.ts";
import { tartSnapshot, tartSnapshots, tartTargets } from "../tart.ts";

function mac(state: string) {
	const calls: string[][] = [];
	const names = ["vm", "vm.snap.clean", "other"];
	const run: Run = async (_command, args) => {
		const rest = args.slice(3);
		calls.push(rest);
		const listed = names.map((Name) => ({ Name, State: Name === "vm" ? state : "stopped" }));
		return { code: 0, stdout: rest[0] === "list" ? JSON.stringify(listed) : "", stderr: "" };
	};
	return { run, calls };
}

it("folds snapshot copies into their VM", async () => {
	const { run } = mac("running");
	const { targets } = await tartTargets(run);
	assert.deepEqual(
		targets.map((target) => [target.id, target.state]),
		[
			["tart:vm", "running"],
			["tart:other", "off"],
		],
	);
	assert.deepEqual(await tartSnapshots(run, "vm"), ["clean"]);
});

it("reverts only a stopped VM, making the copy before the VM goes", async () => {
	const on = mac("running");
	await assert.rejects(tartSnapshot(on.run, "vm", "clean", "revert"), /shut it down/);
	assert.ok(on.calls.every((call) => call[0] !== "delete"));
	const off = mac("stopped");
	await assert.rejects(tartSnapshot(off.run, "vm", "gone", "revert"), /no snapshot/);
	await tartSnapshot(off.run, "vm", "clean", "revert");
	assert.deepEqual(
		off.calls.filter((call) => call[0] !== "list"),
		[
			["clone", "vm.snap.clean", "vm.reverting"],
			["delete", "vm"],
			["rename", "vm.reverting", "vm"],
		],
	);
});
