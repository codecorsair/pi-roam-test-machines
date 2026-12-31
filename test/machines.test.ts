// The app in a real page: a test server whose `docker` and `virsh` are scripts of this test's, so only they are
// started and stopped.
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("shows what was found view-only, and starts it once enabled", { skip: BROWSER_SKIP, timeout: 120_000 }, async () => {
	const bin = await mkdtemp(join(tmpdir(), "test-machines-bin-"));
	const log = join(bin, "log");
	const script = async (name: string, body: string) => {
		await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`);
		await chmod(join(bin, name), 0o755);
	};
	await script(
		"docker",
		`case "$1" in
--version) echo "Docker version 29" ;;
images) echo "{\\"Repository\\":\\"alpine\\",\\"Tag\\":\\"3\\"}" ;;
search) n=1; while [ $n -le 11 ]; do echo "{\\"Name\\":\\"ubuntu$n\\",\\"Description\\":\\"An OS $n.\\",\\"StarCount\\":\\"9\\"}"; n=$((n+1)); done ;;
ps) if [ -f "${log}" ]; then s=running; else s=exited; fi
	echo "{\\"Names\\":\\"distro\\",\\"Image\\":\\"fedora:43\\",\\"State\\":\\"$s\\",\\"Labels\\":\\"\\"}"
	n=10; while [ $n -le 20 ]; do echo "{\\"Names\\":\\"z$n\\",\\"Image\\":\\"i\\",\\"State\\":\\"exited\\",\\"Labels\\":\\"\\"}"; n=$((n+1)); done ;;
