// Ten to a page, with the way back and forth, for every list that can grow long.
import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { ChevronLeftIcon, ChevronRightIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import css from "./web.module.css";

export const PAGE = 10;

/** The items of page `asked`, or of the last one there is when the list got shorter, and where that is. */
export function paged<T>(items: T[], asked: number) {
	const pages = Math.max(1, Math.ceil(items.length / PAGE));
	const page = Math.min(asked, pages - 1);
	return { page, pages, shown: items.slice(page * PAGE, (page + 1) * PAGE) };
}

export function Pager({ page, pages, onTurn }: { page: number; pages: number; onTurn: (page: number) => void }) {
	const { t } = useMessages(messages);
	if (pages < 2) return null;
	return (
		<nav className={css.pager} aria-label={t("pages")}>
			<Button
				data-tm-previous
				hierarchy="secondary"
				iconStart={<ChevronLeftIcon />}
				disabled={page === 0}
				onClick={() => onTurn(page - 1)}
			>
				{t("previous")}
			</Button>
			<span className={css.what}>{t("pageOf", page + 1, pages)}</span>
			<Button
				data-tm-next
				hierarchy="secondary"
				iconEnd={<ChevronRightIcon />}
				disabled={page === pages - 1}
				onClick={() => onTurn(page + 1)}
			>
				{t("next")}
			</Button>
		</nav>
	);
}
