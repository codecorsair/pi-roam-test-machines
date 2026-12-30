// The images disposable containers may be made from: the allowed ones, a search of this device and the registry, a
// found image's versions, and a name typed whole for what neither lists. Every name leads to the image's own page.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useRef, useState } from "react";
import {
	AddIcon,
	CheckIcon,
	DeleteIcon,
	ExpandLessIcon,
	ExpandMoreIcon,
	OpenInNewIcon,
	SearchIcon,
	StarIcon,
	VerifiedIcon,
} from "./icons.tsx";
import type { Found, Tag } from "./images.ts";
import { short, sourceOf } from "./links.ts";
import { messages } from "./messages.ts";
import { Pager, paged } from "./pager.tsx";
import css from "./web.module.css";

export interface ImagesProps {
	images: string[];
	pending: boolean;
	onImage: (image: string, allowed: boolean) => Promise<void>;
	/** Both answer undefined when the call failed, which the page's error line says. */
	search: (query: string) => Promise<{ local: string[]; found: Found[] } | undefined>;
	tags: (name: string, filter: string) => Promise<Tag[] | undefined>;
}

/** An image's name, a link to read about it where its registry has a page. */
function Name({ image }: { image: string }) {
	const { url } = sourceOf(image);
	if (url === undefined) return <span className={css.imageName}>{image}</span>;
	return (
		<a className={css.imageName} href={url} target="_blank" rel="noreferrer">
			{image}
			<OpenInNewIcon aria-hidden="true" />
		</a>
	);
}

export function Images({ images, pending, onImage, search, tags }: ImagesProps) {
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<{ query: string; local: string[]; found: Found[] }>();
	const [page, setPage] = useState(0);
	const top = useRef<HTMLElement>(null);
	/** What the call that is out was asked by, which spins. */
	const [working, setWorking] = useState("");
	async function spin<T>(key: string, work: Promise<T>): Promise<T> {
		setWorking(key);
		try {
			return await work;
		} finally {
			setWorking("");
		}
	}
	const [chosen, setChosen] = useState<{ name: string; filter: string; tags: Tag[] }>();

	async function submit(event: FormEvent) {
		event.preventDefault();
		setChosen(undefined);
		setPage(0);
		const words = query.trim();
		const found = await spin("search", search(words));
		if (found !== undefined) setResults({ query: words, ...found });
	}
	async function versions(name: string, filter: string) {
		const listed = await spin(`versions:${name}`, tags(name, filter));
		if (listed !== undefined) setChosen({ name, filter, tags: listed });
	}
	const add = (image: string, label = t("add")) =>
		images.includes(image) ? (
			<span className={css.added}>
				<CheckIcon />
				{t("added")}
			</span>
		) : (
			<Button
				data-tm-add={image}
				hierarchy="secondary"
				iconStart={<AddIcon />}
				disabled={pending}
				pending={working === `add:${image}`}
				onClick={() => spin(`add:${image}`, onImage(image, true))}
			>
				{label}
			</Button>
		);
	/** An image by its full name, with where it is from and one action. */
	const row = (image: string, action: React.ReactNode) => (
		<li className={css.imageRow} key={image}>
			<span className={css.names}>
				<Name image={image} />
				<span className={css.what}>{sourceOf(image).registry}</span>
			</span>
			{action}
		</li>
	);
	/** Another page is read from its start. */
	function turn(to: number) {
		setChosen(undefined);
		setPage(to);
		top.current?.scrollIntoView({ block: "start" });
	}
	const shown = paged(results?.found ?? [], page);
	const local = results?.local.filter((name) => name.includes(results.query)) ?? [];
	// What is typed with a tag or a registry is a whole name: it can be added without a search.
	const typed = query.trim();

	return (
		<>
			<section className={css.group}>
				<h2 className={css.groupTitle}>{t("allowed")}</h2>
				<p className={css.help}>{t("imagesHelp")}</p>
				{images.length === 0 ? (
					<p className={css.emptyBox}>{t("noImages")}</p>
				) : (
					<ul className={css.list}>
						{images.map((image) =>
							row(
								image,
								<Button
									hierarchy="tertiary"
									iconStart={<DeleteIcon />}
									disabled={pending}
									pending={working === `remove:${image}`}
									onClick={() => spin(`remove:${image}`, onImage(image, false))}
								>
									{t("remove")}
								</Button>,
							),
						)}
					</ul>
				)}
			</section>
			<section className={css.group}>
				<h2 className={css.groupTitle}>{t("addImage")}</h2>
				<form className={css.tools} onSubmit={submit}>
					<input
						data-tm-query
						className={css.input}
						type="search"
						aria-label={t("search")}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t("searchHint")}
					/>
					<Button
						data-tm-search
						iconStart={<SearchIcon />}
						type="submit"
						pending={working === "search"}
						disabled={pending || typed === ""}
					>
						{t("search")}
					</Button>
				</form>
				<p className={css.help}>{t("sourcesHelp")}</p>
				{/[:/]/.test(typed) && <ul className={css.list}>{row(typed, add(typed))}</ul>}
			</section>
			{local.length > 0 && (
				<section className={css.group}>
					<h2 className={css.groupTitle}>{t("local")}</h2>
					<ul className={css.list}>{local.map((image) => row(image, add(image)))}</ul>
				</section>
			)}
			{results !== undefined && results.query !== "" && (
				<section className={css.group} ref={top}>
					<h2 className={css.groupTitle}>{t("registry")}</h2>
					{results.found.length === 0 && <p className={css.emptyBox}>{t("noImagesFound")}</p>}
					<ul className={css.results}>
						{shown.shown.map((image) => {
							const open = chosen?.name === image.name;
							return (
								<li className={css.result} key={image.name}>
									<div className={css.resultHead}>
										<Name image={image.name} />
										{image.official && (
											<span className={css.official}>
												<VerifiedIcon />
												{t("official")}
											</span>
										)}
										<span className={css.stars}>
											<StarIcon />
											{short(image.stars)}
										</span>
									</div>
									{image.description !== "" && <p className={css.description}>{image.description}</p>}
									<div className={css.row}>
										{add(`${image.name}:latest`, t("addLatest"))}
										<Button
											hierarchy="tertiary"
											aria-expanded={open}
											iconEnd={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
											disabled={pending}
											pending={working === `versions:${image.name}`}
											onClick={() => (open ? setChosen(undefined) : versions(image.name, ""))}
										>
											{t("versions")}
										</Button>
									</div>
									{open && (
										<div className={css.tags}>
											<input
												className={css.input}
												aria-label={t("filter")}
												placeholder={t("filter")}
												value={chosen.filter}
												onChange={(event) => setChosen({ ...chosen, filter: event.target.value })}
												onKeyDown={(event) => {
													if (event.key === "Enter") versions(chosen.name, chosen.filter);
												}}
											/>
											<ul className={css.tagList}>
												{chosen.tags.map((tag) => (
													<li key={tag.name}>
														<code>{tag.name}</code>
														<span className={css.what}>
															{tag.size > 0 ? `${Math.ceil(tag.size / 1e6)} MB` : ""}
														</span>
														{add(`${image.name}:${tag.name}`)}
													</li>
												))}
											</ul>
										</div>
									)}
								</li>
							);
						})}
					</ul>
					<Pager page={shown.page} pages={shown.pages} onTurn={turn} />
				</section>
			)}
		</>
	);
}
