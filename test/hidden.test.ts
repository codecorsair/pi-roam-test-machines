// What a person hid is not the agents' to see.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { agentTargets } from "../agent.ts";
import type { Run } from "../providers.ts";
import { openStore } from "../store.ts";

const run: Run = async (command, args) => {
	const line = [command, ...args].join(" ");
	const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
	if (line === "docker --version") return ok("Docker");
	if (line.startsWith("docker ps")) return ok('{"Names":"db","Image":"i","State":"running","Labels":""}');
	return { code: null, stdout: "", stderr: "" };
};

it("leaves a hidden target out of the agents' list", async () => {
	const folder = await mkdtemp(join(tmpdir(), "test-machines-"));
	try {
		const store = openStore(folder);
		const agent = agentTargets({ run, store, session: "s" });
		assert.equal((await agent.list()).targets.length, 1);
		await store.update((state) => void state.hidden.push("docker:db"));
		assert.deepEqual((await agent.list()).targets, []);
		await assert.rejects(agent.claim("docker:db"), /not found/);
	} finally {
		await rm(folder, { recursive: true });
	}
});
