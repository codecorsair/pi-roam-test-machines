// Finds VMs and containers on this machine and starts or stops them, through their command line tools. Pure but for
// the `Run` it is given, so tests play the tools.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { tartAct, tartAddress, tartSnapshot, tartSnapshots, tartTargets } from "./tart.ts";

/** `ssh`: a machine itself, such as a Mac, reached but never started or stopped. `host`: the one Roam runs on. */
/** `incus` is LXC, run by Incus. */
export type Provider = "libvirt" | "tart" | "docker" | "podman" | "incus" | "ssh" | "host";
export type State = "running" | "off" | "paused" | "other";
export type Action = "start" | "stop" | "kill";

export interface Target {
	/** Stable across restarts: what an enabled target is remembered by. */
	id: string;
	provider: Provider;
	name: string;
	state: State;
	/** The tool's own words for the state, or a container's image. */
	detail: string;
	/** A container's compose project, a VM's libvirt connection. */
	group: string;
	/** A disposable container this plugin made: the only kind it ever removes. */
	made: boolean;
	/** The SSH name of the machine it is on; empty: this device. */
	host: string;
}

export interface Problem {
	provider: Provider;
	message: string;
}

export interface Ran {
	/** `null`: the program isn't installed. */
	code: number | null;
	stdout: string;
	stderr: string;
}

export type Run = (command: string, args: string[], seconds?: number, input?: string) => Promise<Ran>;

const OUTPUT_MAX = 4 * 1024 * 1024;

export const run: Run = (command, args, seconds = 60, input) =>
	new Promise((resolve) => {
		const env = { ...process.env, LC_ALL: "C" };
		const child = execFile(
			command,
			args,
			{ env, timeout: seconds * 1000, maxBuffer: OUTPUT_MAX },
			(error, stdout, stderr) => {
				if (error === null) return resolve({ code: 0, stdout, stderr });
				if (error.code === "ENOENT") return resolve({ code: null, stdout, stderr });
				// A command's own exit keeps its own output; a timeout or an overflow has only Node's words for it.
				if (typeof error.code === "number") return resolve({ code: error.code, stdout, stderr });
				// Cut off: said as the tools say their own failures, so it isn't taken for something else.
				if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
					const said = "error: more output than can be taken: the command was stopped, and this is its beginning";
					return resolve({ code: 1, stdout, stderr: said });
				}
				if (error.killed)
					return resolve({ code: 1, stdout, stderr: `error: still running after ${seconds} seconds` });
				resolve({ code: 1, stdout, stderr: stderr || error.message });
			},
		);
		// Closed even without input: some tools (`incus launch`) wait to be given one.
		child.stdin?.on("error", () => {});
		child.stdin?.end(input);
	});

const LIBVIRT = ["system", "session"] as const;

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** A person's own SSH setup decides keys and addresses; this only keeps it from asking. */
const SSH = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5"];

/**
 * Runs `script` with `sh` on `host`. It goes in on standard input: the account's login shell, which may not quote as
 * `sh` does (fish), reads nothing of it. The braces make `sh` take all of it before a program could read the rest.
 */
export function shellOn(run: Run, host: string, script: string, seconds?: number): Promise<Ran> {
	return run("ssh", [...SSH, "--", host, "sh -s"], seconds, `{ ${script}\n} </dev/null\n`);
}

const commandLine = (words: string[]) => words.map(quoted).join(" ");

/** `run` on `host`: the tool's command line, quoted for the shell there. */
export function on(run: Run, host: string): Run {
	if (host === "") return run;
	return async (command, args, seconds) => {
		const ran = await shellOn(run, host, commandLine([command, ...args]), seconds);
		// The shell's "no such command".
		return ran.code === 127 && command !== "sh" ? { ...ran, code: null } : ran;
	};
}

/** What the daemons themselves say to a process without their group, and nothing a command inside would. */
const REFUSED = [
	/connect socket to '[^']*libvirt[^']*': Permission denied|authentication unavailable/,
	/^Error: You don't have the needed permissions to talk to the incus daemon/,
];
const refused = (ran: Ran) => ran.code !== 0 && ran.stdout === "" && REFUSED.some((words) => words.test(ran.stderr));

