// The screen's server side: a ticket works once and briefly, a VM's VNC port comes from libvirt, and bytes pass.
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { it } from "node:test";
import { type Run, screenPort, type Target } from "../providers.ts";
import { bridge, tickets, upstreamOf } from "../screen.ts";

const vm: Target = {
	id: "libvirt:system:win",
	provider: "libvirt",
	name: "win",
	state: "running",
	detail: "",
	group: "system",
	made: false,
	host: "",
};
const display =
	(stdout: string): Run =>
	async () => ({ code: 0, stdout, stderr: "" });

it("gives a ticket one look, soon", () => {
	let now = 0;
	const made = tickets(() => now);
	const upstream = { host: "", port: 5900 };
	const ticket = made.issue(upstream);
	assert.deepEqual(made.take(ticket), upstream);
	assert.equal(made.take(ticket), undefined);
	const late = made.issue(upstream);
	now = 60_000;
	assert.equal(made.take(late), undefined);
});

it("takes a VNC port on the loopback only, and a Mac's Screen Sharing", async () => {
	assert.equal(await screenPort(display("vnc://127.0.0.1:2\n"), vm), 5902);
	await assert.rejects(screenPort(display("vnc://0.0.0.0:0"), vm), /loopback/);
	await assert.rejects(screenPort(display("spice://127.0.0.1:5900"), vm), /VNC/);
	const mac: Target = { ...vm, provider: "ssh", host: "mac" };
	assert.deepEqual(await upstreamOf(display(""), mac), { host: "mac", port: 5900 });
});

it("passes bytes both ways and closes the socket when the server does", { timeout: 10_000 }, async () => {
	const server = createServer((connection) => {
		connection.on("data", (data) => {
			connection.end(`got ${data}`);
		});
		connection.write("hello");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const sent: string[] = [];
	let message: ((data: Buffer) => void) | undefined;
	await new Promise<void>((closed) => {
		bridge(
			{
				send: (data) => {
					sent.push(String(data));
					if (sent.length === 1) message?.(Buffer.from("hi"));
				},
				close: () => closed(),
				on: (event: string, listener: (data: Buffer) => void) => {
					if (event === "message") message = listener;
				},
			},
			{ host: "", port: (server.address() as { port: number }).port },
		);
	});
	server.close();
	assert.deepEqual(sent, ["hello", "got hi"]);
});
