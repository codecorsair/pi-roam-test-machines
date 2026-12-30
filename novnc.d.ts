// noVNC ships no types: the part the screen uses. Pinned to 1.4: later ones use a top-level await, which a page script
// can't have.
declare module "@novnc/novnc/core/rfb.js" {
	export default class RFB extends EventTarget {
		constructor(target: HTMLElement, url: string);
		viewOnly: boolean;
		scaleViewport: boolean;
		background: string;
		disconnect(): void;
		focus(): void;
		sendCtrlAltDel(): void;
		sendCredentials(credentials: { username?: string; password?: string }): void;
	}
}