const throughGroup = (run: Run, group: string, line: string[], seconds?: number) =>
	run("sg", [group, "-c", commandLine(line)], seconds);

/**
 * A tool whose socket is a group's, and when the daemon refuses this process, once more through `sg`: a user added to
 * the group after the server started is a member, but the process doesn't have the group yet. Never sudo. Only for a
 * command that did nothing when refused.
 */
async function grouped(run: Run, group: string, program: string, args: string[], seconds?: number): Promise<Ran> {
	const ran = await run(program, args, seconds);
	if (!refused(ran)) return ran;
	const again = await throughGroup(run, group, [program, ...args], seconds);
	// `sg` itself failing says so; anything else is the tool's own reason.
	return refused(again) || /^(sg:|password)/i.test(again.stderr) ? ran : again;
}

/**
 * Incus for a command of the caller's own, which must run once: whether the group is needed is found out first, with
 * a command that changes nothing.
 */
async function incusOnce(run: Run, args: string[], seconds?: number): Promise<Ran> {
	const probe = await run("incus", ["project", "list", "--format", "csv"]);
	return refused(probe) ? throughGroup(run, "incus", ["incus", ...args], seconds) : run("incus", args, seconds);
}

/** A started system container gets its address a few seconds later: wait for its route out, and go on without one. */
const ROUTED =
	"i=0; while [ $i -lt 30 ]; do grep -qE '^[^[:space:]]+[[:space:]]+00000000' /proc/net/route && break; i=$((i+1)); sleep 1; done";

const networked = (run: Run, name: string) => incus(run, ["exec", name, "--", "sh", "-c", ROUTED], 60);

const virsh = (run: Run, connection: string, args: string[], seconds?: number) =>
	grouped(run, "libvirt", "virsh", ["-c", `qemu:///${connection}`, ...args], seconds);

const incus = (run: Run, args: string[], seconds?: number) => grouped(run, "incus", "incus", args, seconds);

/** A container engine's own tool. */
const engine = (run: Run, provider: Provider, args: string[], seconds?: number) =>
	provider === "incus" ? incus(run, args, seconds) : run(provider === "ssh" ? "ssh" : provider, args, seconds);

function vmState(words: string): State {
	if (words === "running") return "running";
	if (words === "shut off") return "off";
	return words === "paused" || words === "pmsuspended" ? "paused" : "other";
}

function containerState(words: string): State {
	if (words === "running") return "running";
	if (words === "paused") return "paused";
	return ["exited", "created", "stopped", "configured"].includes(words) ? "off" : "other";
}

interface Found {
	targets: Target[];
	problems: Problem[];
}

async function libvirt(run: Run): Promise<Found> {
	const found: Found = { targets: [], problems: [] };
	for (const connection of LIBVIRT) {
		const ran = await virsh(run, connection, ["list", "--all"]);
		if (ran.code === null) break;
		if (ran.code !== 0) {
			found.problems.push({ provider: "libvirt", message: `${connection}: ${brief(ran.stderr)}` });
			continue;
		}
		for (const line of ran.stdout.split("\n")) {
			const row = /^\s*(?:-|\d+)\s+(.+?)\s{2,}(\S.*?)\s*$/.exec(line);
			if (row === null) continue;
			const [, name = "", words = ""] = row;
			const id = `libvirt:${connection}:${name}`;
			const state = vmState(words);
			const rest = { detail: words, group: connection, made: false, host: "" };
			found.targets.push({ id, provider: "libvirt", name, state, ...rest });
		}
	}
	return found;
}

