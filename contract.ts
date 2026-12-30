// What the page asks the server: the targets found on this machine, and to enable, start or stop one. Owners only.
import { arr, bool, int, method, nullable, obj, oneOf, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { testMachinesPlugin } from "./plugin.ts";

export const MachinesApp = testMachinesPlugin.app("machines");

const Id = str({ min: 1, max: 300 });
const Listing = obj({
	targets: arr(
		obj({
			id: Id,
			provider: oneOf("libvirt", "tart", "docker", "podman", "incus", "ssh", "host"),
			name: str(),
			state: oneOf("running", "off", "paused", "other"),
			detail: str(),
			group: str(),
			made: bool(),
			host: str(),
			enabled: bool(),
			hidden: bool(),
			claimed: bool(),
			revertable: bool(),
			guest: nullable(obj({ user: str(), key: str(), host: str(), password: str() })),
			note: str(),
			/** This device only: no VNC server answers, so there is no screen to show yet. */
			needsSetup: bool(),
		}),
	),
	images: arr(str()),
	hosts: arr(str()),
	/** Added machines not heard from yet. */
	connecting: arr(str()),
	/** Names in this device's SSH config, to choose a machine from. */
	sshNames: arr(str()),
	problems: arr(
		obj({
			provider: oneOf("libvirt", "tart", "docker", "podman", "incus", "ssh", "host"),
			message: str(),
			host: str(),
		}),
	),
});

export const Targets = testMachinesPlugin.remote("targets", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		list: method(obj({}), Listing),
		enable: method(obj({ id: Id, enabled: bool() }), Listing),
		act: method(obj({ id: Id, action: oneOf("start", "stop", "kill") }), Listing),
		/** Takes a claim away from its session, removing a disposable container. */
		unclaim: method(obj({ id: Id }), Listing),
		revertable: method(obj({ id: Id, allowed: bool() }), Listing),
		guest: method(
			obj({
				id: Id,
				user: str({ max: 64 }),
				key: str({ max: 500 }),
				host: str({ max: 255 }),
				password: str({ max: 500 }),
			}),
			Listing,
		),
		/** When agents should use a target, in a person's words; empty takes it away. */
		note: method(obj({ id: Id, note: str({ max: 500 }) }), Listing),
		image: method(obj({ image: str({ min: 1, max: 300 }), allowed: bool() }), Listing),
		/** A one-use address of the socket showing a target's screen. */
		screen: method(obj({ id: Id }), obj({ url: str() })),
		/** Takes targets off the page and from agents, or brings them back view only. */
		hide: method(obj({ ids: arr(Id, { min: 1, max: 1000 }), hidden: bool() }), Listing),
		/** Adds or removes another machine by its SSH name. */
		host: method(obj({ name: str({ min: 1, max: 255 }), added: bool() }), Listing),
		/** The registry's answer to `query`, and the images already here. */
		search: method(
			obj({ query: str({ max: 100 }) }),
			obj({
				local: arr(str()),
				found: arr(obj({ name: str(), description: str(), stars: int(), official: bool() })),
			}),
		),
		tags: method(
			obj({ name: str({ min: 1, max: 255 }), filter: str({ max: 100 }) }),
			arr(obj({ name: str(), size: int() })),
		),
	},
});

/** The tools' switches, each the last part of its tool's name. */
export const SWITCHES = [
	"list",
	"claim",
	"release",
	"up",
	"down",
	"run",
	"put",
	"get",
	"screenshot",
	"snapshots",
	"snapshot",
	"revert",
	"create",
] as const;

export const ToolsKind = testMachinesPlugin.thing("tools", toolSwitches(SWITCHES, "Test Machines"));

const Done = obj({ id: str() });
const Name = str({ min: 1, max: 64 });
const Path = str({ min: 1, max: 4096 });

/** What a session's worker asks for its agents: the server knows the session from the caller. */
export const AgentTargets = testMachinesPlugin.remote("agent-targets", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		list: method(
			obj({}),
			obj({
				targets: arr(obj({ id: str(), state: str(), detail: str(), note: str(), enabled: bool(), claim: str() })),
				images: arr(str()),
				problems: arr(str()),
			}),
		),
		claim: method(obj({ id: Id }), obj({ id: str(), state: str(), note: str() })),
		unclaim: method(obj({ id: Id }), obj({ id: str(), removed: bool() })),
		up: method(obj({ id: Id }), obj({ id: str(), ready: bool() })),
		down: method(obj({ id: Id, force: bool() }), obj({ id: str(), state: str() })),
		run: method(
			obj({ id: Id, command: str({ min: 1, max: 20_000 }), seconds: int({ min: 1, max: 600 }), logon: bool() }),
			obj({ code: int(), stdout: str(), stderr: str() }),
		),
		copy: method(obj({ id: Id, direction: oneOf("put", "get"), local: Path, remote: Path }), Done),
		/** A PNG, base64. */
		screenshot: method(obj({ id: Id }), str()),
		snapshots: method(obj({ id: Id }), obj({ snapshots: arr(str()) })),
		takeSnapshot: method(obj({ id: Id, name: Name }), Done),
		revertSnapshot: method(obj({ id: Id, name: Name }), Done),
		createContainer: method(
			obj({ image: str({ min: 1, max: 300 }), engine: oneOf("docker", "podman", "incus") }),
			Done,
		),
	},
});
