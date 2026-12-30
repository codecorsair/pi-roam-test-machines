// What the page holds of the server's listing.
import type { Action, Guest, Problem, Target } from "./providers.ts";

export type { Action, Guest };

/** Whether it is a VM. (The server's own test of it is in a module the page can't load.) */
export const isVm = ({ provider }: { provider: Target["provider"] }) => provider === "libvirt" || provider === "tart";
/** A machine itself, not something on one: never started, stopped or hidden away with containers. */
export const isMachine = ({ provider }: { provider: Target["provider"] }) => provider === "ssh" || provider === "host";

export type Shown = Target & {
	enabled: boolean;
	hidden: boolean;
	claimed: boolean;
	revertable: boolean;
	guest: Guest | null;
	note: string;
	needsSetup: boolean;
};
export type Listing = {
	targets: Shown[];
	images: string[];
	hosts: string[];
	connecting: string[];
	sshNames: string[];
	problems: (Problem & { host: string })[];
};