/** Docker prints a JSON object per line, Podman one array, with other shapes for names and labels. */
async function containers(run: Run, provider: "docker" | "podman"): Promise<Found> {
	const none: Found = { targets: [], problems: [] };
	if (provider === "docker") {
		// `docker` as Podman's alias would list every container twice.
		const version = await run("docker", ["--version"]);
		if (version.code === null || /podman/i.test(version.stdout)) return none;
	}
	const ran = await run(provider, ["ps", "--all", "--format", provider === "docker" ? "{{json .}}" : "json"]);
	if (ran.code === null) return none;
	if (ran.code !== 0) return { targets: [], problems: [{ provider, message: brief(ran.stderr) }] };
	try {
		const rows: Record<string, unknown>[] =
			provider === "docker"
				? ran.stdout.split("\n").flatMap((line) => (line.trim() === "" ? [] : [JSON.parse(line)]))
				: JSON.parse(ran.stdout || "[]");
		const targets = rows.map((row): Target => {
			const name = String(Array.isArray(row.Names) ? row.Names[0] : row.Names);
			return {
				id: `${provider}:${name}`,
				provider,
				name,
				state: containerState(String(row.State).toLowerCase()),
				detail: String(row.Image),
				group: label(row.Labels, PROJECT),
				made: label(row.Labels, MADE) !== "",
				host: "",
			};
		});
		return { targets, problems: [] };
	} catch {
		return { targets: [], problems: [{ provider, message: "its container list could not be read" }] };
	}
}

async function tartVms(run: Run): Promise<Found> {
	const { targets, error } = await tartTargets(run);
	return { targets, problems: error === undefined ? [] : [{ provider: "tart", message: error }] };
}

async function incusContainers(run: Run): Promise<Found> {
	const ran = await incus(run, ["list", "--format", "json"]);
	if (ran.code === null) return { targets: [], problems: [] };
	if (ran.code !== 0) return { targets: [], problems: [{ provider: "incus", message: brief(ran.stderr) }] };
	try {
		const rows: { name: string; status: string; config: Record<string, string> }[] = JSON.parse(ran.stdout || "[]");
		const targets = rows.map((row): Target => {
			const words = row.status.toLowerCase();
			return {
				id: `incus:${row.name}`,
				provider: "incus",
				name: row.name,
				state: words === "frozen" ? "paused" : containerState(words),
				detail: row.config["image.description"] ?? "",
				group: "",
				made: Boolean(row.config[`user.${MADE}`]),
				host: "",
			};
		});
		return { targets, problems: [] };
	} catch {
		return { targets: [], problems: [{ provider: "incus", message: "its container list could not be read" }] };
	}
}

const PROJECT = "com.docker.compose.project";
/** The label of a disposable container, holding the session it was made for. */
const MADE = "jbcode.test-machines";

/** Docker gives labels as `a=1,b=2`, Podman as an object. */
function label(labels: unknown, name: string): string {
	if (typeof labels === "string") {
		const found = labels.split(",").find((pair) => pair.startsWith(`${name}=`));
		return found?.slice(name.length + 1) ?? "";
	}
	return String((labels as Record<string, unknown> | null)?.[name] ?? "");
}

const brief = (text: string) =>
	/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/.test(text)
		? "its SSH host key changed: if it was rebuilt, remove the old one with ssh-keygen -R and the name SSH gives"
		: text.trim().split("\n")[0]?.slice(0, 300) || "the command failed";

export async function discover(run: Run): Promise<Found> {
	const all = await Promise.all([
		libvirt(run),
		tartVms(run),
		containers(run, "docker"),
		containers(run, "podman"),
		incusContainers(run),
	]);
	return {
		targets: all.flatMap((found) => found.targets).sort((a, b) => a.id.localeCompare(b.id)),
		problems: all.flatMap((found) => found.problems),
	};
}

/** The machine Roam runs on, listed for its screen: only Windows so far. */
export function thisDevice(platform: NodeJS.Platform, name: string): Target[] {
	if (platform !== "win32") return [];
	const rest = { detail: "Windows", group: "", made: false, host: "" };
	return [{ id: "host:this", provider: "host", name, state: "running", ...rest }];
}

/** Only the screen is offered of this device: an agent's own shell already runs on it. */
function notThisDevice(target: Target): asserts target is Target & { provider: Exclude<Provider, "host"> } {
	if (target.provider === "host") throw new Error("this device offers only its screen: use your own shell and files");
}

const VM_VERBS = { start: "start", stop: "shutdown", kill: "destroy" } as const;

export const isVm = (target: { provider: Provider }) => target.provider === "libvirt" || target.provider === "tart";

const isContainer = (target: Target) => ["docker", "podman", "incus"].includes(target.provider);

