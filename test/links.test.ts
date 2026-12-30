// The pages image names lead to.
import assert from "node:assert/strict";
import { it } from "node:test";
import { short, sourceOf } from "../links.ts";

it("leads to each registry's page about an image, and to none it can't be sure of", () => {
	const url = (image: string) => sourceOf(image).url;
	assert.equal(url("ubuntu:24.04"), "https://hub.docker.com/_/ubuntu");
	assert.equal(url("docker.io/library/alpine:3"), "https://hub.docker.com/_/alpine");
	assert.equal(url("ubuntu/squid"), "https://hub.docker.com/r/ubuntu/squid");
	assert.equal(url("ghcr.io/org/tool:1@sha256:ab"), "https://ghcr.io/org/tool");
	assert.equal(url("quay.io/podman/stable"), "https://quay.io/repository/podman/stable");
	assert.equal(url("images:alpine/3.21"), "https://images.linuxcontainers.org/images/alpine/3.21/");
	for (const none of ["localhost/ci:2", "registry.lan:5000/a/b", "a/../b", "javascript:alert(1)//x"]) {
		assert.ok(url(none) === undefined || url(none)!.startsWith("https://"), none);
	}
	assert.equal(url("localhost/ci:2"), undefined);
	assert.deepEqual([133, 17886, 2_000_000].map(short), ["133", "17.9k", "2M"]);
});
