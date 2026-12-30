// The machine Roam runs on: listed on Windows alone, offering its screen and nothing else.
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { it } from "node:test";
import { act, copy, execIn, type Run, thisDevice } from "../providers.ts";
import { upstreamOf, vncCheck } from "../screen.ts";

const run: Run = async () => assert.fail("nothing is run");

it("is listed on Windows only, and is never started, entered or copied to", async () => {
	assert.deepEqual(thisDevice("linux", "box"), []);
	const [own] = thisDevice("win32", "laptop");
	assert.equal(own!.id, "host:this");
	await assert.rejects(act(run, own!, "stop"), /only its screen/);
	await assert.rejects(execIn(run, own!, undefined, "ver", 5), /only its screen/);
	await assert.rejects(copy(run, own!, undefined, "put", "/a", "/b"), /only its screen/);
});

it("shows the screen of a VNC server on the loopback, and says so when there is none", async () => {
	const [own] = thisDevice("win32", "laptop");
	const server = createServer((socket) => socket.end());
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address() as { port: number };
	assert.deepEqual(await upstreamOf(run, own!, port), { host: "", port });
	let time = 0;
	const answers = vncCheck(port, () => time);
	assert.equal(await answers(), true);
	await new Promise((done) => server.close(done));
	assert.equal(await answers(), true);
	time += 60_000;
	assert.equal(await answers(), false);
	await assert.rejects(upstreamOf(run, own!, port), /no VNC server/);
});