const INCUS_VERBS = { start: ["start"], stop: ["stop"], kill: ["stop", "--force"] } as const;

/** What starting means for something paused. */
const RESUME = { libvirt: "resume", docker: "unpause", podman: "unpause", incus: "resume" } as const;

/** Does `action` to `target`, which `discover` found: its name never comes from a caller. */
export async function act(run: Run, target: Target, action: Action): Promise<void> {
	notThisDevice(target);
	if (target.provider === "ssh") throw new Error("a machine of its own can't be started or stopped from here");
	const there = on(run, target.host);
	if (target.provider === "tart") return tartAct(there, target.name, action);
	const resume = action === "start" && target.state === "paused" ? RESUME[target.provider] : undefined;
	const ran =
		target.provider === "libvirt"
			? await virsh(there, target.group, [resume ?? VM_VERBS[action], "--domain", target.name])
			: await engine(there, target.provider, [
					...(resume !== undefined ? [resume] : target.provider === "incus" ? INCUS_VERBS[action] : [action]),
					"--",
					target.name,
				]);
	if (ran.code !== 0) throw new Error(brief(ran.stderr));
	if (target.provider === "incus" && action === "start") await networked(there, target.name);
}

/** How to get into a VM. Containers need none: their host enters them. */
export interface Guest {
	user: string;
	/** A private key file on this device. */
	key: string;
	/** Where to reach it; empty: the address libvirt knows. */
	host: string;
	/** Windows only: a file holding the user's password, for a password logon. */
	password?: string;
}

function succeeded(ran: Ran): string {
	if (ran.code === null) throw new Error("a program it needs is not installed");
	if (ran.code !== 0) throw new Error(brief(ran.stderr));
	return ran.stdout;
}

