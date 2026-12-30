// Where to read about an image. Runs in the page: nothing here may need Node.

export interface Source {
	/** The registry's name, as people say it. */
	registry: string;
	/** Its page about the image; none where there is no address to be sure of. */
	url?: string;
}

/** Where `image` (a name, with or without its tag) comes from. */
export function sourceOf(image: string): Source {
	if (image.startsWith("images:")) {
		const path = image.slice("images:".length).replace(/^\/+|\/+$/g, "");
		return { registry: "LXC images", url: `https://images.linuxcontainers.org/images/${path}/` };
	}
	const name = image.split("@")[0]!.replace(/:[^/:]*$/, "");
	const parts = name.split("/");
	// A first part with a dot or a port is a registry's host; anything else is Docker Hub's.
	const host = parts.length > 1 && /[.:]|^localhost$/.test(parts[0]!) ? parts.shift()! : "docker.io";
	if (!parts.every((part) => /^[a-z0-9][\w.-]*$/i.test(part))) return { registry: host };
	const path = parts.join("/");
	if (host === "ghcr.io") return { registry: "GitHub", url: `https://ghcr.io/${path}` };
	if (host === "quay.io") return { registry: "Quay", url: `https://quay.io/repository/${path}` };
	if (host !== "docker.io") return { registry: host === "localhost" ? "Built here" : host };
	const [space, repository] = parts.length === 1 ? ["library", parts[0]] : parts;
	if (parts.length > 2) return { registry: "Docker Hub" };
	const page = space === "library" ? `_/${repository}` : `r/${space}/${repository}`;
	return { registry: "Docker Hub", url: `https://hub.docker.com/${page}` };
}

/** A count short enough for a list: 17886 is 17.9k. */
export function short(count: number): string {
	if (count < 1000) return String(count);
	const [by, unit] = count < 1_000_000 ? [1000, "k"] : [1_000_000, "M"];
	return `${(count / by).toFixed(1).replace(/\.0$/, "")}${unit}`;
}
