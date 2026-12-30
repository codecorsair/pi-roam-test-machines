// Other machines against a played ssh: found under their names, and reached only once added.
import assert from "node:assert/strict";
import { it } from "node:test";
import { discoverAll, findTarget, hostOf, remembering, sshNames } from "../hosts.ts";
import { act, copy, execIn, type Run, screen, type Target } from "../providers.ts";

function player() {
	const calls: string[] = [];
	const run: Run = async (command, args, _seconds, input) => {
		const line = [command, ...args, input ?? ""].join(" ").trim();
		calls.push(line);
		const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
		if (command === "scp") return ok();
		if (command !== "ssh") return { code: null, stdout: "", stderr: "" };
		if (args.includes("asleep")) return { code: 255, stdout: "", stderr: "ssh: connect: timed out\n" };
		if (line.includes("'uname'")) return ok("Linux x86_64\n");
		if (line.includes("'docker' '--version'")) return ok("Docker version 29");
		if (line.includes("'docker' 'ps'")) return ok('{"Names":"web","Image":"nginx","State":"running","Labels":""}\n');
		if (line.includes("'mktemp'")) return ok("/tmp/x1\n");
		if (line.includes("'virsh'") || line.includes("'podman'")) return { code: 127, stdout: "", stderr: "not found" };
		return ok();
	};
	return { run, calls };
}

it("names what is on another machine after it, and asks an offline one nothing more", async () => {
	const { run, calls } = player();
	const { targets, problems } = await discoverAll(run, ["box", "asleep"]);
	assert.deepEqual(problems, []);
	assert.deepEqual(
		targets.map((target) => [target.id, target.state]),
		[
			["ssh:box", "running"],
			["box/docker:web", "running"],
			["ssh:asleep", "off"],
		],
	);
	assert.equal(calls.filter((call) => call.includes("-- asleep")).length, 1);
	assert.deepEqual(["ssh:box", "box/libvirt:system:a/b", "libvirt:system:a/b", "docker:x"].map(hostOf), [
		"box",
		"box",
		"",
		"",
	]);
});

it("reaches only added machines, and copies into a remote container by way of the machine", async () => {
	const { run, calls } = player();
	assert.equal(await findTarget(run, [], "box/docker:web"), undefined);
	assert.equal(calls.length, 0);
	const web = (await findTarget(run, ["box"], "box/docker:web")) as Target;
	await copy(run, web, undefined, "put", "/here/app.tar", "/srv/app.tar");
	const done = calls.slice(-4);
	assert.match(done[0]!, /^scp .* -- \/here\/app\.tar box:\/tmp\/x1\/item$/);
	assert.match(done[2]!, /'docker' 'cp' '--' '\/tmp\/x1\/app\.tar' 'web:\/srv\/app\.tar'/);
	assert.match(done[3]!, /'rm' '-rf' '--' '\/tmp\/x1'/);
	await act(run, web, "stop");
	assert.match(calls.at(-1)!, /^ssh .* -- box sh -s \{ 'docker' 'stop' '--' 'web'/);
});

it("runs on a machine as written, never stops it, and jumps through it to its VMs", async () => {
	const { run, calls } = player();
	const mac = (await findTarget(run, ["mac"], "ssh:mac")) as Target;
	await execIn(run, mac, undefined, "sw_vers | head -1", 5);
	assert.match(calls.at(-1)!, /-- mac sw_vers \| head -1$/);
	await assert.rejects(act(run, mac, "kill"), /can't be started or stopped/);
	await screen(run, mac, "/here/shot");
	assert.ok(calls.some((call) => call.includes("tmux -L gui run-shell 'screencapture -x /tmp/x1/screen.png'")));
	const vm: Target = { ...mac, provider: "libvirt", name: "win", group: "system", host: "box" };
	await execIn(run, vm, { user: "u", key: "/k", host: "10.0.0.5" }, "ver", 5);
	assert.match(calls.at(-1)!, /-J box -- u@10\.0\.0\.5 ver$/);
});

it("suggests the SSH config's machines, not its patterns", () => {
	assert.deepEqual(sshNames("Host *\n  User x\nHost prometheus 192.168.1.9\nhost mac-test\nHost *.lan"), [
		"mac-test",
		"prometheus",
	]);
});

it("keeps no page waiting on a slow machine, asks again behind the answer, and waits after a change", async () => {
	let release = () => {};
	let gate = new Promise<void>((done) => {
		release = done;
	});
	let asked = 0;
	const run: Run = async (command, args, _seconds, input) => {
		if (command !== "ssh") return { code: null, stdout: "", stderr: "" };
		if (`${args.at(-1)} ${input}`.includes("'uname'")) {
			asked++;
			await gate;
			return { code: 0, stdout: "Linux", stderr: "" };
		}
		return { code: 127, stdout: "", stderr: "" };
	};
	let now = 1;
	const machines = remembering(run, { now: () => now, patience: 5 });
	assert.deepEqual((await machines.look(["slow"])).connecting, ["slow"]);
	release();
	const heard = await machines.look(["slow"]);
	assert.deepEqual([heard.connecting, heard.targets.length, asked], [[], 1, 1]);
	// Old news is answered at once while the machine is asked again.
	gate = new Promise((done) => {
		release = done;
	});
	now += 60_000;
	assert.equal((await machines.look(["slow"])).targets.length, 1);
	assert.equal(asked, 2);
	release();
	// After a change the answer waits for what is new.
	machines.changed("slow");
	await machines.look(["slow"]);
	assert.equal(asked, 3);
});

it("fetches nothing from another machine that holds a link, and stages under a name that leads nowhere", async () => {
	const calls: string[] = [];
	const run: Run = async (command, args, _seconds, input) => {
		const line = [command, ...args, input ?? ""].join(" ");
		calls.push(line);
		const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
		if (line.includes("'mktemp'")) return ok("/tmp/x1\n");
		return ok(line.includes("'find'") ? "/tmp/x1/item\n" : "");
	};
	const web = { provider: "docker", name: "web", host: "box" } as Target;
	await assert.rejects(copy(run, web, undefined, "get", "/here/out", "/a/dir"), /symbolic links/);
	assert.ok(!calls.some((call) => call.startsWith("scp")));
});

it("keeps a file's own name on the way through another machine, giving scp only a fixed one", async () => {
	const { run, calls } = player();
	const web = (await findTarget(run, ["box"], "box/docker:web")) as Target;
	await copy(run, web, undefined, "put", "/here/My File (ä).env", "/srv/");
	const done = calls.join("\n");
	assert.match(done, /^scp .* box:\/tmp\/x1\/item$/m);
	assert.ok(done.includes("'mv' '--' '/tmp/x1/item' '/tmp/x1/My File (ä).env'"));
	assert.ok(done.includes("'docker' 'cp' '--' '/tmp/x1/My File (ä).env' 'web:/srv/'"));
	await assert.rejects(copy(run, web, undefined, "get", "/here/out", "/a/.."), /names no file/);
});
