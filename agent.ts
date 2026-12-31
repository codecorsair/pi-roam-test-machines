// What a session's agents may do with targets. The rule: a person enables a target, a session claims it, and only
// the holder changes or enters it.
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { discoverAll, findTarget } from "./hosts.ts";
import { toPng } from "./png.ts";
import type { Run, Target } from "./providers.ts";
import * as providers from "./providers.ts";
import { owned, type State, type Store } from "./store.ts";

/** A refusal or failure in words an agent can act on. */
export class Refused extends Error {}

/** The most of each output stream an agent is given: its end. */
const OUTPUT = 30_000;

export interface Options {
	run: Run;
	store: Store;
	session: string;
	/** Waits between looks at a booting or stopping VM. */
	pause?: () => Promise<void>;
}

export function agentTargets({ run, store, session, pause = () => sleep(5000) }: Options) {
	async function find(id: string): Promise<Target> {
		const state = await store.read();
		// What a person hid is, to an agent, not there.
		const target = state.hidden.includes(id) ? undefined : await findTarget(run, state.hosts, id);
		if (target === undefined) throw new Refused(`${id} was not found; list shows what there is`);
		return owned(target, state);
	}

	/** The target `id`, only while this session holds its claim and a person still has it enabled. */
	async function held(id: string) {
		const target = await find(id);
		const state = await store.read();
		if (!state.enabled.includes(id)) throw new Refused(`${id} is view only: a person has to enable it`);
		if (state.claims[id] !== session) throw new Refused(`claim ${id} first`);
		return { target, state, guest: state.guests[id] };
	}

	/** Looks again until `ready` answers true, at most `tries` times. */
	async function waitFor(tries: number, what: string, ready: () => Promise<boolean>) {
		for (let left = tries; left > 0; left--) {
			if (await ready()) return;
			await pause();
		}
		throw new Refused(what);
	}

	return {
		async list() {
			const state = await store.read();
			const { targets, problems } = await discoverAll(run, state.hosts);
			return {
				targets: targets
					.filter(({ id }) => !state.hidden.includes(id))
					.map(({ id, state: power, detail }) => ({
						id,
						state: power,
						detail,
						note: state.notes[id] ?? "",
						enabled: state.enabled.includes(id),
						claim: state.claims[id] === undefined ? "free" : state.claims[id] === session ? "yours" : "taken",
					})),
				images: state.images,
				problems: problems.map((found) => [found.host, found.provider, found.message].filter(Boolean).join(": ")),
			};
		},

		async claim(id: string) {
			const target = await find(id);
			if (store.preparing.has(id)) throw new Refused(`${id} is being prepared; try again shortly`);
			store.preparing.add(id);
			try {
				const result = await store.update((state) => {
					const baseline = claimPolicy(state, target, session);
					if (state.claims[id] === session) return { note: "" };
					const last = state.lastClaims[id];
					if (baseline !== undefined) {
						if (last?.session !== session || last.baseline !== baseline) {
							if (target.state !== "off") throw new Refused(`Have ${id} shut down before restoring ${baseline}`);
							return { baseline };
						}
						state.claims[id] = session;
						return {
							note: `Resuming this session's VM. Revert to ${baseline} for a fresh start. Shut down before release.`,
						};
					}
					delete state.lastClaims[id];
					state.claims[id] = session;
					const note =
						target.state === "running"
							? "It was already running: something outside this plugin may be using it. Look before you change it."
							: "";
					return { note };
				});
				if (result.baseline === undefined) return { id, state: target.state, note: result.note };
				const baseline = result.baseline;
				await providers.requireShutOff(run, target);
				// A power check can refuse without losing work. Once a restore starts, even a crash must invalidate resume.
				await store.update((state) => {
					if (claimPolicy(state, target, session) !== baseline) throw new Refused(`Baseline changed for ${id}`);
					delete state.lastClaims[id];
				});
				await providers.snapshot(run, target, baseline, "revert");
				const restored = await find(id);
				await store.update((state) => {
					if (claimPolicy(state, restored, session) !== baseline) throw new Refused(`Baseline changed for ${id}`);
					state.claims[id] = session;
					state.lastClaims[id] = { session, baseline };
				});
				return { id, state: restored.state, note: `Restored ${baseline}. Shut down before release.` };
			} finally {
				store.preparing.delete(id);
			}
		},

		async release(id: string) {
			const { target } = await held(id);
			if (target.made) await providers.removeContainer(run, target);
			await store.update((state) => {
				if (state.claims[id] !== session) throw new Refused(`claim ${id} first`);
				delete state.claims[id];
				if (!target.made) return;
				state.enabled = state.enabled.filter((item) => item !== id);
				state.made = state.made.filter((item) => item !== id);
			});
			return { id, removed: target.made };
		},

		/** Starts it, and with guest access waits until commands run in it. */
		async up(id: string) {
			const { target, guest } = await held(id);
			if (target.provider === "ssh" || target.provider === "host") {
				return { id, ready: target.state === "running" };
			}
			if (target.state !== "running") await providers.act(run, target, "start");
			if (!providers.isVm(target) || guest === undefined) {
				return { id, ready: !providers.isVm(target) };
			}
			await waitFor(60, `${id} started but did not answer over SSH in five minutes`, async () => {
				const probe = await providers.execIn(run, target, guest, "exit 0", 15).catch(() => undefined);
				return probe?.code === 0;
			});
			return { id, ready: true };
		},

		async down(id: string, force: boolean) {
			const { target } = await held(id);
			if (target.state === "off") return { id, state: "off" };
			await providers.act(run, target, force ? "kill" : "stop");
			await waitFor(36, `${id} is still on after three minutes; force turns it off`, async () => {
				return (await find(id)).state === "off";
			});
			return { id, state: "off" };
		},

		async run(id: string, command: string, seconds: number, logon = false) {
			const { target, guest } = await held(id);
			const exec = logon ? providers.logonIn : providers.execIn;
			const ran = await exec(run, target, guest, command, seconds);
			if (ran.code === null) throw new Refused("a program it needs is not installed");
			return { code: ran.code, stdout: ran.stdout.slice(-OUTPUT), stderr: ran.stderr.slice(-OUTPUT) };
		},

		async copy(id: string, direction: "put" | "get", local: string, remote: string) {
			if (!isAbsolute(local)) throw new Refused("local must be a full path");
			const { target, guest } = await held(id);
			await providers.copy(run, target, guest, direction, local, remote);
			return { id };
		},

		async screenshot(id: string) {
			const { target, guest } = await held(id);
			const folder = await mkdtemp(join(tmpdir(), "test-machines-screen-"));
			try {
				const file = join(folder, "screen");
				await providers.screen(run, target, file, guest);
				return toPng(await readFile(file)).toString("base64");
			} finally {
				await rm(folder, { recursive: true, force: true });
			}
		},

		async snapshots(id: string) {
			const { target } = await held(id);
			return { snapshots: await providers.snapshots(run, target) };
		},

		async snapshot(id: string, name: string) {
			const { target, state } = await held(id);
			if (state.baselines[id] === name) throw new Refused(`${name} is reserved for the baseline`);
			await providers.snapshot(run, target, named(name), "create");
			return { id };
		},

		async revert(id: string, name: string) {
			const { target, state } = await held(id);
			if (!state.revertable.includes(id)) {
				throw new Refused(`reverting ${id} discards work: a person has to allow it in the Test Machines app`);
			}
			await providers.snapshot(run, target, named(name), "revert");
			return { id };
		},

		async create(image: string, engine: "docker" | "podman" | "incus") {
			if (!(await store.read()).images.includes(image)) {
				throw new Refused(`${image} is not an allowed image: a person adds it in the Test Machines app`);
			}
			const name = `test-machines-${randomBytes(4).toString("hex")}`;
			const id = `${engine}:${name}`;
			// Recorded first: whatever happens to this call, a person can still remove it.
			await store.update((state) => {
				state.made.push(id);
				state.enabled.push(id);
				state.claims[id] = session;
			});
			try {
				await providers.createContainer(run, engine, name, image, session);
			} catch (error) {
				// Still perhaps there: it stays this session's, to be released.
				if ((error as { leftover?: boolean }).leftover) {
					throw new Refused(`${(error as Error).message}; release ${id} to remove what is left`);
				}
				await store.update((state) => {
					state.made = state.made.filter((item) => item !== id);
					state.enabled = state.enabled.filter((item) => item !== id);
					delete state.claims[id];
				});
				throw error;
			}
			return { id };
		},
	};
}

/** Check the owner's permissions both before a restore and before publishing the claim. */
function claimPolicy(state: State, target: Target, session: string) {
	const { id } = target;
	if (state.hidden.includes(id) || !state.enabled.includes(id))
		throw new Refused(`${id} is view only: a person has to enable it`);
	const holder = state.claims[id];
	if (holder !== undefined && holder !== session) throw new Refused(`another session holds ${id}`);
	const baseline = state.baselines[id];
	if (holder === session || baseline === undefined) return;
	if (target.provider !== "libvirt" || target.host !== "")
		throw new Refused("Only local libvirt VMs support baselines");
	if (!state.revertable.includes(id)) throw new Refused(`A person has to allow reverting ${id} before claiming it`);
	return named(baseline);
}

function named(name: string): string {
	if (!/^[\w][\w.-]{0,63}$/.test(name)) throw new Refused("a snapshot's name is letters, digits, dots and dashes");
	return name;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