async function sshTo(run: Run, target: Target, guest: Guest | undefined) {
	if (guest === undefined) throw new Error("a person has to set up its guest access in the Test Machines app");
	let host = guest.host;
	if (host === "" && target.provider === "tart") host = await tartAddress(on(run, target.host), target.name);
	if (host === "") {
		const out = succeeded(await virsh(on(run, target.host), target.group, ["domifaddr", "--domain", target.name]));
		host = /ipv4\s+([\d.]+)\//.exec(out)?.[1] ?? "";
		if (host === "") throw new Error("it has no address yet");
	}
	// A VM on its host's private network is rebuilt with new keys: none is remembered. An address a person typed is
	// checked like any other machine's.
	const options = ["-i", guest.key, "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "LogLevel=ERROR"];
	// One given a password is checked wherever it is, under a name of its own, so the password goes to no other guest.
	if (guest.password !== undefined) {
		const known = ["test-machines", target.host, target.name]
			.filter(Boolean)
			.join("-")
			.replace(/[^\w.-]/g, "_");
		options.push("-o", `HostKeyAlias=${known}`, "-o", "StrictHostKeyChecking=accept-new");
	} else if (guest.host === "") options.push("-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null");
	else options.push("-o", "StrictHostKeyChecking=accept-new");
	// A VM on another machine's NAT is reached through that machine.
	if (target.host !== "") options.push("-J", target.host);
	return { options, address: `${guest.user}@${host}` };
}

/** Runs `command` in the guest's own shell. A failing command answers its code, not an error. */
export async function execIn(
	run: Run,
	target: Target,
	guest: Guest | undefined,
	command: string,
	seconds: number,
): Promise<Ran> {
	notThisDevice(target);
	if (target.provider === "ssh") return run("ssh", [...SSH, "--", target.host, command], seconds);
	if (isContainer(target)) {
		const end = target.provider === "incus" ? ["--"] : [];
		const args = ["exec", target.name, ...end, "sh", "-c", command];
		if (target.host !== "") {
			// Not `on`: an exit code of 127 is the command's own here.
			return shellOn(run, target.host, commandLine([target.provider, ...args]), seconds);
		}
		return target.provider === "incus" ? incusOnce(run, args, seconds) : run(target.provider, args, seconds);
	}
	const { options, address } = await sshTo(run, target, guest);
	return run("ssh", [...options, "--", address, command], seconds);
}

/** `scp`, between a file here and one at `there`. */
async function scp(run: Run, options: string[], direction: "put" | "get", local: string, there: string) {
	const ends = direction === "put" ? [local, there] : [there, local];
	succeeded(await run("scp", ["-r", "-q", ...options, "--", ...ends], 600));
}

/** A folder of its own on `host`, for a file on its way, removed however `use` ends. */
async function onTheWay<T>(run: Run, host: string, use: (folder: string) => Promise<T>): Promise<T> {
	const there = on(run, host);
	const folder = succeeded(await there("mktemp", ["-d"])).trim();
	if (!folder.startsWith("/")) throw new Error("it gave no temporary folder");
	try {
		return await use(folder);
	} finally {
		await there("rm", ["-rf", "--", folder]);
	}
}

export async function copy(
	run: Run,
	target: Target,
	guest: Guest | undefined,
	direction: "put" | "get",
	local: string,
	remote: string,
): Promise<void> {
	notThisDevice(target);
	if (target.provider === "ssh") return scp(run, SSH, direction, local, `${target.host}:${remote}`);
	if (isVm(target)) {
		const { options, address } = await sshTo(run, target, guest);
		return scp(run, options, direction, local, `${address}:${remote}`);
	}
	const there = on(run, target.host);
	const engineCopy = async (file: string) => {
		const isIncus = target.provider === "incus";
		const inside = isIncus ? `${target.name}/${remote.replace(/^\/+/, "")}` : `${target.name}:${remote}`;
		const ends = direction === "put" ? [file, inside] : [inside, file];
		if (!isIncus) return void succeeded(await engine(there, target.provider, ["cp", "--", ...ends], 600));
		const move = (flags: string[]) => {
			const args = ["file", direction === "put" ? "push" : "pull", ...flags, "--", ...ends];
			return target.host === "" ? incusOnce(run, args, 600) : there("incus", args, 600);
		};
		// Unlike the others, Incus must be told that it is a folder, and only a try says so of one inside.
		if (direction === "put") {
			const folder = (await there("test", ["-d", file])).code === 0;
			return void succeeded(await move(folder ? ["--recursive"] : []));
		}
		const single = await move([]);
		succeeded(single.code === 0 ? single : await move(["--recursive"]));
	};
	if (target.host === "") return engineCopy(local);
	// The engine copies only on its own machine: the file waits there between the two copies.
	await onTheWay(run, target.host, async (folder) => {
		// `scp` only ever sees `item` there: a shell there may read what it is given (its old protocol). The real name,
		// given by a rename, goes only to commands that are quoted.
		const item = `${folder}/item`;
		const move = async (from: string, to: string) => {
			if (from !== to) succeeded(await on(run, target.host)("mv", ["--", from, to]));
		};
		if (direction === "put") {
			await scp(run, SSH, "put", local, `${target.host}:${item}`);
			// `folder/.` means what is in it, to the engines too.
			const contents = /[/\\]\.$/.test(local);
			const named = contents ? item : `${folder}/${nameOf(local)}`;
			await move(item, named);
			await engineCopy(contents ? `${item}/.` : named);
			return;
		}
		const name = nameOf(remote);
		await engineCopy(`${folder}/${name}`);
		await move(`${folder}/${name}`, item);
		// `scp` would follow a link a container made to a file of the machine's own.
		const links = succeeded(await on(run, target.host)("find", [item, "-type", "l"]));
		if (links.trim() !== "") throw new Error("it holds symbolic links, which can't be fetched from another machine");
		const into = await stat(local).then(
			(found) => found.isDirectory(),
			() => false,
		);
		await scp(run, SSH, "get", into ? join(local, name) : local, `${target.host}:${item}`);
	});
}

/** A path's last name; one that would lead to another folder is refused. */
function nameOf(path: string): string {
	const name = basename(path.replace(/(\/\.?)+$/, ""));
	if (name === "" || name === "." || name === "..") throw new Error(`${path} names no file or folder`);
	return name;
}

function hasSnapshots(target: Target): void {
	if (!isVm(target) && target.provider !== "incus") {
		throw new Error("only VMs and LXC containers have snapshots");
	}
}

export async function snapshots(run: Run, target: Target): Promise<string[]> {
	notThisDevice(target);
	hasSnapshots(target);
	if (target.provider === "tart") return tartSnapshots(on(run, target.host), target.name);
	if (target.provider === "incus") {
		const args = ["snapshot", "list", "--format", "json", "--", target.name];
		const rows: { name: string }[] = JSON.parse(succeeded(await incus(on(run, target.host), args)) || "[]");
		return rows.map((row) => row.name);
	}
	const args = ["snapshot-list", "--domain", target.name, "--name"];
	const out = succeeded(await virsh(on(run, target.host), target.group, args));
	return out.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));
}

