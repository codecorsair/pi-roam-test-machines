// Where images for disposable containers come from: those already on this device, a search of the registry, and a
// repository's versions at Docker Hub (the engines' search knows no tags).
import type { Run } from "./providers.ts";

export interface Found {
	name: string;
	description: string;
	stars: number;
	official: boolean;
}

export interface Tag {
	name: string;
	/** Compressed bytes to download, of this device's architecture; 0: not said. */
	size: number;
}

/** Docker's, or Podman's where Docker isn't installed. */
async function engine(run: Run, args: string[]): Promise<string> {
	let ran = await run("docker", args);
	if (ran.code === null) ran = await run("podman", args);
	if (ran.code === null) throw new Error("neither Docker nor Podman is installed");
	if (ran.code !== 0) throw new Error(ran.stderr.trim().split("\n")[0] || "the command failed");
	return ran.stdout;
}

/** Docker prints a JSON object per line, Podman one array. */
function rows(out: string): Record<string, unknown>[] {
	if (out.trimStart().startsWith("[")) return JSON.parse(out);
	return out.split("\n").flatMap((line) => (line.trim() === "" ? [] : [JSON.parse(line)]));
}

export async function localImages(run: Run): Promise<string[]> {
	const names = rows(await engine(run, ["images", "--format", "{{json .}}"])).flatMap((row) => {
		if (Array.isArray(row.Names)) return row.Names.map(String);
		// Untagged: Docker says `<none>`, Podman leaves the names out.
		const untagged = [row.Repository, row.Tag].some((part) => part === undefined || part === "<none>");
		return untagged ? [] : [`${row.Repository}:${row.Tag}`];
	});
	return [...new Set(names)].sort();
}

export async function searchImages(run: Run, query: string): Promise<Found[]> {
	const out = await engine(run, ["search", "--limit", "100", "--no-trunc", "--format", "{{json .}}", "--", query]);
	return rows(out).map((row) => ({
		name: String(row.Name),
		description: String(row.Description ?? ""),
		stars: Number(row.StarCount ?? row.Stars ?? 0),
		official: ["true", "[OK]"].includes(String(row.IsOfficial ?? row.Official)),
	}));
}

/** A repository's path at Docker Hub, or undefined for one at another registry. */
export function hubRepository(name: string): string | undefined {
	const parts = name.replace(/^docker\.io\//, "").split("/");
	if (parts.length === 1) parts.unshift("library");
	const [space = "", repository = ""] = parts;
	const part = /^[a-z0-9][a-z0-9_-]*(?:[.][a-z0-9_-]+)*$/;
	if (parts.length !== 2 || space.includes(".") || !part.test(space) || !part.test(repository)) return undefined;
	return `${space}/${repository}`;
}

const ARCHITECTURE = process.arch === "x64" ? "amd64" : process.arch;

/** The newest versions of `name` whose names hold `filter`. */
export async function imageTags(name: string, filter: string, get: typeof fetch = fetch): Promise<Tag[]> {
	const repository = hubRepository(name);
	if (repository === undefined) throw new Error("only Docker Hub lists versions: type the tag yourself");
	const url = new URL(`https://hub.docker.com/v2/repositories/${repository}/tags`);
	url.searchParams.set("page_size", "25");
	if (filter !== "") url.searchParams.set("name", filter);
	const response = await get(url, { signal: AbortSignal.timeout(15_000) });
	if (!response.ok) throw new Error(`Docker Hub answered ${response.status}`);
	const body = (await response.json()) as {
		results: { name: string; images: { architecture: string; os: string; size: number }[] }[];
	};
	return body.results.map((tag) => ({
		name: tag.name,
		size: tag.images.find((image) => image.os === "linux" && image.architecture === ARCHITECTURE)?.size ?? 0,
	}));
}
