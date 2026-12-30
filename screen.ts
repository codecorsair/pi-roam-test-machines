// The live screen's server side: where a target's VNC server is, a one-use ticket for one look at it, and the bytes
// passed between the page's WebSocket and that server, through SSH for another machine.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { on, type Run, screenPort, type Target } from "./providers.ts";
import { tartAddress } from "./tart.ts";

/** A VNC server, on the loopback of the machine `host` (empty: this device). */
export interface Upstream {
	host: string;
	port: number;
	/** Where on the way it listens, if not that machine's own loopback: a VM of its own network. */
	address?: string;
}

export async function upstreamOf(run: Run, target: Target): Promise<Upstream> {
	// A Mac's Screen Sharing.
	if (target.provider === "ssh") return { host: target.host, port: 5900 };
	// A Tart guest's own Screen Sharing, reached from the Mac it runs on.
	if (target.provider === "tart") {
		return { host: target.host, port: 5900, address: await tartAddress(on(run, target.host), target.name) };
	}
	return { host: target.host, port: await screenPort(on(run, target.host), target) };
}

/** How long the page has to open the socket it asked for. */
const TICKET_MS = 30_000;

export function tickets(now: () => number = Date.now) {
	const open = new Map<string, { upstream: Upstream; until: number }>();
	return {
		issue(upstream: Upstream): string {
			for (const [ticket, { until }] of open) if (until < now()) open.delete(ticket);
			const ticket = randomBytes(24).toString("base64url");
			open.set(ticket, { upstream, until: now() + TICKET_MS });
			return ticket;
		},
		take(ticket: string): Upstream | undefined {
			const found = open.get(ticket);
			open.delete(ticket);
			return found === undefined || found.until < now() ? undefined : found.upstream;
		},
	};
}

/** The part of a WebSocket the bridge uses. */
export interface Socket {
	send(data: Buffer): void;
	close(code?: number, reason?: string): void;
	on(event: "message", listener: (data: Buffer) => void): void;
	on(event: "close", listener: () => void): void;
}

export function bridge(socket: Socket, { host, port, address = "127.0.0.1" }: Upstream): void {
	const options = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5"];
	const tunnel =
		host === ""
			? undefined
			: spawn("ssh", [...options, "-W", `${address}:${port}`, "--", host], { stdio: ["pipe", "pipe", "ignore"] });
	const direct = tunnel === undefined ? connect(port, address) : undefined;
	const input = tunnel?.stdin ?? direct!;
	const output = tunnel?.stdout ?? direct!;
	const end = () => socket.close(1011, "the screen's connection ended");
	output.on("data", (data: Buffer) => socket.send(data));
	output.on("close", end);
	// Without listeners a refused connection or a broken pipe would be thrown.
	input.on("error", end);
	output.on("error", end);
	tunnel?.on("error", end);
	socket.on("message", (data) => input.write(data));
	socket.on("close", () => {
		tunnel?.kill();
		direct?.destroy();
	});
}
