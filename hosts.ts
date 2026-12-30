// The other machines a person added, by the names their SSH setup gives them: each a target of its own, and a place
// VMs and containers are found, with ids that start with its name.
import { hostname } from "node:os";
import { discover, on, type Problem, type Run, type Target, thisDevice } from "./providers.ts";

export interface Found {
	targets: Target[];
	problems: (Problem & { host: string })[];
}

/** A name ssh can't take for an option. */
export const HOST_NAME = /^[\w][\w.@-]{0,254}$/;

/** The host a target's id names; empty: this device. */
export function hostOf(id: string): string {
	if (id.startsWith("ssh:")) return id.slice(4);
	const slash = id.indexOf("/");
	const colon = id.indexOf(":");
	return slash !== -1 && slash < colon ? id.slice(0, slash) : "";
}

async function reach(run: Run, host: string): Promise<Found> {
	const answer = await on(run, host)("uname", ["-sm"]);
	const online = answer.code === 0;
	const system = online ? answer.stdout.trim() : answer.stderr.trim().split("\n")[0]?.slice(0, 300) || "offline";
	const itself: Target = {
		id: `ssh:${host}`,
		provider: "ssh",
		name: host,
		state: online ? "running" : "off",
		detail: system,
		group: "",
		made: false,
		host,
	};
	// An offline machine is asked nothing more: each tool would wait out its own timeout.
	if (!online) return { targets: [itself], problems: [] };
	const { targets, problems } = await discover(on(run, host));
	return {
		targets: [itself, ...targets.map((target) => ({ ...target, id: `${host}/${target.id}`, host }))],
		problems: problems.map((problem) => ({ ...problem, host })),
	};
}

/** This device and what is on it. */
async function here(run: Run) {
	const { targets, problems } = await discover(run);
	return { targets: [...thisDevice(process.platform, hostname()), ...targets], problems };
}

/** What is on this device and on `hosts`. */
export async function discoverAll(run: Run, hosts: string[]): Promise<Found> {
	const [local, ...remote] = await Promise.all([here(run), ...hosts.map((host) => reach(run, host))]);
	const problems = local.problems.map((problem) => ({ ...problem, host: "" }));
	return {
		targets: [local.targets, ...remote.map((found) => found.targets)].flat(),
		problems: [problems, ...remote.map((found) => found.problems)].flat(),
	};
}

/** How long what a machine answered is good for. */
const FRESH_MS = 15_000;
/** How long the page is kept waiting for a machine not heard from yet. */
const PATIENCE_MS = 800;

interface Memory {
	found?: Found;
	at: number;
	asking?: Promise<void>;
	/** Counts what was done there; `heard` is the count the last answer was asked at. */
	changes: number;
	heard: number;
}

/**
 * `discoverAll` for a page that asks every few seconds: each machine is remembered on its own and asked again behind
 * the answer, so a slow one holds up neither the others nor the page. Those not heard from yet are `connecting`.
 */
export function remembering(run: Run, { now = Date.now, patience = PATIENCE_MS } = {}) {
	const memories = new Map<string, Memory>();
	function ask(host: string, memory: Memory): Promise<void> {
		const changes = memory.changes;
		memory.asking ??= reach(run, host)
			.then((found) => {
				memory.found = found;
				memory.at = now();
				memory.heard = changes;
			})
			.finally(() => {
				memory.asking = undefined;
			});
		return memory.asking;
	}
	async function one(host: string): Promise<Found | undefined> {
		const memory = memories.get(host) ?? { at: 0, changes: 0, heard: 0 };
		memories.set(host, memory);
		if (memory.found === undefined) {
			const late = new Promise<void>((done) => setTimeout(done, patience).unref());
			await Promise.race([ask(host, memory), late]);
		} else if (memory.heard < memory.changes) {
			// What was being asked before the change doesn't know of it.
			await memory.asking;
			await ask(host, memory);
		} else if (now() - memory.at >= FRESH_MS) {
			ask(host, memory).catch(() => {});
		}
		return memory.found;
	}
	return {
		async look(hosts: string[]): Promise<Found & { connecting: string[] }> {
			for (const host of memories.keys()) if (!hosts.includes(host)) memories.delete(host);
			const [local, ...remote] = await Promise.all([here(run), ...hosts.map(one)]);
			const heard = remote.filter((found) => found !== undefined);
			const problems = local.problems.map((problem) => ({ ...problem, host: "" }));
			return {
				targets: [local.targets, ...heard.map((found) => found.targets)].flat(),
				problems: [problems, ...heard.map((found) => found.problems)].flat(),
				connecting: hosts.filter((_host, at) => remote[at] === undefined),
			};
		},
		changed(host: string) {
			const memory = memories.get(host);
			if (memory !== undefined) memory.changes++;
		},
	};
}

/** What has the target `id`, asking only the machine it is on, and only one a person added. */
export async function findTarget(run: Run, hosts: string[], id: string): Promise<Target | undefined> {
	const host = hostOf(id);
	if (host !== "" && !hosts.includes(host)) return undefined;
	const found = host === "" ? await here(run) : await reach(run, host);
	return found.targets.find((target) => target.id === id);
}

/** The first name of each `Host` line of an SSH config that stands for one machine. */
export function sshNames(config: string): string[] {
	const names = config.split("\n").flatMap((line) => {
		const found = /^\s*Host\s+(\S+)/i.exec(line)?.[1];
		return found !== undefined && HOST_NAME.test(found) ? [found] : [];
	});
	return [...new Set(names)].sort();
}
