// What people and agents decided about targets, in one file: which are enabled, who claimed one, how to get into a
// VM, where an agent may revert, and which images disposable containers are made from.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Guest } from "./providers.ts";

export interface State {
	enabled: string[];
	/** By target: the session holding it. */
	claims: Record<string, string>;
	/** Local libvirt target id to the snapshot an owner chose for automatic resets. */
	baselines: Record<string, string>;
	/** Only a successful claim of this baseline can be resumed. */
	lastClaims: Record<string, { session: string; baseline: string }>;
	guests: Record<string, Guest>;
	/** Targets a person lets agents revert to a snapshot. */
	revertable: string[];
	images: string[];
	/** Other machines, by their SSH names. */
	hosts: string[];
	/** Targets a person doesn't want to see: off the page, unknown to agents. */
	hidden: string[];
	/** The disposable containers this Pi made: the only ones it removes. A label alone could be anyone's. */
	made: string[];
	/** By target: when agents should use it, in a person's words. */
	notes: Record<string, string>;
}

export type Store = ReturnType<typeof openStore>;

export function openStore(folder: string) {
	const file = join(folder, "state.json");
	let writing: Promise<unknown> = Promise.resolve();
	async function json(path: string): Promise<unknown> {
		try {
			return JSON.parse(await readFile(path, "utf8"));
		} catch (error) {
			// Only a missing file is empty: any other failure must not be written over.
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw error;
		}
	}
	async function read(): Promise<State> {
		const empty: State = {
			enabled: [],
			claims: {},
			baselines: {},
			lastClaims: {},
			guests: {},
			revertable: [],
			images: [],
			hosts: [],
			hidden: [],
			made: [],
			notes: {},
		};
		const saved = (await json(file)) as Partial<State> | undefined;
		if (saved !== undefined) return { ...empty, ...saved };
		// The first version kept the enabled targets alone.
		const enabled = (await json(join(folder, "enabled.json"))) as string[] | undefined;
		return { ...empty, enabled: enabled ?? [] };
	}
	return {
		read,
		/** Reserve a target across a slow restore without publishing a claim or blocking unrelated writes. */
		preparing: new Set<string>(),
		/** Changes the state, one change at a time; a `change` that throws writes nothing. */
		update<T>(change: (state: State) => T): Promise<T> {
			const next = writing
				.catch(() => {})
				.then(async () => {
					const state = await read();
					const result = change(state);
					await mkdir(dirname(file), { recursive: true });
					await writeFile(`${file}.tmp`, JSON.stringify(state, null, "\t"), { mode: 0o600 });
					await rename(`${file}.tmp`, file);
					return result;
				});
			writing = next;
			return next;
		},
	};
}

/** A target as this Pi may treat it: made only when its label and this Pi's record agree. */
export const owned = <T extends { id: string; made: boolean }>(target: T, state: State): T => ({
	...target,
	made: target.made && state.made.includes(target.id),
});

/** Puts `value` in or takes it out of a list kept sorted. */
export function toggled(list: string[], value: string, on: boolean): string[] {
	const rest = list.filter((item) => item !== value);
	return on ? [...rest, value].sort() : rest;
}
