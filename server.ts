// The targets on the server, found afresh at each call: what owners decide on the page, and what agents ask for.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { allow, constant, contribute, defineFacet, deny, forbidden, invalid } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, Http, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { agentsHoldWork } from "@earendil-works/pi-roam/v1/server/control";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { agentTargets } from "./agent.ts";
import { AgentTargets, SWITCHES, Targets, ToolsKind } from "./contract.ts";
import { HOST_NAME, hostOf, remembering, sshNames } from "./hosts.ts";
import { imageTags, localImages, searchImages } from "./images.ts";
import { messages } from "./messages.ts";
import { testMachinesPlugin } from "./plugin.ts";
import { act, removeContainer, run } from "./providers.ts";
import { bridge, tickets, upstreamOf, vncCheck } from "./screen.ts";
import { openStore, owned, type Store, toggled } from "./store.ts";

const Switches = testMachinesPlugin.thingValue(ToolsKind, "switches", switchesValue(SWITCHES));

/** A failure in the words of the tool that failed, as the page and the agent read it. */
function refusal(error: unknown) {
	const why = (error as Error).message;
	return invalid("args", `test-machines: ${why}`, { message: messages.message("failed", why) });
}

const SCREEN = testMachinesPlugin.route("screen");

/** A name ssh and the engines can't take for an option. */
const SAFE = /^[\w@.][\w@./:-]*$/;