*) echo "$@" >> "${log}" ;;
esac`,
	);
	// A VNC server without a password, showing 4x4 pixels, and a VM whose display it is.
	const vnc = createServer((connection) => {
		let step = 0;
		connection.on("data", () => {
			step++;
			if (step === 1) connection.write(Buffer.from([1, 1]));
			else if (step === 2) connection.write(Buffer.alloc(4));
			else if (step === 3) {
				const init = Buffer.alloc(28);
				init.writeUInt16BE(4, 0);
				init.writeUInt16BE(4, 2);
				init.set([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0], 4);
				init.writeUInt32BE(4, 20);
				init.write("test", 24);
				connection.write(init);
			}
		});
		connection.on("error", () => {});
		connection.write("RFB 003.008\n");
	});
	await new Promise<void>((done) => vnc.listen(0, "127.0.0.1", done));
	const screen = (vnc.address() as { port: number }).port - 5900;
	await script(
		"virsh",
		`case "$*" in *domdisplay*) echo "vnc://127.0.0.1:${screen}" ;; *) printf ' 1    test-vm    running\\n' ;; esac`,
	);
	await script("podman", "exit 0");
	// The added machine answers `uname` and has no tools of its own.
	await script("ssh", 'case "$*" in *uname*) echo "Linux x86_64" ;; *) exit 127 ;; esac');
	const path = process.env.PATH;
	process.env.PATH = `${bin}${delimiter}${path}`;
	try {
		const plugins = [ROOT, TEST_MODEL_PROVIDER];
		const page = await openPage({ plugins, as: owner, viewport: DESKTOP }, context);
		try {
			const card = '[data-tm-target="docker:distro"]';
			await page.open("/?app=jbcode.test-machines.machines");
			await page.browser.wait(`document.body.textContent.includes("test-vm")`);
			await page.browser.click("[data-tm-all]");
			await page.browser.wait(`Boolean(document.querySelector('${card} [data-tm-action=enable]'))`);
			assert.equal(await page.browser.evaluate(`document.querySelector('${card} [data-tm-action=start]')`), null);
			// Thirteen with all shown: ten to a page.
			const last = `Boolean(document.querySelector('[data-tm-target="docker:z20"]'))`;
			assert.equal(await page.browser.evaluate(last), false);
			await page.browser.click("[data-tm-next]");
			await page.browser.wait(last);
			await page.browser.click("[data-tm-previous]");
			await page.browser.wait(`Boolean(document.querySelector('${card}'))`);
			await page.browser.click(`${card} [data-tm-action=enable]`);
			await page.browser.wait(`Boolean(document.querySelector('${card} [data-tm-action=start]'))`);
			await page.browser.click(`${card} [data-tm-action=start]`);
			await page.browser.wait(`Boolean(document.querySelector('${card}[data-tm-state=running]'))`);
			assert.equal(await readFile(log, "utf8"), "start -- distro\n");
			// A running VM's screen, watched and then taken over.
			const running = '[data-tm-target="libvirt:system:test-vm"]';
			await page.browser.click(`${running} [data-tm-action=enable]`);
			await page.browser.wait(`Boolean(document.querySelector('${running} [data-tm-action=screen]'))`);
			await page.browser.click(`${running} [data-tm-action=screen]`);
			await page.browser.wait(`Boolean(document.querySelector('[data-tm-screen=connected] canvas'))`);
			await page.browser.click("[data-tm-control]");
			await page.browser.click("[data-tm-cad]");
			await page.browser.click("[data-tm-screen-close]");
			await page.browser.wait(`!document.querySelector('[data-tm-screen]')`);
			// Hidden, a container leaves the list and its permissions; unhidden, it is view only again.
			const spare = '[data-tm-target="docker:z10"]';
			await page.browser.click('[data-tm-more="docker:z10"]');
			await page.browser.click(`${spare} [data-tm-hide]`);
			await page.browser.wait(`!document.querySelector('${spare}')`);
			await page.browser.click("[data-tm-hidden]");
			await page.browser.click('[data-tm-hidden-target="docker:z10"] [data-tm-unhide]');
			await page.browser.wait(`Boolean(document.querySelector('${spare} [data-tm-action=enable]'))`);
			// All view-only containers at once, on a second press; the enabled one stays.
			await page.browser.click("[data-tm-hide-all]");
			await page.browser.click("[data-tm-hide-all]");
			await page.browser.wait(`!document.querySelector('${spare}')`);
			assert.equal(await page.browser.evaluate(`Boolean(document.querySelector('${card}'))`), true);
			await page.browser.click("[data-tm-unhide-all]");
			await page.browser.wait(`!document.querySelector("[data-tm-hidden]")`);
			// A person's word on when to use it.
			await page.browser.click('[data-tm-more="docker:distro"]');
			await page.browser.click("[data-tm-note]");
			await page.browser.type("[data-tm-note]", "Fedora checks");
			await page.browser.click("[data-tm-note-save]");
			await page.browser.wait(`!document.querySelector("[data-tm-note-save]")`);
			await page.browser.click('[data-tm-more="docker:distro"]');
			// Another machine, added by its SSH name.
			await page.browser.click("[data-tm-add-machine]");
			await page.browser.click("[data-tm-host]");
			await page.browser.type("[data-tm-host]", "box");
			await page.browser.click("[data-tm-host-add]");
			await page.browser.wait(`Boolean(document.querySelector('[data-tm-target="ssh:box"]'))`);
			// And removed again from its own row, on a second press.
			await page.browser.click('[data-tm-more="ssh:box"]');
			await page.browser.click("[data-tm-remove]");
			await page.browser.click("[data-tm-remove]");
			await page.browser.wait(`!document.querySelector('[data-tm-target="ssh:box"]')`);
			// Search: what is here, what the registry has, and one added to the allowed images.
			await page.browser.click('[data-tm-view="images"]');
			await page.browser.click("[data-tm-query]");
			await page.browser.type("[data-tm-query]", "u");
			await page.browser.click("[data-tm-search]");
			await page.browser.wait(`document.body.textContent.includes("Page 1 of 2")`);
			assert.equal(await page.browser.evaluate(`document.body.textContent.includes("An OS 11.")`), false);
			// Added without opening its versions.
			await page.browser.click('[data-tm-add="ubuntu1:latest"]');
			await page.browser.wait(`!document.querySelector('[data-tm-add="ubuntu1:latest"]')`);
			await page.browser.click("[data-tm-next]");
			await page.browser.wait(`document.body.textContent.includes("An OS 11.")`);
			await page.browser.click("[data-tm-query]");
			await page.browser.wait(`!document.body.textContent.includes("alpine:3")`);
			await page.browser.click('[data-tm-view="targets"]');
			const { server } = page;
			const pi = await server.host.root(async (call) => (await call.get(Things, {})).pi({}, call), context);
			// Reached from its row in Pi's Settings too.
			await page.open(`/w/${pi}/settings`);
			await page.browser.wait(`Boolean(document.querySelector('[data-tm-settings-row]'))`);
			// Below the fold, under lists still arriving: pressed where it is, not at a point on the screen.
			await page.browser.evaluate(`document.querySelector('[data-tm-settings-row]').click()`);
			await page.browser.wait(`Boolean(document.querySelector('${card}'))`);
			// The same page as a tab of a session, beside its chat.
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: [] }, context);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const by = { kind: "person", person: page.as.person } as const;
			const { workspace } = await server.host.root(
				async (call) =>
					makeWorkspace(
						await call.get(Things, {}),
						SessionWorkspace,
						{ workspace: pi, name: "Beside", by, input: { model, shared: false } },
						call,
					),
				context,
			);
			await page.open(`/w/${pi}/${workspace}?app=pi.coding.app`);
			await page.browser.wait(`Boolean(document.querySelector('[data-coding-add]'))`);
			await page.browser.click("[data-coding-add]");
			await page.browser.wait(
				`Boolean(document.querySelector('[data-coding-add-item="jbcode.test-machines.pane"]'))`,
			);
			await page.browser.click('[data-coding-add-item="jbcode.test-machines.pane"]');
			await page.browser.wait(`Boolean(document.querySelector('${card}'))`);
			if (process.env.TM_SHOT) await page.browser.screenshot(process.env.TM_SHOT);
		} finally {
			await page.close(context);
		}
	} finally {
		process.env.PATH = path;
		vnc.close();
		await rm(bin, { recursive: true });
	}
});
