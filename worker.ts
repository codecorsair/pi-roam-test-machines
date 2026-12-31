// The agents' tools on test machines: each a call to the server, which holds the claims.
import {
	agentTool,
	arr,
	bool,
	type Context,
	type Ctx,
	defineFacet,
	described,
	int,
	type JsonValue,
	obj,
	oneOf,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { AgentTargets, SWITCHES, ToolsKind } from "./contract.ts";

const named = (verb: (typeof SWITCHES)[number]) => agentTool(ToolsKind.name, verb);

const targets = (ctx: Ctx) => ctx.get(AgentTargets, {});
type Targets = Awaited<ReturnType<typeof targets>>;

const Id = described(str(), "A target's id from list, such as libvirt:system:windows-test");
const Local = described(str(), "A full path on This device");
const Remote = described(str(), "A path in the guest");
const Done = obj({ id: str() });

export default defineFacet((_host, self) => {
	const ask = async <T extends JsonValue>(context: Context, call: (remote: Targets, ctx: Ctx) => Promise<T>) =>
		answered(await chord(async (ctx) => call(await targets(ctx), ctx), context));

	switchedTools(self, ToolsKind, [
		defineTool({
			name: named("list"),
			description:
				"Test VMs, containers and other machines (ssh:<name>; <name>/… is on that machine), whether a person enabled each, who has claimed it, and the images allowed for create. A note is the person's word on when to use that one: follow it.",
			parameters: obj({}),
			structuredOutputSchema: obj({
				targets: arr(obj({ id: str(), state: str(), detail: str(), note: str(), enabled: bool(), claim: str() })),
				images: arr(str()),
				problems: arr(str()),
			}),
			replay: "safe",
			execute: (_args, _api, context) => ask(context, (t, ctx) => t.list({}, ctx)),
		}),
		defineTool({
			name: named("claim"),
			description:
				"Reserves an enabled target. A VM with a baseline resets for a new session. Heed the returned note.",
			parameters: obj({ id: Id }),
			structuredOutputSchema: obj({ id: str(), state: str(), note: str() }),
			execute: (args, _api, context) => ask(context, (t, ctx) => t.claim(args, ctx)),
		}),
		defineTool({
			name: named("release"),
			description: "Gives a target back. Shut down a baseline VM first. Disposable containers are removed.",
			parameters: obj({ id: Id }),
			structuredOutputSchema: obj({ id: str(), removed: bool() }),
			execute: (args, _api, context) => ask(context, (t, ctx) => t.unclaim(args, ctx)),
		}),
		defineTool({
			name: named("up"),
			description: "Starts it and, for a VM with guest access, waits until it answers (ready).",
			parameters: obj({ id: Id }),
			structuredOutputSchema: obj({ id: str(), ready: bool() }),
			execute: (args, _api, context) => ask(context, (t, ctx) => t.up(args, ctx)),
		}),
		defineTool({
			name: named("down"),
			description: "Shuts it down and waits. `force` cuts the power. Don't shut down what was running before you.",
			parameters: obj({ id: Id, force: opt(bool()) }),
			structuredOutputSchema: obj({ id: str(), state: str() }),
			execute: ({ id, force }, _api, context) =>
				ask(context, (t, ctx) => t.down({ id, force: force ?? false }, ctx)),
		}),
		defineTool({
			name: named("run"),
			description:
				"Runs a command in the target's own shell (PowerShell on a Windows VM, sh in a container, the login shell of a machine) and answers its exit code and the end of its output. PowerShell over SSH reports any failing program as 1: end with `; exit $LASTEXITCODE` for its own code.",
			parameters: obj({
				id: Id,
				command: str(),
				seconds: opt(described(int({ min: 1, max: 600 }), "The time limit; 120 without it")),
				logon: opt(
					described(
						bool(),
						"Windows VMs: run the line with cmd.exe in a password logon. Needed for anything that stores secrets (browser cookies and profiles, credential manager, DPAPI), which fails silently over SSH.",
					),
				),
			}),
			structuredOutputSchema: obj({ code: int(), stdout: str(), stderr: str() }),
			execute: ({ id, command, seconds, logon }, _api, context) =>
				ask(context, (t, ctx) => t.run({ id, command, seconds: seconds ?? 120, logon: logon ?? false }, ctx)),
		}),
		defineTool({
			name: named("put"),
			description: "Copies a file or folder from This device into the guest.",
			parameters: obj({ id: Id, local: Local, remote: Remote }),
			structuredOutputSchema: Done,
			execute: (args, _api, context) => ask(context, (t, ctx) => t.copy({ ...args, direction: "put" }, ctx)),
		}),
		defineTool({
			name: named("get"),
			description: "Copies a file or folder from the guest to This device.",
			parameters: obj({ id: Id, remote: Remote, local: Local }),
			structuredOutputSchema: Done,
			execute: (args, _api, context) => ask(context, (t, ctx) => t.copy({ ...args, direction: "get" }, ctx)),
		}),
		defineTool({
			name: named("screenshot"),
			description:
				"The screen of a VM, a Mac or this Windows device (host:this) as an image block to pass to image().",
			parameters: obj({ id: Id }),
			structuredOutputSchema: obj({ type: str(), mimeType: str(), data: str() }),
			replay: "safe",
			execute: async (args, _api, context) => {
				const data = await chord(async (ctx) => (await targets(ctx)).screenshot(args, ctx), context);
				// The text is what a transcript keeps; the picture goes to the script.
				return {
					output: [{ type: "text", text: "A screenshot: pass the value to image()." }],
					structuredOutput: { type: "image", mimeType: "image/png", data },
				};
			},
		}),
		defineTool({
			name: named("snapshots"),
			description: "The snapshots of a VM or LXC (incus) container.",
			parameters: obj({ id: Id }),
			structuredOutputSchema: obj({ snapshots: arr(str()) }),
			replay: "safe",
			execute: (args, _api, context) => ask(context, (t, ctx) => t.snapshots(args, ctx)),
		}),
		defineTool({
			name: named("snapshot"),
			description: "Takes a snapshot of a VM or LXC (incus) container.",
			parameters: obj({ id: Id, name: str() }),
			structuredOutputSchema: Done,
			execute: (args, _api, context) => ask(context, (t, ctx) => t.takeSnapshot(args, ctx)),
		}),
		defineTool({
			name: named("revert"),
			description:
				"Puts a VM or LXC container back to a snapshot, discarding everything since, others' work too. A person must have allowed it for this VM.",
			parameters: obj({ id: Id, name: str() }),
			structuredOutputSchema: Done,
			execute: (args, _api, context) => ask(context, (t, ctx) => t.revertSnapshot(args, ctx)),
		}),
		defineTool({
			name: named("create"),
			description:
				"Starts a disposable container from an allowed image (see list), already claimed for you. Release removes it.",
			parameters: obj({
				image: str(),
				engine: opt(
					described(oneOf("docker", "podman", "incus"), "Without it, incus for an images: name, else docker"),
				),
			}),
			structuredOutputSchema: Done,
			execute: ({ image, engine }, _api, context) =>
				ask(context, (t, ctx) => {
					const by = engine ?? (image.startsWith("images:") ? "incus" : "docker");
					return t.createContainer({ image, engine: by }, ctx);
				}),
		}),
	]);
	switchesTools(self, ToolsKind, {
		names: SWITCHES,
		seed: "Test Machines",
		description:
			"Use to test on another operating system (Windows, macOS, Linux distributions) or on a clean, disposable machine: cross-platform checks, installers, anything that must not run here. VMs, containers and machines a person set up; use these instead of downloading images or making VMs.",
		instructions:
			"list, then claim, then up. Release what you claimed when done, and shut down only what you started. " +
			"A target that is view only, or has no guest access, needs a person: say so instead of working around it. " +
			"host:this is the desktop of the Windows machine Roam runs on, which a person may be watching. To show them something, open it in a visible program with your own shell (Start-Process msedge <url>), then screenshot it. " +
			"On Windows work under C:\\\\work. Delete what you no longer need.",
	});
});