export async function snapshot(run: Run, target: Target, name: string, verb: "create" | "revert"): Promise<void> {
	notThisDevice(target);
	hasSnapshots(target);
	if (target.provider === "tart") return tartSnapshot(on(run, target.host), target.name, name, verb);
	if (target.provider === "incus") {
		const args = ["snapshot", verb === "create" ? "create" : "restore", "--", target.name, name];
		succeeded(await incus(on(run, target.host), args, 900));
		return;
	}
	const command = verb === "create" ? "snapshot-create-as" : "snapshot-revert";
	// A running VM's memory is written out too: minutes, not seconds. Cut off, it can be left paused.
	const args = [command, "--domain", target.name, name];
	succeeded(await virsh(on(run, target.host), target.group, args, 900));
}

/** Recheck power immediately before an automatic revert. Discovery may be stale. */
export async function restoreOffline(run: Run, target: Target, baseline: string) {
	const state = succeeded(await virsh(run, target.group, ["domstate", "--domain", target.name]));
	if (state.trim() !== "shut off") throw new Error(`Have ${target.id} shut down before restoring ${baseline}`);
	await snapshot(run, target, baseline, "revert");
}

/** The port of a running VM's VNC server, on its machine's loopback. */
export async function screenPort(run: Run, target: Target): Promise<number> {
	if (target.provider !== "libvirt") throw new Error("a container has no screen");
	const out = succeeded(await virsh(run, target.group, ["domdisplay", "--domain", target.name]));
	const display = /^vnc:\/\/(?:[^/@]*@)?(?:127\.0\.0\.1|localhost):(\d+)\s*$/.exec(out.trim())?.[1];
	if (display === undefined) throw new Error("it has no VNC screen on the loopback address");
	return 5900 + Number(display);
}

/**
 * Writes this Windows desktop to `file` as a PNG no larger than a model takes. It needs Roam to run in the signed-in
 * user's session, unlocked: a service's session has no desktop.
 */
async function windowsScreen(run: Run, file: string): Promise<void> {
	// All on one line: of standard input read line by line, a failed line would not stop the next.
	const script = [
		"$ErrorActionPreference = 'Stop'",
		// A service's session gives a blank picture and no error.
		"if ([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { [Console]::Error.WriteLine('Roam is not running in a signed-in desktop session'); exit 1 }",
		"Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
		`Add-Type -Namespace TestMachines -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'`,
		// Without it a scaled display is cut off.
		"[void][TestMachines.Dpi]::SetProcessDPIAware()",
		"$area = [System.Windows.Forms.SystemInformation]::VirtualScreen",
		"$full = New-Object System.Drawing.Bitmap $area.Width, $area.Height",
		"[System.Drawing.Graphics]::FromImage($full).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)",
		"$scale = [Math]::Min(1, 1568 / [Math]::Max($area.Width, $area.Height))",
		"$small = New-Object System.Drawing.Bitmap $full, ([int]($area.Width * $scale)), ([int]($area.Height * $scale))",
		`$small.Save(${psQuoted(file)}, [System.Drawing.Imaging.ImageFormat]::Png)`,
	];
	const args = ["-NoProfile", "-NonInteractive", "-Command", "-"];
	const ran = await run("powershell", args, 60, `${script.join("; ")}\n`);
	// Read from standard input, a failure can leave the exit code at 0.
	const written = await stat(file).then(
		() => true,
		() => false,
	);
	if (ran.code !== 0 || !written) throw new Error(`its screen could not be captured: ${brief(ran.stderr)}`);
}

