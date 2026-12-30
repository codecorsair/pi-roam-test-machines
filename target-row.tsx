// One target in the list: what it is and whether it is on, its main action, and the rest behind a disclosure.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { GuestForm, NoteForm } from "./forms.tsx";
import {
	ComputerIcon,
	DeleteIcon,
	DeployedCodeIcon,
	DesktopWindowsIcon,
	DnsIcon,
	ExpandLessIcon,
	ExpandMoreIcon,
	LaptopMacIcon,
	LockIcon,
	LockOpenIcon,
	PlayArrowIcon,
	PowerSettingsNewIcon,
	StopIcon,
	VisibilityOffIcon,
} from "./icons.tsx";
import { messages } from "./messages.ts";
import { type Action, type Guest, isMachine, isVm, type Shown } from "./shown.ts";
import css from "./web.module.css";

export const KIND = {
	libvirt: "VM",
	tart: "VM",
	docker: "Docker",
	podman: "Podman",
	incus: "LXC",
	ssh: "SSH",
	host: "Desktop",
} as const;

/** What a target is, at a glance. */
function iconOf(target: Shown) {
	if (isVm(target)) return ComputerIcon;
	if (target.provider === "host") return DesktopWindowsIcon;
	if (target.provider !== "ssh") return DeployedCodeIcon;
	return /^Darwin/.test(target.detail) ? LaptopMacIcon : DnsIcon;
}

export interface RowActions {
	onEnable: (enabled: boolean) => void;
	onHide: () => void;
	onNote: (note: string) => void;
	/** A machine only: takes it off the list, with everything allowed on it. */
	onRemove: () => void;
	onAct: (action: Action) => void;
	onScreen: () => void;
	onRelease: () => void;
	onRevertable: (allowed: boolean) => void;
	onGuest: (guest: Guest) => void;
}

export interface RowProps extends RowActions {
	target: Shown;
	/** Some call is out: nothing else is taken. */
	pending: boolean;
	/** The action of this row's that is out, which spins. */
	busy: string | undefined;
	/** It was told to shut down and is still on. */
	stopping: boolean;
	/** Shown under a target that has to be set up before it is of use. */
	setup?: React.ReactNode;
}

