// Discovery and actions against played tools: no real VM or container is touched.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	act,
	discover,
	execIn,
	logonIn,
	type Ran,
	type Run,
	run as real,
	screenPort,
	type Target,
} from "../providers.ts";
import { openStore } from "../store.ts";

const ok = (stdout: string): Ran => ({ code: 0, stdout, stderr: "" });
const absent: Ran = { code: null, stdout: "", stderr: "" };
const denied: Ran = {
	code: 1,
	stdout: "",
	stderr: "error: Failed to connect socket to '/var/run/libvirt/libvirt-sock': Permission denied",
};

const VIRSH = ` Id   Name                 State
--------------------------------------
 3    ci runner            running
 -    windows-test         shut off
`;

/** Plays each command by its first words; anything else isn't installed. */
function player(answers: Record<string, Ran>): { run: Run; calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		run: async (command, args, _seconds, input) => {
			const line = [command, ...args, input ?? ""].join(" ").trim();
			calls.push(line);
			return Object.entries(answers).find(([start]) => line.startsWith(start))?.[1] ?? absent;
		},
	};
}

it("finds VMs, and containers of Docker and of Podman", async () => {
	const { run } = player({
		"virsh -c qemu:///system list": ok(VIRSH),
		"virsh -c qemu:///session list": ok(""),
		"docker --version": ok("Docker version 29.0.0"),
		"docker ps": ok(
			`{"Names":"db","Image":"postgres:16","State":"exited","Labels":"a=1,com.docker.compose.project=code"}\n`,
		),
		"podman ps": ok(JSON.stringify([{ Names: ["fedora"], Image: "fedora:43", State: "running", Labels: null }])),
	});
	const { targets, problems } = await discover(run);
	assert.deepEqual(problems, []);
	assert.deepEqual(
		targets.map((target) => [target.id, target.state, target.group]),
		[
			["docker:db", "off", "code"],
			["libvirt:system:ci runner", "running", "system"],
			["libvirt:system:windows-test", "off", "system"],
			["podman:fedora", "running", ""],
		],
	);
});

it("lists a docker that is Podman's alias once, and says why a tool failed", async () => {
	const { run, calls } = player({
		"docker --version": ok("podman version 5.0.0"),
		"podman ps": { code: 125, stdout: "", stderr: "Error: cannot connect\nmore" },
	});
	const { targets, problems } = await discover(run);
	assert.deepEqual(targets, []);
	assert.deepEqual(problems, [{ provider: "podman", message: "Error: cannot connect" }]);
	assert.ok(!calls.some((call) => call.startsWith("docker ps")));
});

it("goes through the libvirt group, never sudo, when the socket refuses, and quotes a VM's name", async () => {
	const { run, calls } = player({
		"virsh -c qemu:///system": denied,
		"sg libvirt -c 'virsh' '-c' 'qemu:///system' 'list'": ok(VIRSH),
		"sg libvirt -c 'virsh' '-c' 'qemu:///system' 'shutdown'": ok(""),
	});
	const vm = (await discover(run)).targets[0];
	assert.ok(vm !== undefined);
	await act(run, { ...vm, name: "it's" }, "stop");
	assert.equal(calls.at(-1), "sg libvirt -c 'virsh' '-c' 'qemu:///system' 'shutdown' '--domain' 'it'\\''s'");
	assert.ok(!calls.some((call) => call.startsWith("sudo")));
});

it("keeps what was enabled, and never writes over a file it could not read", async () => {
	const folder = await mkdtemp(join(tmpdir(), "test-machines-"));
	try {
		await writeFile(join(folder, "enabled.json"), '["docker:old"]');
		const store = openStore(folder);
		const enable = (id: string) => store.update((state) => void state.enabled.push(id));
		await Promise.all([enable("docker:a"), enable("docker:b")]);
		assert.deepEqual((await openStore(folder).read()).enabled, ["docker:old", "docker:a", "docker:b"]);
		await writeFile(join(folder, "state.json"), "not json");
		await assert.rejects(enable("docker:c"));
	} finally {
		await rm(folder, { recursive: true });
	}
});