export default defineFacet((host) => {
	serveToolSwitches(host, ToolsKind, SWITCHES, Switches);
	let opened: Store | undefined;
	const storeIn = (stateDir: string) => {
		opened ??= openStore(join(stateDir, "test-machines"));
		return opened;
	};

	// Only an owner is handed a ticket, by `screen` below; the socket takes nothing else.
	const screens = tickets();
	// The page asks every few seconds: what other machines answered is shared and renewed behind the answers.
	const machines = remembering(run);
	const vncAnswers = vncCheck();
	contribute(host, testMachinesPlugin.id("screen"), (self) => {
		self.contribute(Http, {
			sockets: {
				[`${SCREEN}/:ticket`]: (socket, request) => {
					const upstream = screens.take(request.params.ticket ?? "");
					if (upstream === undefined) socket.close(1008, "ask for the screen again");
					else bridge(socket, upstream);
				},
			},
		});
	});

	host.serve(
		Targets,
		(_params, _principal, _admitted, self) => {
			const store = storeIn(self.registry(ServerRuntime).value.stateDir);
			const signIns = self.get(SignIns, {});
			async function list() {
				const state = await store.read();
				const [{ targets, problems, connecting }, config] = await Promise.all([
					machines.look(state.hosts),
					readFile(join(homedir(), ".ssh", "config"), "utf8").catch(() => ""),
				]);
				const unready = targets.some((target) => target.provider === "host") && !(await vncAnswers());
				return {
					hosts: state.hosts,
					connecting,
					sshNames: sshNames(config),
					targets: targets.map((target) => ({
						...owned(target, state),
						enabled: state.enabled.includes(target.id),
						hidden: state.hidden.includes(target.id),
						claimed: state.claims[target.id] !== undefined,
						revertable: state.revertable.includes(target.id),
						guest: state.guests[target.id] === undefined ? null : { password: "", ...state.guests[target.id]! },
						note: state.notes[target.id] ?? "",
						needsSetup: unready && target.provider === "host",
					})),
					images: state.images,
					problems,
				};
			}
			async function find(id: string) {
				const target = (await list()).targets.find((found) => found.id === id);
				if (target === undefined) {
					throw invalid("args", `test-machines: ${id} was not found`, { message: messages.message("gone") });
				}
				return target;
			}
			return {
				list,
				enable: async ({ id, enabled }) => {
					await store.update((state) => {
						if (enabled && state.hidden.includes(id)) return;
						state.enabled = toggled(state.enabled, id, enabled);
						if (enabled) return;
						delete state.claims[id];
						delete state.lastClaims[id];
						// Enabled again, it starts without what was allowed before.
						state.revertable = toggled(state.revertable, id, false);
					});
					return list();
				},
				act: async ({ id, action }) => {
					const target = await find(id);
					if (!target.enabled) {
						throw invalid("args", `test-machines: ${id} is not enabled`, {
							message: messages.message("notEnabled"),
						});
					}
					await act(run, target, action).catch((error) => {
						throw refusal(error);
					});
					machines.changed(target.host);
					return list();
				},
				unclaim: async ({ id }) => {
					const target = await find(id);
					if (target.made) {
						await removeContainer(run, target).catch((error) => {
							throw refusal(error);
						});
					}
					await store.update((state) => {
						delete state.claims[id];
						delete state.lastClaims[id];
						if (!target.made) return;
						state.enabled = toggled(state.enabled, id, false);
						state.made = toggled(state.made, id, false);
					});
					machines.changed(target.host);
					return list();
				},
				revertable: async ({ id, allowed }) => {
					await store.update((state) => {
						state.revertable = toggled(state.revertable, id, allowed);
						if (!allowed) delete state.lastClaims[id];
					});
					return list();
				},
				note: async ({ id, note }) => {
					await store.update((state) => {
						if (note.trim() === "") delete state.notes[id];
						else state.notes[id] = note.trim();
					});
					return list();
				},
				guest: async ({ id, user, key, host: address, password }) => {
					const full = (path: string) => (/^~[/\\]/.test(path) ? join(homedir(), path.slice(2)) : path);
					const file = full(key);
					const secret = full(password);
					if (secret !== "" && !isAbsolute(secret)) {
						throw invalid("args", "test-machines: not a password file", {
							message: messages.message("badGuest"),
						});
					}
					if (user !== "" && (!SAFE.test(user) || !isAbsolute(file) || (address !== "" && !SAFE.test(address)))) {
						throw invalid("args", "test-machines: not a user, key file or host", {
							message: messages.message("badGuest"),
						});
					}
					await store.update((state) => {
						if (user === "") delete state.guests[id];
						else
							state.guests[id] = {
								user,
								key: file,
								host: address,
								...(secret === "" ? {} : { password: secret }),
							};
					});
					return list();
				},
				hide: async ({ ids, hidden }) => {
					// Only this plugin can remove its disposable containers: hidden, one would be left running unseen.
					const made = new Set((await list()).targets.flatMap((target) => (target.made ? [target.id] : [])));
					await store.update((state) => {
						for (const id of ids) {
							if (hidden && made.has(id)) continue;
							state.hidden = toggled(state.hidden, id, hidden);
							if (!hidden) continue;
							// Nothing stays allowed on what nobody sees.
							state.enabled = toggled(state.enabled, id, false);
							state.revertable = toggled(state.revertable, id, false);
							delete state.claims[id];
							delete state.lastClaims[id];
						}
					});
					return list();
				},
				screen: async ({ id }, ctx) => {
					const target = await find(id);
					if (!target.enabled || target.state !== "running") {
						throw invalid("args", `test-machines: ${id} is not on and enabled`, {
							message: messages.message("notEnabled"),
						});
					}
					const upstream = await upstreamOf(run, target).catch((error) => {
						throw refusal(error);
					});
					const signedIn = ctx.principal;
					if (signedIn?.kind !== "person" || signedIn.signIn === undefined) {
						throw forbidden("test-machines: the screen needs a signed-in person", {
							message: messages.message("noWork"),
						});
					}
					const path = `${SCREEN}/${screens.issue(upstream)}`;
					return signIns.urlToken({ signIn: signedIn.signIn, path }, ctx);
				},
				host: async ({ name, added }) => {
					if (!HOST_NAME.test(name)) {
						throw invalid("args", "test-machines: not an SSH name", { message: messages.message("badHost") });
					}
					await store.update((state) => {
						state.hosts = toggled(state.hosts, name, added);
						if (added) return;
						// Nothing stays allowed on a machine that was removed: added again, it starts view only.
						const elsewhere = (id: string) => hostOf(id) !== name;
						state.enabled = state.enabled.filter(elsewhere);
						state.revertable = state.revertable.filter(elsewhere);
						state.hidden = state.hidden.filter(elsewhere);
						for (const id of Object.keys(state.claims)) if (!elsewhere(id)) delete state.claims[id];
						for (const id of Object.keys(state.notes)) if (!elsewhere(id)) delete state.notes[id];
						for (const id of Object.keys(state.guests)) if (!elsewhere(id)) delete state.guests[id];
					});
					return list();
				},
				search: async ({ query }) => {
					try {
						const [local, found] = await Promise.all([
							localImages(run),
							query.trim() === "" ? [] : searchImages(run, query.trim()),
						]);
						return { local, found };
					} catch (error) {
						throw refusal(error);
					}
				},
				tags: ({ name, filter }) =>
					imageTags(name, filter).catch((error) => {
						throw refusal(error);
					}),
				image: async ({ image, allowed }) => {
					if (!SAFE.test(image)) {
						throw invalid("args", "test-machines: not an image name", { message: messages.message("badImage") });
					}
					await store.update((state) => {
						state.images = toggled(state.images, image, allowed);
					});
					return list();
				},
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		AgentTargets,
		(_params, _principal, { session }, self) => {
			const store = storeIn(self.registry(ServerRuntime).value.stateDir);
			const targets = agentTargets({ run, store, session });
			// Machines of this device, and its files for put and get: the power of a shell here, asked at every call.
			const may = async <T>(ctx: Parameters<typeof agentsHoldWork>[1], call: () => Promise<T>): Promise<T> => {
				if (!(await agentsHoldWork(session, ctx))) {
					throw forbidden("test-machines: this needs Work on This device for this session's agents", {
						message: messages.message("noWork"),
					});
				}
				return call().catch((error) => {
					throw refusal(error);
				});
			};
			return {
				list: (_args, ctx) => may(ctx, () => targets.list()),
				claim: ({ id }, ctx) => may(ctx, () => targets.claim(id)),
				unclaim: ({ id }, ctx) => may(ctx, () => targets.release(id)),
				up: ({ id }, ctx) => may(ctx, () => targets.up(id)),
				down: ({ id, force }, ctx) => may(ctx, () => targets.down(id, force)),
				run: ({ id, command, seconds, logon }, ctx) => may(ctx, () => targets.run(id, command, seconds, logon)),
				copy: ({ id, direction, local, remote }, ctx) => may(ctx, () => targets.copy(id, direction, local, remote)),
				screenshot: ({ id }, ctx) => may(ctx, () => targets.screenshot(id)),
				snapshots: ({ id }, ctx) => may(ctx, () => targets.snapshots(id)),
				takeSnapshot: ({ id, name }, ctx) => may(ctx, () => targets.snapshot(id, name)),
				revertSnapshot: ({ id, name }, ctx) => may(ctx, () => targets.revert(id, name)),
				createContainer: ({ image, engine }, ctx) => may(ctx, () => targets.create(image, engine)),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("test-machines: a session's agents only"),
				),
		},
	);
});