export function TargetRow({ target, pending, busy, stopping, setup, ...actions }: RowProps) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	// Forcing off loses what the guest hasn't written: a second press.
	const [sure, setSure] = useState(false);
	const machine = isMachine(target);
	const here = target.provider === "host";
	const running = target.state === "running";
	const screen = running && !target.needsSetup && (isVm(target) || here || /^Darwin/.test(target.detail));
	const snapshots = isVm(target) || (target.provider === "incus" && !target.made);
	// A VM's words for its state repeat the badge, and a bare image id says nothing.
	const detail = target.provider === "libvirt" || /^[0-9a-f]{12}$/.test(target.detail) ? "" : target.detail;
	const what = [KIND[target.provider], machine ? "" : target.group, detail].filter(Boolean).join(" · ");

	const Icon = iconOf(target);
	const facts = [
		[t("factKind"), t(`kind_${target.provider}`)],
		[t("factWhere"), target.host || t("thisDevice")],
		[t(machine ? "factSystem" : "factImage"), target.provider === "libvirt" ? "" : target.detail],
		[t("factProject"), target.provider === "libvirt" ? "" : target.group],
	].filter(([, value]) => value !== "") as [string, string][];

	return (
		<li className={css.item} data-tm-target={target.id} data-tm-state={target.state} data-stopping={stopping}>
			<div className={css.line}>
				<button
					type="button"
					className={css.identity}
					data-tm-more={target.id}
					aria-expanded={open}
					onClick={() => setOpen(!open)}
				>
					<span className={css.avatar} aria-hidden="true">
						<Icon />
						<span className={css.dot} data-state={stopping ? "stopping" : target.state} />
					</span>
					<span className={css.names}>
						<span className={css.name}>
							{target.name}
							{target.claimed && <span className={css.badge}>{t("inUse")}</span>}
							{target.made && <span className={css.badge}>{t("disposable")}</span>}
						</span>
						<span className={css.what}>
							{stopping
								? t("stopping")
								: t(machine ? (target.state === "off" ? "offline" : "online") : target.state)}
							{what !== "" && ` · ${what}`}
						</span>
					</span>
					<span className={css.chevron} aria-hidden="true">
						{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
					</span>
				</button>
				<div className={css.quick}>
					{!target.enabled ? (
						<Button
							hierarchy="tertiary"
							iconStart={<LockOpenIcon />}
							data-tm-action="enable"
							disabled={pending}
							pending={busy === "enable"}
							onClick={() => actions.onEnable(true)}
						>
							{t("enable")}
						</Button>
					) : (
						<>
							{screen && (
								<Button
									hierarchy="secondary"
									iconStart={<DesktopWindowsIcon />}
									data-tm-action="screen"
									onClick={actions.onScreen}
								>
									{t("screen")}
								</Button>
							)}
							{!machine && (target.state === "off" || target.state === "paused") && (
								<Button
									hierarchy="secondary"
									iconStart={<PlayArrowIcon />}
									data-tm-action="start"
									disabled={pending}
									pending={busy === "start"}
									onClick={() => actions.onAct("start")}
								>
									{t("start")}
								</Button>
							)}
							{!machine && running && (
								<Button
									hierarchy="tertiary"
									data-tm-action="stop"
									disabled={pending || stopping}
									pending={busy === "stop"}
									aria-label={t("stop")}
									title={t("stop")}
									onClick={() => actions.onAct("stop")}
								>
									<StopIcon />
								</Button>
							)}
						</>
					)}
				</div>
			</div>
			{target.needsSetup && setup}
			{open && (
				<div className={css.details}>
					<dl className={css.facts}>
						{facts.map(([label, value]) => (
							<div key={label}>
								<dt>{label}</dt>
								<dd>{value}</dd>
							</div>
						))}
					</dl>
					{target.claimed && (
						<div className={css.notice} data-tone="busy">
							<span>{t("claimed")}</span>
							<Button
								hierarchy="secondary"
								disabled={pending}
								pending={busy === "release"}
								onClick={actions.onRelease}
							>
								{t("release")}
							</Button>
						</div>
					)}
					{!target.enabled && (
						<div className={css.notice}>
							<LockIcon />
							<span>{t("viewOnlyHelp")}</span>
						</div>
					)}
					<NoteForm note={target.note} pending={pending} onSave={actions.onNote} />
					{target.enabled && snapshots && (
						<label className={css.setting}>
							<span className={css.names}>
								<span>{t("revertable")}</span>
								<span className={css.hint}>{t("revertableHelp")}</span>
							</span>
							<input
								type="checkbox"
								role="switch"
								aria-checked={target.revertable}
								className={css.switch}
								checked={target.revertable}
								disabled={pending}
								onChange={(event) => actions.onRevertable(event.target.checked)}
							/>
						</label>
					)}
					{target.enabled && isVm(target) && (
						<GuestForm guest={target.guest} pending={pending} onSave={actions.onGuest} />
					)}
					<div className={css.footer}>
						{target.enabled && (
							<Button
								hierarchy="tertiary"
								iconStart={<LockIcon />}
								disabled={pending}
								pending={busy === "disable"}
								onClick={() => actions.onEnable(false)}
							>
								{t("disable")}
							</Button>
						)}
						{!machine && !target.made && (
							<Button
								data-tm-hide
								hierarchy="tertiary"
								iconStart={<VisibilityOffIcon />}
								disabled={pending}
								pending={busy === "hide"}
								onClick={actions.onHide}
							>
								{t("hide")}
							</Button>
						)}
						<span className={css.spacer} />
						{target.made && (
							<Button
								hierarchy="secondary"
								semantic="negative"
								iconStart={<DeleteIcon />}
								disabled={pending}
								pending={busy === "release"}
								onClick={actions.onRelease}
							>
								{t("removeContainer")}
							</Button>
						)}
						{target.enabled && !machine && target.state !== "off" && (
							<Button
								hierarchy="secondary"
								semantic="negative"
								iconStart={<PowerSettingsNewIcon />}
								disabled={pending}
								pending={busy === "kill"}
								onBlur={() => setSure(false)}
								onClick={() => {
									if (sure) actions.onAct("kill");
									setSure(!sure);
								}}
							>
								{t(sure ? "confirmKill" : "kill")}
							</Button>
						)}
						{target.provider === "ssh" && (
							<Button
								data-tm-remove
								hierarchy="secondary"
								semantic="negative"
								iconStart={<DeleteIcon />}
								disabled={pending}
								pending={busy === "remove"}
								onBlur={() => setSure(false)}
								onClick={() => {
									if (sure) actions.onRemove();
									setSure(!sure);
								}}
							>
								{t(sure ? "confirmRemove" : "removeMachine")}
							</Button>
						)}
					</div>
				</div>
			)}
		</li>
	);
}