it("keeps a failing command's own output, and says why one was cut off", async () => {
	assert.deepEqual(await real("sh", ["-c", "exit 7"]), { code: 7, stdout: "", stderr: "" });
	assert.equal((await real("sleep", ["5"], 0.1)).stderr, "error: still running after 0.1 seconds");
});

it("says why virsh failed through the group, not that the first try was refused", async () => {
	const { run } = player({
		"virsh -c qemu:///system": denied,
		"sg libvirt": { code: 1, stdout: "", stderr: "error: No graphical display found\n" },
	});
	const vm = { provider: "libvirt", group: "system", name: "ci", host: "" } as Target;
	await assert.rejects(screenPort(run, vm), /No graphical display/);
});

it("lists and drives LXC containers through Incus, and its group when the socket refuses", async () => {
	const refused: Ran = {
		code: 1,
		stdout: "",
		stderr: "Error: You don't have the needed permissions to talk to the incus daemon",
	};
	const rows = [
		{ name: "box", status: "Stopped", config: { "user.jbcode.test-machines": "s", "image.description": "Alpine" } },
	];
	const { run, calls } = player({
		"incus ": refused,
		"sg incus -c 'incus' 'list'": ok(JSON.stringify(rows)),
		"sg incus -c 'incus'": ok(""),
	});
	const [box] = (await discover(run)).targets;
	assert.ok(box !== undefined);
	assert.deepEqual([box.id, box.state, box.made, box.detail], ["incus:box", "off", true, "Alpine"]);
	await act(run, box, "kill");
	assert.equal(calls.at(-1), "sg incus -c 'incus' 'stop' '--force' '--' 'box'");
});

it("gives a command no input, and answers a failing command's own code through the group", async () => {
	assert.deepEqual(await real("cat", []), { code: 0, stdout: "", stderr: "" });
	const { run } = player({
		"incus ": {
			code: 1,
			stdout: "",
			stderr: "Error: You don't have the needed permissions to talk to the incus daemon",
		},
		"sg incus -c 'incus' 'exec'": { code: 7, stdout: "out", stderr: "" },
	});
	const box = { provider: "incus", name: "box", host: "" } as Target;
	assert.deepEqual(await execIn(run, box, undefined, "exit 7", 5), { code: 7, stdout: "out", stderr: "" });
});

it("runs a command once, even when its own output speaks of permissions", async () => {
	const { run, calls } = player({
		"incus project list": ok(""),
		"incus exec": { code: 1, stdout: "", stderr: "cat: /etc/shadow: Permission denied" },
	});
	const box = { provider: "incus", name: "box", host: "" } as Target;
	await execIn(run, box, undefined, "cat /etc/shadow", 5);
	assert.equal(calls.filter((call) => call.includes("shadow")).length, 1);
});

it("gives a remote machine its command on standard input, out of the login shell's reach", async () => {
	const seen: { args: string[]; input?: string }[] = [];
	const run: Run = async (_command, args, _seconds, input) => {
		seen.push({ args, ...(input === undefined ? {} : { input }) });
		return ok("");
	};
	const box = { provider: "docker", name: "web", host: "far" } as Target;
	await execIn(run, box, undefined, "\\'; id; #", 5);
	assert.equal(seen[0]?.args.at(-1), "sh -s");
	assert.ok(seen[0]?.input?.startsWith("{ 'docker' 'exec' 'web' 'sh' '-c' "));
	assert.ok(seen[0]?.input?.endsWith("\n} </dev/null\n"));
});

it("reads a password logon's exit code from its last line", async () => {
	const folder = await mkdtemp(join(tmpdir(), "test-machines-"));
	try {
		const password = join(folder, "p");
		await writeFile(password, "x");
		const run: Run = async (command, _args, _seconds, input) =>
			command === "ssh" && input?.includes("Register-ScheduledTask")
				? { code: 1, stdout: "out\r\ntest-machines-exit:7\r\n", stderr: "" }
				: ok("");
		const vm = { provider: "libvirt", name: "w", group: "system", host: "" } as Target;
		const ran = await logonIn(run, vm, { user: "u", key: "/k", host: "h", password }, "x", 5);
		assert.deepEqual([ran.code, ran.stdout], [7, "out\r"]);
	} finally {
		await rm(folder, { recursive: true });
	}
});
