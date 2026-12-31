// Test Machines, as an app (also reached from Pi's Settings) and a session tab: targets grouped by the machine they are on, the images disposable
// containers may use, and a target's screen over both.
import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AppsIcon,
	appView,
	ErrorLine,
	homePath,
	PiSettings,
	useAction,
	useHeld,
	useLinkHref,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import { MachinesApp, Targets } from "./contract.ts";
import { MachinesPane } from "./contract.web.ts";
import { Hosts } from "./forms.tsx";
import { Hidden } from "./hidden.tsx";
import { AddIcon, ComputerIcon, DnsIcon, LayersIcon, SearchIcon, TerminalIcon, VisibilityOffIcon } from "./icons.tsx";
import { Images } from "./images.tsx";
import { messages } from "./messages.ts";
import { Pager, paged } from "./pager.tsx";
import { testMachinesPlugin } from "./plugin.ts";
import { ScreenView } from "./screen-view.tsx";
import { Setup, type SetupSession } from "./setup.tsx";
import { isMachine, isVm, type Listing, type Shown } from "./shown.ts";
import { KIND, type RowActions, TargetRow } from "./target-row.tsx";
import css from "./web.module.css";

export default defineFacet((_host, self) => {
	appView(self, { id: MachinesApp, title: messages.message("app"), icon: AppsIcon, component: MachinesPage });
	self.contribute(SessionParts, [
		sidePart({
			token: MachinesPane,
			title: messages.message("app"),
			icon: AppsIcon,
			component: MachinesTab,
			// What is typed and searched stays while another tab shows.
			keepMounted: true,
		}),
	]);
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: testMachinesPlugin.id("settings"), order: 20, component: SettingsRow },
	]);
	self.contribute(Translations, messages.translations);
});

/** A boot or shutdown takes a while and happens outside the page too: ask again this often. */
const POLL_MS = 5000;
/** While a machine is connecting or something is shutting down, the news is wanted sooner. */
const EAGER_MS = 1500;
/** A guest that ignores being asked to shut down stops being shown as doing it. */
const STOPPING_MS = 180_000;

const FILTERS = ["all", "vms", "containers", "running"] as const;
type Filter = (typeof FILTERS)[number];

function matches(target: Shown, filter: Filter, query: string): boolean {
	const kind =
		filter === "all" ||
		(filter === "vms" && isVm(target)) ||
		(filter === "containers" && !isVm(target) && !isMachine(target)) ||
		(filter === "running" && target.state === "running");
	const words = `${target.host} ${target.name} ${target.detail} ${KIND[target.provider]}`.toLowerCase();
	return kind && words.includes(query.trim().toLowerCase());
}

/** Pi's "This Pi → Test Machines" row, for owners: opens the page. */
function SettingsRow() {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	return (
		<ValueRow
			data={{ "data-tm-settings-row": "" }}
			Icon={AppsIcon}
			href={href(homePath([], MachinesApp))}
			label={t("app")}
		/>
	);
}

function MachinesPage() {
	return <Machines />;
}

function MachinesTab({ session, conversation }: SidePartProps<undefined>) {
	return <Machines into={{ session, conversation }} />;
}