/** Writes the screen of a VM, or of a Mac, to `file` here, in whatever image format it comes in. */
export async function screen(run: Run, target: Target, file: string, guest?: Guest): Promise<void> {
	if (target.provider === "host") return windowsScreen(run, file);
	if (target.provider === "ssh") {
		// macOS usually gives the screen only to what runs in the desktop session: a tmux server started there,
		// `-L gui`. Where its privacy protection allows SSH itself, as in Tart's images, no such server is needed.
		// Scaled down: a Retina screen is many megabytes, more than a model takes.
		await onTheWay(run, target.host, async (folder) => {
			const shot = `${folder}/screen.png`;
			const capture = `screencapture -x ${shot}`;
			const command = `{ ${capture} 2>/dev/null || tmux -L gui run-shell '${capture}'; } && sips -Z 1568 ${shot} >/dev/null`;
			const line = `export PATH="$PATH:/opt/homebrew/bin"; ${command}`;
			const ran = await shellOn(run, target.host, line);
			if (ran.code !== 0) throw new Error(`its screen needs a "gui" tmux server: ${brief(ran.stderr)}`);
			await scp(run, SSH, "get", file, `${target.host}:${shot}`);
		});
		return;
	}
	if (target.provider === "tart") {
		const { options, address } = await sshTo(run, target, guest);
		const shot = "/tmp/test-machines-screen.png";
		const command = `screencapture -x ${shot} && sips -Z 1568 ${shot} >/dev/null`;
		succeeded(await run("ssh", [...options, "--", address, command]));
		return scp(run, options, "get", file, `${address}:${shot}`);
	}
	if (target.provider !== "libvirt") throw new Error("a container has no screen");
	const shoot = async (path: string) => {
		const args = ["screenshot", target.name, path];
		succeeded(await virsh(on(run, target.host), target.group, args));
	};
	if (target.host === "") return shoot(file);
	await onTheWay(run, target.host, async (folder) => {
		await shoot(`${folder}/screen`);
		await scp(run, SSH, "get", file, `${target.host}:${folder}/screen`);
	});
}

