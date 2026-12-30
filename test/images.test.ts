// The image search against played answers of the engine and of Docker Hub.
import assert from "node:assert/strict";
import { it } from "node:test";
import { hubRepository, imageTags, localImages, searchImages } from "../images.ts";
import type { Run } from "../providers.ts";

const answering =
	(stdout: string): Run =>
	async () => ({ code: 0, stdout, stderr: "" });

it("reads Docker's and Podman's images and search results", async () => {
	const docker = '{"Repository":"ubuntu","Tag":"24.04"}\n{"Repository":"<none>","Tag":"<none>"}\n';
	assert.deepEqual(await localImages(answering(docker)), ["ubuntu:24.04"]);
	assert.deepEqual(await localImages(answering('[{"Names":["docker.io/library/alpine:3"]},{}]')), [
		"docker.io/library/alpine:3",
	]);
	const found = '{"Name":"ubuntu","Description":"Ubuntu","IsOfficial":"true","StarCount":"9"}';
	assert.deepEqual(await searchImages(answering(found), "ubuntu"), [
		{ name: "ubuntu", description: "Ubuntu", stars: 9, official: true },
	]);
});

it("lists versions from Docker Hub only, with this device's download size", async () => {
	assert.equal(hubRepository("docker.io/library/ubuntu"), "library/ubuntu");
	for (const other of ["ghcr.io/a/b", "quay.io/b", "../x", "a/b?c"]) assert.equal(hubRepository(other), undefined);
	let asked = "";
	const get = (async (url: URL) => {
		asked = String(url);
		const images = [{ os: "linux", architecture: process.arch === "x64" ? "amd64" : process.arch, size: 5 }];
		return Response.json({ results: [{ name: "24.04", images }] });
	}) as typeof fetch;
	assert.deepEqual(await imageTags("ubuntu", "24", get), [{ name: "24.04", size: 5 }]);
	assert.equal(asked, "https://hub.docker.com/v2/repositories/library/ubuntu/tags?page_size=25&name=24");
	await assert.rejects(imageTags("ghcr.io/a/b", "", get), /only Docker Hub/);
});