/** `into`: the conversation a tab is beside, which can be asked to set a machine up. */
function Machines({ into }: { into?: SetupSession }) {
	const hold = useHeld(Targets, {}, []);
	const { t } = useMessages(messages);
	const remote = hold.kind === "ready" ? hold.held.plain : undefined;
	const [listing, setListing] = useState<Listing>();
	const [view, setView] = useState<"targets" | "images">("targets");
	const [filter, setFilter] = useState<Filter>("all");
	const [query, setQuery] = useState("");
	const [adding, setAdding] = useState(false);
	const [watched, setWatched] = useState<string>();
	const polling = useAction(remote);
	const action = useAction(remote);
	const looking = useAction(remote);
	// Its own, so that a machine being added holds up nothing else.
	const joining = useAction(remote);
	const [busy, setBusy] = useState("");
	const [joined, setJoined] = useState("");
	/** By target: when it was told to shut down. */
	const [told, setTold] = useState<Record<string, number>>({});
	const poll = polling.run;
	const refresh = useCallback(async () => {
		if (remote === undefined) return;
		const result = await poll((ctx) => remote.list({}, ctx));
		if (result.kind === "done") setListing(result.value);
	}, [remote, poll]);
	// A tab kept behind another asks nothing: its page has no box.
	const root = useRef<HTMLDivElement>(null);
	const stopping = (target: Shown) => target.state !== "off" && Date.now() - (told[target.id] ?? 0) < STOPPING_MS;
	const eager = listing !== undefined && (listing.connecting.length > 0 || listing.targets.some(stopping));
	useEffect(() => {
		void refresh();
		const timer = setInterval(
			() => {
				if (!document.hidden && root.current?.offsetParent !== null) void refresh();
			},
			eager ? EAGER_MS : POLL_MS,
		);
		return () => clearInterval(timer);
	}, [refresh, eager]);

	if (remote === undefined || listing === undefined) {
		const waiting = hold.kind === "loading" || remote !== undefined;
		return (
			<div className={css.page}>
				<output className={css.empty}>{t(waiting ? "loading" : "unavailable")}</output>
				{waiting && polling.error === undefined && <Skeleton rows={5} />}
				<ErrorLine text={polling.error} />
			</div>
		);
	}

	const error = action.error ?? joining.error ?? looking.error ?? polling.error;
	const shown = listing.targets.find((target) => target.id === watched);

	/** Runs one change, spinning the control `key` names until its answer is in. */
	const doing = async (key: string, work: Parameters<typeof action.run<void>>[0]) => {
		if (action.pending) return;
		setBusy(key);
		const result = await action.run(work);
		setBusy("");
		return result;
	};
	const hide = (ids: string[], hidden: boolean, key: string) =>
		doing(key, async (ctx) => setListing(await remote.hide({ ids, hidden }, ctx)));
	const act = async (id: string, verb: "start" | "stop" | "kill") => {
		const result = await doing(`${id}:${verb}`, async (ctx) =>
			setListing(await remote.act({ id, action: verb }, ctx)),
		);
		if (result?.kind === "done") setTold((all) => ({ ...all, [id]: verb === "stop" ? Date.now() : 0 }));
	};
	const host = async (name: string, added: boolean) => {
		if (joining.pending) return;
		setJoined(name);
		await joining.run(async (ctx) => setListing(await remote.host({ name, added }, ctx)));
		setJoined("");
	};
	// Shown as connecting from the press on, not from the server's answer.
	const added = joined !== "" && !listing.hosts.includes(joined) ? [joined] : [];
	const connecting = [...listing.connecting, ...added];
	const actions = (id: string): RowActions => ({
		onScreen: () => setWatched(id),
		onRelease: () => doing(`${id}:release`, async (ctx) => setListing(await remote.unclaim({ id }, ctx))),
		onRevertable: (allowed) =>
			doing(`${id}:revertable`, async (ctx) => setListing(await remote.revertable({ id, allowed }, ctx))),
		onHide: () => hide([id], true, `${id}:hide`),
		onNote: (note) => doing(`${id}:note`, async (ctx) => setListing(await remote.note({ id, note }, ctx))),
		onRemove: () => host(id.slice("ssh:".length), false),
		onGuest: (guest) =>
			doing(`${id}:guest`, async (ctx) => setListing(await remote.guest({ password: "", ...guest, id }, ctx))),
		onEnable: (enabled) =>
			doing(`${id}:${enabled ? "enable" : "disable"}`, async (ctx) =>
				setListing(await remote.enable({ id, enabled }, ctx)),
			),
		onAct: (verb) => act(id, verb),
	});
	const row = (target: Shown) => (
		<TargetRow
			key={target.id}
			target={target}
			pending={action.pending}
			busy={
				target.id === `ssh:${joined}`
					? "remove"
					: busy.startsWith(`${target.id}:`)
						? busy.slice(target.id.length + 1)
						: undefined
			}
			stopping={stopping(target)}
			setup={<Setup into={into} />}
			{...actions(target.id)}
		/>
	);
	const visible = listing.targets.filter((target) => !target.hidden);
	const on = visible.filter((target) => !isMachine(target) && target.state === "running").length;

	return (
		<div className={css.page} ref={root}>
			{watched !== undefined && (
				<ScreenView
					key={watched}
					name={shown?.name ?? watched}
					what={shown === undefined ? "" : [shown.host || t("thisDevice"), KIND[shown.provider]].join(" · ")}
					address={async () => {
						const result = await looking.run((ctx) => remote.screen({ id: watched }, ctx));
						return result.kind === "done" ? result.value.url : undefined;
					}}
					onClose={() => setWatched(undefined)}
				/>
			)}
			<ErrorLine text={error} />
			{/* Kept while a screen covers it: what was opened, turned to and unfolded is there on the way back. */}
			<div hidden={watched !== undefined}>
				<header className={css.header}>
					<div>
						<h1 className={css.title}>{t("app")}</h1>
						<p className={css.help}>{t("summary", on)}</p>
					</div>
					<div className={css.segments} role="tablist">
						{(["targets", "images"] as const).map((name) => (
							<button
								key={name}
								type="button"
								role="tab"
								data-tm-view={name}
								aria-selected={view === name}
								onClick={() => setView(name)}
							>
								{name === "targets" ? <ComputerIcon /> : <LayersIcon />}
								{t(name === "targets" ? "targets" : "imagesTab")}
							</button>
						))}
					</div>
				</header>
				{view === "images" ? (
					<Images
						images={listing.images}
						pending={action.pending || looking.pending}
						search={async (words) => {
							const result = await looking.run((ctx) => remote.search({ query: words }, ctx));
							return result.kind === "done" ? result.value : undefined;
						}}
						tags={async (name, narrowed) => {
							const result = await looking.run((ctx) => remote.tags({ name, filter: narrowed }, ctx));
							return result.kind === "done" ? result.value : undefined;
						}}
						onImage={async (image, allowed) => {
							await doing("image", async (ctx) => setListing(await remote.image({ image, allowed }, ctx)));
						}}
					/>
				) : (
					<>
						<div className={css.tools}>
							<label className={css.searchField}>
								<SearchIcon />
								<input
									type="search"
									data-tm-filter
									aria-label={t("find")}
									placeholder={t("find")}
									value={query}
									onChange={(event) => setQuery(event.target.value)}
								/>
							</label>
							<div className={css.chips}>
								{FILTERS.map((name) => (
									<button
										key={name}
										type="button"
										aria-pressed={filter === name}
										onClick={() => setFilter(name)}
									>
										{t(`filter_${name}`)}
									</button>
								))}
							</div>
						</div>
						{["", ...listing.hosts, ...added].map((host) => (
							<Group
								key={host}
								host={host}
								targets={visible.filter((target) => target.host === host)}
								problems={listing.problems.filter((problem) => problem.host === host)}
								filter={filter}
								query={query}
								row={row}
								connecting={connecting.includes(host)}
								pending={action.pending}
								busy={busy === `hide-all:${host}`}
								onHide={(ids) => hide(ids, true, `hide-all:${host}`)}
							/>
						))}
						<Hidden
							targets={listing.targets.filter((target) => target.hidden)}
							pending={action.pending}
							busy={busy.startsWith("unhide:") ? busy.slice(7) : undefined}
							onUnhide={(ids) => hide(ids, false, `unhide:${ids.length === 1 ? ids[0] : "all"}`)}
						/>
						<div className={css.add}>
							{adding ? (
								<Hosts
									hosts={listing.hosts.map((name) => {
										const itself = listing.targets.find((target) => target.id === `ssh:${name}`);
										return { name, online: itself?.state === "running", detail: itself?.detail ?? "" };
									})}
									names={listing.sshNames}
									pending={joining.pending}
									joining={joined}
									onHost={host}
									onClose={() => setAdding(false)}
								/>
							) : (
								<button
									type="button"
									className={css.addCard}
									data-tm-add-machine
									onClick={() => setAdding(true)}
								>
									<AddIcon />
									{t("addMachine")}
								</button>
							)}
						</div>
					</>
				)}
			</div>
		</div>
	);
}

