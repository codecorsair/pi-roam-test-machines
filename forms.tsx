// The page's two forms: the other machines, and how to get into a VM.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { AddIcon, CloseIcon, DeleteIcon, DnsIcon, ExpandMoreIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import type { Guest } from "./shown.ts";
import css from "./web.module.css";

export function Hosts(props: {
	/** The added machines, each as its own target shows it. */
	hosts: { name: string; online: boolean; detail: string }[];
	names: string[];
	pending: boolean;
	/** The machine being added or removed, whose control spins. */
	joining: string;
	onHost: (name: string, added: boolean) => void;
	onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState("");
	// Removing forgets everything allowed on the machine: a second press.
	const [leaving, setLeaving] = useState("");
	const added = new Set(props.hosts.map((host) => host.name));
	const typed = name.trim();
	const suggested = props.names.filter((other) => !added.has(other) && other.includes(typed));
	const add = (host: string) => {
		props.onHost(host, true);
		setName("");
	};
	return (
		<section className={css.panel} aria-label={t("addMachine")}>
			<header className={css.panelHead}>
				<div className={css.names}>
					<h2 className={css.panelTitle}>{t("addMachine")}</h2>
					<p className={css.help}>{t("addMachineHelp")}</p>
				</div>
				<button
					type="button"
					className={css.iconButton}
					aria-label={t("done")}
					title={t("done")}
					onClick={props.onClose}
				>
					<CloseIcon />
				</button>
			</header>
			<form
				className={css.tools}
				onSubmit={(event) => {
					event.preventDefault();
					if (typed !== "") add(typed);
				}}
			>
				<label className={css.searchField}>
					<DnsIcon />
					<input
						data-tm-host
						aria-label={t("sshName")}
						placeholder={t("sshName")}
						autoComplete="off"
						value={name}
						onChange={(event) => setName(event.target.value)}
					/>
				</label>
				<Button
					data-tm-host-add
					type="submit"
					iconStart={<AddIcon />}
					disabled={typed === ""}
					pending={props.joining !== "" && !added.has(props.joining)}
				>
					{t("add")}
				</Button>
			</form>
			{suggested.length > 0 && (
				<div>
					<h3 className={css.panelLabel}>{t("fromConfig")}</h3>
					<div className={css.chips}>
						{suggested.map((host) => (
							<button
								key={host}
								type="button"
								disabled={props.pending}
								aria-busy={props.joining === host}
								onClick={() => add(host)}
							>
								<AddIcon />
								{host}
							</button>
						))}
					</div>
				</div>
			)}
			{props.hosts.length > 0 && (
				<div>
					<h3 className={css.panelLabel}>{t("added")}</h3>
					<ul className={css.list}>
						{props.hosts.map((host) => (
							<li className={css.imageRow} key={host.name}>
								<span className={css.avatar} aria-hidden="true">
									<DnsIcon />
									<span className={css.dot} data-state={host.online ? "running" : "off"} />
								</span>
								<span className={css.names}>
									<span className={css.name}>{host.name}</span>
									<span className={css.what}>
										{[t(host.online ? "online" : "offline"), host.detail].filter(Boolean).join(" · ")}
									</span>
								</span>
								<Button
									hierarchy={leaving === host.name ? "secondary" : "tertiary"}
									semantic={leaving === host.name ? "negative" : "neutral"}
									iconStart={<DeleteIcon />}
									disabled={props.pending}
									pending={props.joining === host.name}
									onBlur={() => setLeaving("")}
									onClick={() => {
										if (leaving === host.name) props.onHost(host.name, false);
										setLeaving(leaving === host.name ? "" : host.name);
									}}
								>
									{t(leaving === host.name ? "confirmRemove" : "remove")}
								</Button>
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
}

export function GuestForm(props: { guest: Guest | null; pending: boolean; onSave: (guest: Guest) => void }) {
	const { t } = useMessages(messages);
	const [guest, setGuest] = useState<Required<Guest>>({ user: "", key: "", host: "", password: "", ...props.guest });
	const field = (name: keyof Required<Guest>) => (
		<label className={css.field}>
			{t(name === "password" ? "passwordFile" : name)}
			<input value={guest[name]} onChange={(event) => setGuest({ ...guest, [name]: event.target.value })} />
		</label>
	);
	return (
		<details className={css.guest}>
			<summary>
				<span className={css.names}>
					<span>{t("guest")}</span>
					<span className={css.hint}>
						{props.guest === null ? t("guestNotSet") : t("guestSet", props.guest.user)}
					</span>
				</span>
				<ExpandMoreIcon />
			</summary>
			<form
				className={css.form}
				onSubmit={(event) => {
					event.preventDefault();
					props.onSave(guest);
				}}
			>
				{field("user")}
				{field("key")}
				{field("host")}
				{field("password")}
				<Button type="submit" pending={props.pending}>
					{t("save")}
				</Button>
			</form>
		</details>
	);
}

export function NoteForm(props: { note: string; pending: boolean; onSave: (note: string) => void }) {
	const { t } = useMessages(messages);
	const [note, setNote] = useState(props.note);
	return (
		<form
			className={css.note}
			onSubmit={(event) => {
				event.preventDefault();
				props.onSave(note);
			}}
		>
			<label className={css.names}>
				<span>{t("whenToUse")}</span>
				<span className={css.hint}>{t("whenToUseHelp")}</span>
				<textarea
					data-tm-note
					rows={2}
					maxLength={500}
					placeholder={t("whenToUseExample")}
					value={note}
					onChange={(event) => setNote(event.target.value)}
				/>
			</label>
			{note !== props.note && (
				<Button data-tm-note-save type="submit" pending={props.pending}>
					{t("save")}
				</Button>
			)}
		</form>
	);
}
