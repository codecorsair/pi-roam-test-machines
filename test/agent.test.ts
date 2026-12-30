// The agents' rule against played tools: enabled by a person, claimed by one session, and only then touched.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { inflateSync } from "node:zlib";
import { agentTargets } from "../agent.ts";
import type { Run } from "../providers.ts";
import { openStore, type Store } from "../store.ts";

let folder: string;
let store: Store;
let calls: string[];
/** The containers the played docker has, by name, with their labels. */
let containers: Map<string, string>;

const run: Run = async (command, args, _seconds, input) => {
	const line = [command, ...args, input ?? ""].join(" ").trim();
	calls.push(line);
	const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
	if (line === "docker --version") return ok("Docker version 29");
	if (line.startsWith("docker ps")) {
		const rows = [...containers].map(([Names, Labels]) => ({ Names, Labels, Image: "i", State: "running" }));
		return ok(rows.map((row) => JSON.stringify(row)).join("\n"));
	}
	if (line.startsWith("docker run")) {
		containers.set(args[args.indexOf("--name") + 1]!, args[args.indexOf("--label") + 1]!);
		return ok();
	}
	if (line.startsWith("docker exec")) return { code: 3, stdout: "x".repeat(40_000), stderr: "no" };
	if (line.startsWith("docker")) return ok();
	if (line.startsWith("virsh -c qemu:///system list")) return ok(" 1    win    running\n");
	if (line.includes("domifaddr")) return ok(" vnet0  52:54  ipv4  192.168.122.5/24\n");
	if (line.includes("screenshot")) {
		await writeFile(args.at(-1)!, Buffer.concat([Buffer.from("P6\n2 1\n255\n"), Buffer.from([1, 2, 3, 4, 5, 6])]));
		return ok();
	}
	if (line.startsWith("virsh") || command === "ssh" || command === "scp") return ok();
	return { code: null, stdout: "", stderr: "" };
};

const session = (name: string) => agentTargets({ run, store, session: name, pause: async () => {} });

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "test-machines-"));
	store = openStore(folder);
	calls = [];
	containers = new Map([["db", ""]]);
});
afterEach(() => rm(folder, { recursive: true }));

it("needs a person to enable and a claim to touch, and keeps others out", async () => {
	const ann = session("ann");
	await assert.rejects(ann.claim("docker:db"), /view only/);
	await assert.rejects(ann.run("docker:db", "ls", 5), /view only/);
	await store.update((state) => void state.enabled.push("docker:db"));
	await assert.rejects(ann.run("docker:db", "ls", 5), /claim/);
	assert.match((await ann.claim("docker:db")).note, /already running/);
	await assert.rejects(session("bob").claim("docker:db"), /another session/);
	await assert.rejects(session("bob").down("docker:db", true), /claim/);
	assert.ok(!calls.some((call) => /^docker (exec|kill|stop)/.test(call)));
	const ran = await ann.run("docker:db", "ls", 5);
	assert.deepEqual([ran.code, ran.stdout.length, ran.stderr], [3, 30_000, "no"]);
	assert.deepEqual(await ann.release("docker:db"), { id: "docker:db", removed: false });
	assert.ok(!calls.some((call) => call.startsWith("docker rm")));
});

it("makes containers from allowed images only, and removes only its own", async () => {
	const ann = session("ann");
	await assert.rejects(ann.create("fedora:43", "docker"), /not an allowed image/);
	await store.update((state) => void state.images.push("fedora:43"));
	const { id } = await ann.create("fedora:43", "docker");
	assert.deepEqual(await ann.release(id), { id, removed: true });
	assert.equal(calls.filter((call) => call.startsWith("docker rm --force -- test-machines-")).length, 1);
	assert.deepEqual((await store.read()).enabled, []);
});

it("reverts only where a person allowed it, enters a VM over SSH, and reads its screen as a PNG", async () => {
	const ann = session("ann");
	const id = "libvirt:system:win";
	await store.update((state) => void state.enabled.push(id));
	await ann.claim(id);
	await assert.rejects(ann.run(id, "hostname", 5), /guest access/);
	await assert.rejects(ann.revert(id, "clean"), /person has to allow/);
	await store.update((state) => {
		state.revertable.push(id);
		state.guests[id] = { user: "Administrator", key: "/k", host: "" };
	});
	await assert.rejects(ann.revert(id, "--running"), /name is letters/);
	await ann.revert(id, "clean");
	assert.ok(calls.includes("virsh -c qemu:///system snapshot-revert --domain win clean"));
	await ann.run(id, "hostname", 5);
	assert.match(calls.at(-1)!, /^ssh -i \/k .* -- Administrator@192\.168\.122\.5 hostname$/);
	const png = Buffer.from(await ann.screenshot(id), "base64");
	assert.equal(png.subarray(1, 4).toString(), "PNG");
	const data = png.indexOf("IDAT");
	assert.deepEqual(
		[...inflateSync(png.subarray(data + 4, data + 4 + png.readUInt32BE(data - 4)))],
		[0, 1, 2, 3, 4, 5, 6],
	);
});

it("shows a person's note, and logs on with the password file, keeping the password out of its words", async () => {
	const ann = session("ann");
	const id = "libvirt:system:win";
	const file = join(folder, "password");
	await writeFile(file, "p'w\n");
	await store.update((state) => {
		state.enabled.push(id);
		state.notes[id] = "Edge tests";
		state.guests[id] = { user: "Administrator", key: "/k", host: "10.0.0.2" };
	});
	assert.equal((await ann.list()).targets.find((target) => target.id === id)?.note, "Edge tests");
	await ann.claim(id);
	await assert.rejects(ann.run(id, "whoami", 5, true), /password file/);
	await store.update((state) => {
		state.guests[id]!.password = file;
	});
	await ann.run(id, "whoami", 5, true);
	const task = calls.find((call) => call.includes("Register-ScheduledTask"))!;
	assert.ok(task.includes("-join [char[]](112,39,119)"));
	// Nowhere in a program's arguments: those stop where the script on standard input starts.
	assert.ok(!task.slice(0, task.indexOf("$code")).includes("112,39,119"));
});

it("removes only what this Pi recorded, whatever a container's label says", async () => {
	const ann = session("ann");
	containers.set("stray", "jbcode.test-machines=ann");
	await store.update((state) => void state.enabled.push("docker:stray"));
	await ann.claim("docker:stray");
	assert.deepEqual(await ann.release("docker:stray"), { id: "docker:stray", removed: false });
	assert.ok(!calls.some((call) => call.startsWith("docker rm")));
});