/** The shape of rows that are coming. */
function Skeleton({ rows }: { rows: number }) {
	return (
		<div className={css.skeleton} aria-hidden="true">
			{["a", "b", "c", "d", "e"].slice(0, rows).map((at) => (
				<span key={at} />
			))}
		</div>
	);
}

/** One machine's targets: the enabled ones, and the view-only ones behind a button. */
function Group(props: {
	host: string;
	targets: Shown[];
	problems: Listing["problems"];
	filter: Filter;
	query: string;
	row: (target: Shown) => React.ReactNode;
	connecting: boolean;
	pending: boolean;
	busy: boolean;
	onHide: (ids: string[]) => void;
}) {
	const { host, targets, problems, filter, query, row, connecting } = props;
	// Hiding many at once takes a second press.
	const [sure, setSure] = useState(false);
	const { t } = useMessages(messages);
	const [all, setAll] = useState(false);
	// A changed search or filter starts again at the first page.
	const narrowed = `${filter}\n${query}`;
	const [turned, setTurned] = useState({ narrowed, page: 0 });
	const asked = turned.narrowed === narrowed ? turned.page : 0;
	const top = useRef<HTMLElement>(null);
	const found = targets.filter((target) => matches(target, filter, query));
	// Someone looking for a name is shown it, enabled or not. VMs are few: always shown.
	const shown = found.filter(
		(target) => all || query.trim() !== "" || target.enabled || isVm(target) || isMachine(target),
	);
	const hidden = found.length - shown.length;
	const viewOnly = found.flatMap((target) =>
		!target.enabled && !target.made && !isVm(target) && !isMachine(target) ? [target.id] : [],
	);
	const empty = !connecting && found.length === 0 && problems.length === 0;
	if (empty && (filter !== "all" || query !== "")) return null;
	// The machine itself first, then what is on, then by name.
	const rank = (target: Shown) => (isMachine(target) ? 0 : target.state === "running" ? 1 : 2);
	const sorted = [...shown].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
	const { page, pages, shown: onPage } = paged(sorted, asked);
	return (
		<section className={css.group} ref={top}>
			<h2 className={css.groupTitle}>
				{host === "" ? <TerminalIcon /> : <DnsIcon />}
				{host === "" ? t("thisDevice") : host}
			</h2>
			{connecting && (
				<div data-tm-connecting={host}>
					<output className={css.connecting}>
						<span className={css.spin} aria-hidden="true" />
						{t("connectingTo", host)}
					</output>
					<Skeleton rows={2} />
				</div>
			)}
			{problems.map((problem) => (
				<p className={css.problem} key={`${problem.provider}:${problem.message}`}>
					{KIND[problem.provider]}: {problem.message}
				</p>
			))}
			{sorted.length > 0 && <ul className={css.list}>{onPage.map(row)}</ul>}
			<Pager
				page={page}
				pages={pages}
				onTurn={(to) => {
					setTurned({ narrowed, page: to });
					top.current?.scrollIntoView({ block: "nearest" });
				}}
			/>
			{empty && <p className={css.empty}>{t("none")}</p>}
			{query.trim() === "" && (
				<div className={css.row}>
					{(hidden > 0 || all) && (
						<Button data-tm-all hierarchy="tertiary" density="compact" onClick={() => setAll(!all)}>
							{all ? t("hideHidden") : t("showHidden", hidden)}
						</Button>
					)}
					{viewOnly.length > 1 && (
						<Button
							data-tm-hide-all
							hierarchy="tertiary"
							density="compact"
							iconStart={<VisibilityOffIcon />}
							disabled={props.pending}
							pending={props.busy}
							onClick={() => {
								if (sure) props.onHide(viewOnly);
								setSure(!sure);
							}}
							onBlur={() => setSure(false)}
						>
							{t(sure ? "confirmHideAll" : "hideAll", viewOnly.length)}
						</Button>
					)}
				</div>
			)}
		</section>
	);
}
