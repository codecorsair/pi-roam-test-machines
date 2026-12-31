// The tools through a real worker and server: the agent lists, is refused what no person enabled, and reads why.
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

import { Targets } from "../contract.ts";
import { openStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("offers the agent the tools, and refuses a claim on what no person enabled", { timeout: 120_000 }, async () => {
	const bin = await mkdtemp(join(tmpdir(), "test-machines-bin-"));
	const fake = async (name: string, body: string) => {
		await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`);
		await chmod(join(bin, name), 0o755);
	};
	await fake("docker", 'case "$1" in --version) echo Docker ;; esac');
	await fake("podman", "exit 0");
	await fake("virsh", "printf ' -    test-vm    shut off\\n'");
	const path = process.env.PATH;
	process.env.PATH = `${bin}${delimiter}${path}`;
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	try {
		const agent = await testHarness(server, { plugins: [ROOT] }, context);
		try {
			const code =
				"const { targets } = await tools.jbcode__test_machines__tools__list({}); " +
				"const claim = await tools.jbcode__test_machines__tools__claim({ id: targets[0].id }).then(() => 'claimed', String); " +
				"return { targets, claim };";
			agent.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			assert.equal((await agent.ask("What can we test on?", context)).status, "done");
			const result = agent.results()[0]!.text;
			assert.match(result, /libvirt:session:test-vm/);
			assert.match(result, /view only/);
		} finally {
			await agent.close(context);
		}
	} finally {
		process.env.PATH = path;
		await server.close(context);
		await rm(bin, { recursive: true });
	}
});

it("owner release and permission changes preserve the last session", async () => {
	const bin = await mkdtemp(join(tmpdir(), "test-machines-owner-"));
	const path = process.env.PATH;
	for (const name of ["virsh", "docker", "podman", "incus", "tart"]) {
		const body = name === "virsh" ? "printf ' -    windows-test    shut off\\n'" : "exit 0";
		await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
	}
	process.env.PATH = `${bin}${delimiter}${path}`;
	const server = await testServer({ plugins: [ROOT] }, context);
	try {
		const id = "libvirt:system:windows-test";
		const store = openStore(
			join((await server.host.registry(ServerRuntime, context)).value.stateDir, "test-machines"),
		);
		const last = { session: "first", baseline: "desktop-ready" };
		await store.update((state) => {
			state.enabled.push(id);
			state.revertable.push(id);
			state.claims[id] = last.session;
			state.baselines[id] = last.baseline;
			state.lastClaims[id] = last;
		});
		await server.host.root(
			async (ctx) => {
				const api = await ctx.get(Targets, {});
				await api.unclaim({ id }, ctx);
				await api.revertable({ id, allowed: false }, ctx);
				await api.enable({ id, enabled: false }, ctx);
				await api.hide({ ids: [id], hidden: true }, ctx);
			},
			context,
			{ principal: await owner(server, context) },
		);
		const state = await store.read();
		assert.equal(state.claims[id], undefined);
		assert.deepEqual(state.lastClaims[id], last);
	} finally {
		process.env.PATH = path;
		await server.close(context);
		await rm(bin, { recursive: true });
	}
});
