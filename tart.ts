// macOS and Linux VMs run by Tart on an Apple Silicon Mac. Tart has no snapshots: a stopped copy named
// `<vm>.snap.<name>` is one. Every `run` here already reaches the machine the VMs are on.
import type { Action, Ran, Run, Target } from "./providers.ts";

const SNAPSHOT = ".snap.";

/** Homebrew's folder is not on the path of a command sent over SSH. */
const PATHS = 'PATH="$PATH:/opt/homebrew/bin"; command -v tart >/dev/null || exit 127; ';

async function script(run: Run, body: string, args: string[], seconds?: number): Promise<Ran> {
	const ran = await run("sh", ["-c", PATHS + body, "sh", ...args], seconds);
	return ran.code === 127 ? { ...ran, code: null } : ran;
}

async function tart(run: Run, args: string[], seconds?: number): Promise<string> {
	const ran = await script(run, 'exec tart "$@"', args, seconds);
	if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n")[0]?.slice(0, 300) || "Tart failed");
	return ran.stdout;
}

interface Listed {
	Name: string;
	State: string;
}

async function list(run: Run): Promise<Listed[]> {
	const out = await tart(run, ["list", "--source", "local", "--format", "json"]);
	return JSON.parse(out.trim() || "[]");
}

export async function tartTargets(run: Run): Promise<{ targets: Target[]; error?: string }> {
	const installed = await script(run, "true", []);
	if (installed.code !== 0) return { targets: [] };
	try {
		const vms = (await list(run)).filter((vm) => !vm.Name.includes(SNAPSHOT) && !vm.Name.startsWith("-"));
		const targets = vms.map(
			(vm): Target => ({
				id: `tart:${vm.Name}`,
				provider: "tart",
				name: vm.Name,
				state: vm.State === "running" ? "running" : vm.State === "stopped" ? "off" : "paused",
				detail: "",
				group: "",
				made: false,
				host: "",
			}),
		);
		return { targets };
	} catch (error) {
		return { targets: [], error: (error as Error).message };
	}
}

/** Left running on the Mac, which is kept awake for it; a start that fails says why within a few seconds. */
const START =
	'log=$(mktemp -t test-machines-tart.XXXXXX); nohup caffeinate -i tart run --no-graphics --no-audio "$1" >"$log" 2>&1 </dev/null & ' +
	'pid=$!; sleep 4; kill -0 $pid 2>/dev/null || { tail -n 3 "$log" >&2; exit 1; }';

export async function tartAct(run: Run, name: string, action: Action): Promise<void> {
	if (action !== "start") {
		await tart(run, ["stop", name, "--timeout", action === "kill" ? "0" : "60"], 90);
		return;
	}
	const ran = await script(run, START, [name]);
	if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n").at(-1)?.slice(0, 300) || "it did not start");
}

export async function tartAddress(run: Run, name: string): Promise<string> {
	const address = (await tart(run, ["ip", name, "--wait", "60"], 90)).trim();
	if (!/^[\d.]+$/.test(address)) throw new Error("it has no address yet");
	return address;
}

export async function tartSnapshots(run: Run, name: string): Promise<string[]> {
	const prefix = name + SNAPSHOT;
	return (await list(run)).flatMap((vm) => (vm.Name.startsWith(prefix) ? [vm.Name.slice(prefix.length)] : []));
}

export async function tartSnapshot(run: Run, name: string, snapshot: string, verb: "create" | "revert"): Promise<void> {
	const state = (await list(run)).find((vm) => vm.Name === name)?.State;
	if (state !== "stopped") throw new Error("shut it down first: Tart copies and replaces only a stopped VM");
	const copy = `${name}${SNAPSHOT}${snapshot}`;
	if (verb === "create") {
		await tart(run, ["clone", name, copy], 600);
		return;
	}
	if (!(await tartSnapshots(run, name)).includes(snapshot)) throw new Error(`it has no snapshot ${snapshot}`);
	// The copy is made before the VM goes: a failure on the way leaves one of the two.
	const fresh = `${name}.reverting`;
	await tart(run, ["clone", copy, fresh], 600);
	await tart(run, ["delete", name]);
	await tart(run, ["rename", fresh, name]);
}
