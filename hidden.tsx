// What a person took off the page, closed until asked for, each with its way back.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { VisibilityIcon, VisibilityOffIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { Pager, paged } from "./pager.tsx";
import type { Shown } from "./shown.ts";
import { KIND } from "./target-row.tsx";
import css from "./web.module.css";

export function Hidden(props: {
	targets: Shown[];
	pending: boolean;
	/** The id being unhidden, or `all`. */
	busy: string | undefined;
	onUnhide: (ids: string[]) => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const [asked, setAsked] = useState(0);
	if (props.targets.length === 0) return null;
	const { page, pages, shown } = paged(props.targets, asked);
	return (
		<section className={css.group}>
			<Button
				data-tm-hidden
				hierarchy="tertiary"
				iconStart={<VisibilityOffIcon />}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{open ? t("hideHiddenTargets") : t("showHiddenTargets", props.targets.length)}
			</Button>
			{open && (
				<>
					<h2 className={css.groupTitle}>{t("hiddenTitle")}</h2>
					<p className={css.help}>{t("hiddenHelp")}</p>
					<ul className={css.list}>
						{shown.map((target) => (
							<li className={css.imageRow} key={target.id} data-tm-hidden-target={target.id}>
								<span className={css.names}>
									<span className={css.name}>{target.name}</span>
									<span className={css.what}>
										{[target.host || t("thisDevice"), KIND[target.provider]].join(" · ")}
									</span>
								</span>
								<Button
									data-tm-unhide
									hierarchy="tertiary"
									iconStart={<VisibilityIcon />}
									disabled={props.pending}
									pending={props.busy === target.id}
									onClick={() => props.onUnhide([target.id])}
								>
									{t("unhide")}
								</Button>
							</li>
						))}
					</ul>
					<Pager page={page} pages={pages} onTurn={setAsked} />
					{props.targets.length > 1 && (
						<Button
							data-tm-unhide-all
							hierarchy="tertiary"
							iconStart={<VisibilityIcon />}
							disabled={props.pending}
							pending={props.busy === "all"}
							onClick={() => props.onUnhide(props.targets.map((target) => target.id))}
						>
							{t("unhideAll")}
						</Button>
					)}
				</>
			)}
		</section>
	);
}
