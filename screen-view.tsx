// A target's live screen: noVNC on the socket the server hands out, watching until the person takes control.

import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import RFB from "@novnc/novnc/core/rfb.js";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import {
	ArrowBackIcon,
	FullscreenExitIcon,
	FullscreenIcon,
	KeyboardIcon,
	LinkOffIcon,
	LockIcon,
	MouseIcon,
	RefreshIcon,
	VisibilityIcon,
} from "./icons.tsx";
import { messages } from "./messages.ts";
import css from "./web.module.css";

export interface ScreenViewProps {
	name: string;
	/** What it is and where, under the name. */
	what: string;
	/** The socket's address, good once; undefined when it was refused, which the page's error line says. */
	address: () => Promise<string | undefined>;
	onClose: () => void;
}

type Status = "connecting" | "connected" | "password" | "ended";

export function ScreenView({ name, what, address, onClose }: ScreenViewProps) {
	const { t } = useMessages(messages);
	const section = useRef<HTMLElement>(null);
	const target = useRef<HTMLDivElement>(null);
	const rfb = useRef<RFB>(undefined);
	const [control, setControl] = useState(false);
	const [status, setStatus] = useState<Status>("connecting");
	const [attempt, setAttempt] = useState(0);
	const [login, setLogin] = useState({ username: "", password: "" });
	/** Whether the server asks for a user too, not only a password. */
	const [named, setNamed] = useState(false);
	/** The machine's own width over height: the frame takes it, so nothing is left black beside the picture. */
	const [shape, setShape] = useState(4 / 3);
	const [full, setFull] = useState(false);
	const ask = useRef(address);
	ask.current = address;

	// biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` connects again.
	useEffect(() => {
		let closed = false;
		let opened: RFB | undefined;
		setStatus("connecting");
		setControl(false);
		void ask.current().then((url) => {
			if (closed || target.current === null) return;
			if (url === undefined) return setStatus("ended");
			const at = new URL(url, location.href);
			at.protocol = at.protocol === "https:" ? "wss:" : "ws:";
			opened = new RFB(target.current, at.href);
			opened.viewOnly = true;
			opened.scaleViewport = true;
			opened.background = "transparent";
			opened.addEventListener("connect", () => setStatus("connected"));
			opened.addEventListener("credentialsrequired", (event) => {
				const { types } = (event as CustomEvent<{ types: string[] }>).detail;
				setNamed(types.includes("username"));
				setStatus("password");
			});
			opened.addEventListener("disconnect", () => setStatus("ended"));
			rfb.current = opened;
		});
		return () => {
			closed = true;
			opened?.disconnect();
			rfb.current = undefined;
		};
	}, [attempt]);

	// The picture's size is the canvas's, and changes when the guest changes its resolution.
	useEffect(() => {
		if (status !== "connected") return;
		const measure = () => {
			const canvas = target.current?.querySelector("canvas");
			if (canvas && canvas.width > 0 && canvas.height > 0) setShape(canvas.width / canvas.height);
		};
		measure();
		const timer = setInterval(measure, 1000);
		return () => clearInterval(timer);
	}, [status]);

	useEffect(() => {
		const changed = () => setFull(document.fullscreenElement === section.current);
		document.addEventListener("fullscreenchange", changed);
		return () => document.removeEventListener("fullscreenchange", changed);
	}, []);

	const connected = status === "connected";
	return (
		<section ref={section} className={css.screen} data-tm-screen={status} data-control={control}>
			<header className={css.screenBar}>
				<button
					type="button"
					className={css.iconButton}
					data-tm-screen-close
					aria-label={t("close")}
					title={t("close")}
					onClick={onClose}
				>
					<ArrowBackIcon />
				</button>
				<div className={css.names}>
					<span className={css.name}>{name}</span>
					<span className={css.what}>{what}</span>
				</div>
				<output className={css.pill} data-status={status} data-control={control}>
					{t(control ? "controlling" : status)}
				</output>
				<div className={css.screenActions}>
					{connected && (
						<Button
							data-tm-control
							hierarchy={control ? "secondary" : "primary"}
							iconStart={control ? <VisibilityIcon /> : <MouseIcon />}
							onClick={() => {
								if (rfb.current === undefined) return;
								rfb.current.viewOnly = control;
								if (!control) rfb.current.focus();
								setControl(!control);
							}}
						>
							{t(control ? "watch" : "takeControl")}
						</Button>
					)}
					{control && connected && (
						// The browser keeps this one for its own machine; Windows wants it to sign in.
						<Button
							data-tm-cad
							hierarchy="secondary"
							iconStart={<KeyboardIcon />}
							onClick={() => rfb.current?.sendCtrlAltDel()}
						>
							Ctrl+Alt+Del
						</Button>
					)}
					<button
						type="button"
						className={css.iconButton}
						aria-label={t(full ? "leaveFullScreen" : "fullScreen")}
						title={t(full ? "leaveFullScreen" : "fullScreen")}
						onClick={() => {
							if (full) void document.exitFullscreen();
							else void section.current?.requestFullscreen();
						}}
					>
						{full ? <FullscreenExitIcon /> : <FullscreenIcon />}
					</button>
				</div>
			</header>
			<div className={css.stage} style={{ "--shape": shape } as CSSProperties}>
				<div className={css.display} ref={target} />
				{status === "connecting" && (
					<div className={css.overlay}>
						<span className={css.spinner} aria-hidden="true" />
						<p>{t("connecting")}</p>
					</div>
				)}
				{status === "ended" && (
					<div className={css.overlay}>
						<LinkOffIcon className={css.overlayIcon} />
						<p>{t("ended")}</p>
						<Button iconStart={<RefreshIcon />} onClick={() => setAttempt(attempt + 1)}>
							{t("reconnect")}
						</Button>
					</div>
				)}
				{status === "password" && (
					<div className={css.overlay}>
						<form
							className={css.signIn}
							onSubmit={(event) => {
								event.preventDefault();
								setStatus("connecting");
								rfb.current?.sendCredentials(login);
							}}
						>
							<LockIcon className={css.overlayIcon} />
							<p>{t("passwordHelp")}</p>
							{named && (
								<label className={css.field}>
									{t("user")}
									<input
										autoComplete="off"
										value={login.username}
										onChange={(e) => setLogin({ ...login, username: e.target.value })}
									/>
								</label>
							)}
							<label className={css.field}>
								{t("secret")}
								<input
									type="password"
									value={login.password}
									onChange={(e) => setLogin({ ...login, password: e.target.value })}
								/>
							</label>
							<Button type="submit">{t("connect")}</Button>
						</form>
					</div>
				)}
			</div>
		</section>
	);
}