const WORK = "C:/work";
const psQuoted = (word: string) => `'${word.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;

/**
 * Runs `command` (a cmd.exe line) on Windows in a password logon, as a scheduled task. A session signed in by SSH key
 * can't use the account's encryption key, so anything that stores secrets (browser cookies, the credential manager)
 * fails there, without an error. The password reaches PowerShell on standard input and is in no program's arguments.
 */
export async function logonIn(
	run: Run,
	target: Target,
	guest: Guest | undefined,
	command: string,
	seconds: number,
): Promise<Ran> {
	if (!isVm(target)) throw new Error("a password logon is for Windows VMs");
	if (guest?.password === undefined) {
		throw new Error("a person has to give its password file in the Test Machines app");
	}
	const password = (await readFile(guest.password, "utf8")).trim();
	// As character codes, not base64: Windows writes a script block that decodes base64 to its event log unasked.
	const codes = Array.from({ length: password.length }, (_, at) => password.charCodeAt(at)).join(",");
	const { options, address } = await sshTo(run, target, guest);
	const powershell = (script: string, limit?: number) => {
		const line = "powershell -NoProfile -NonInteractive -Command -";
		return run("ssh", [...options, "--", address, line], limit, `${script}\n`);
	};
	// Names of this call's own: another may be running.
	const tag = randomBytes(4).toString("hex");
	const at = (name: string) => `C:\\work\\logon-${tag}${name}`;
	const unregister = [
		`Stop-ScheduledTask -TaskName test-machines-${tag} -ErrorAction SilentlyContinue`,
		`Unregister-ScheduledTask -TaskName test-machines-${tag} -Confirm:$false -ErrorAction SilentlyContinue`,
		`Remove-Item ${at(".cmd")}, ${at("-command.cmd")}, ${at(".log")}, ${at(".done")} -ErrorAction SilentlyContinue`,
	].join("; ");
	const folder = await mkdtemp(join(tmpdir(), "test-machines-logon-"));
	try {
		// The command has a script of its own, so an `exit` in it still reaches the lines that record how it ended.
		await writeFile(join(folder, `logon-${tag}-command.cmd`), `@echo off\r\n${command}\r\n`);
		const wrapper = [
			"@echo off",
			"cd /d C:\\work",
			`call ${at("-command.cmd")} > ${at(".log")} 2>&1`,
			`echo %errorlevel% > ${at(".done")}`,
		];
		await writeFile(join(folder, `logon-${tag}.cmd`), `${wrapper.join("\r\n")}\r\n`);
		succeeded(await powershell("New-Item -ItemType Directory -Force C:\\work | Out-Null"));
		const files = [join(folder, `logon-${tag}-command.cmd`), join(folder, `logon-${tag}.cmd`)];
		succeeded(await run("scp", ["-q", ...options, "--", ...files, `${address}:${WORK}/`]));
		const task = [
			`$secret = -join [char[]](${codes})`,
			`$action = New-ScheduledTaskAction -Execute ${at(".cmd")}`,
			`Register-ScheduledTask -TaskName test-machines-${tag} -Action $action -User ${psQuoted(guest.user)} -Password $secret -RunLevel Highest -Force -ErrorAction Stop | Out-Null`,
			`Start-ScheduledTask -TaskName test-machines-${tag} -ErrorAction Stop`,
			`for ($i = 0; $i -lt ${seconds} -and -not (Test-Path ${at(".done")}); $i++) { Start-Sleep 1 }`,
			`Get-Content ${at(".log")} -ErrorAction SilentlyContinue`,
			`if (-not (Test-Path ${at(".done")})) { 'still running after ${seconds} seconds: stopped'; $code = 1 } else { $code = [int](Get-Content ${at(".done")}) }`,
		].join("; ");
		const script = `$code = 1; try { ${task} } catch { 'the password logon was refused' } finally { ${unregister} }; "test-machines-exit:$code"`;
		const ran = await powershell(script, seconds + 60);
		// Should PowerShell ever repeat its script in an error.
		const clean = (text: string) => text.replaceAll(codes, "***").replaceAll(password, "***");
		// The code comes as a last line: PowerShell over SSH makes every failing exit status 1.
		const ended = /(?:^|\n)test-machines-exit:(-?\d+)\r?\n?$/.exec(ran.stdout);
		const code = ended === null ? ran.code || 1 : Number(ended[1]);
		return { code, stdout: clean(ran.stdout.slice(0, ended?.index ?? ran.stdout.length)), stderr: clean(ran.stderr) };
	} finally {
		// Also when the connection broke and the script's own clean-up never ran.
		await powershell(unregister).catch(() => {});
		await rm(folder, { recursive: true, force: true });
	}
}

export async function createContainer(
	run: Run,
	provider: "docker" | "podman" | "incus",
	name: string,
	image: string,
	session: string,
): Promise<void> {
	// No mounts, no privileges, no socket: only the image.
	const args = ["run", "--detach", "--name", name, "--label", `${MADE}=${session}`, "--entrypoint", "sleep"];
	try {
		if (provider === "incus") {
			// A system container with its own init: nothing to keep it alive, and no devices beyond the profile's.
			succeeded(await incus(run, ["launch", "--config", `user.${MADE}=${session}`, "--", image, name], 900));
			await networked(run, name);
			return;
		}
		succeeded(await run(provider, [...args, "--", image, "infinity"], 900));
	} catch (error) {
		// One made and not started (an image without `sleep`) would be left behind.
		const verb = provider === "incus" ? "delete" : "rm";
		const gone = await engine(run, provider, [verb, "--force", "--", name]).then(
			(ran) => ran.code === 0 || /no such|not found/i.test(ran.stderr),
			() => false,
		);
		throw Object.assign(error as Error, { leftover: !gone });
	}
}

export async function removeContainer(run: Run, target: Target): Promise<void> {
	if (!isContainer(target) || !target.made) throw new Error("this plugin did not make it");
	const verb = target.provider === "incus" ? "delete" : "rm";
	succeeded(await engine(on(run, target.host), target.provider, [verb, "--force", "--", target.name]));
}
