// What this device needs before its screen can be shown, and a way to ask the session's agent to do it.
import { Button } from "@earendil-works/elanor-react";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { messages } from "./messages.ts";
import css from "./web.module.css";

export type SetupSession = Pick<SidePartProps<undefined>, "session" | "conversation">;

export function Setup({ into }: { into: SetupSession | undefined }) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	return (
		<div className={css.setup} data-tm-setup>
			<strong>{t("setupTitle")}</strong>
			<ol>
				<li>
					{t("setupInstall")}{" "}
					<a href="https://www.tightvnc.com/download.php" target="_blank" rel="noreferrer">
						tightvnc.com
					</a>
				</li>
				<li>{t("setupSettings")}</li>
			</ol>
			<span className={css.hint}>{t("setupAfter")}</span>
			{into !== undefined ? (
				<AskPi into={into} />
			) : (
				<>
					<span className={css.hint}>{t("setupNoSession")}</span>
					<details>
						<summary>{t("setupRequestShow")}</summary>
						<p>{t("setupRequest")}</p>
					</details>
					{navigator.clipboard !== undefined && (
						<Button
							hierarchy="secondary"
							onClick={() => void navigator.clipboard.writeText(t("setupRequest")).then(() => setCopied(true))}
						>
							{t(copied ? "copied" : "setupCopy")}
						</Button>
					)}
				</>
			)}
		</div>
	);
}

/** Sends the request into the conversation as the person's own message. */
function AskPi({ into }: { into: SetupSession }) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, into, []);
	const remote = hold.kind === "ready" ? hold.held.can.send : undefined;
	const sending = useAction(remote);
	const [sent, setSent] = useState(false);
	return (
		<>
			<Button
				data-tm-setup-ask
				hierarchy="primary"
				disabled={remote === undefined || sent || sending.pending}
				onClick={async () => {
					if (remote === undefined) return;
					// Not `randomUUID`: a page reached over plain HTTP hasn't got it.
					const requestId = `test-machines-setup-${Date.now()}-${Math.random().toString(36).slice(2)}`;
					const message = { parts: [t("setupRequest")], whenBusy: "followUp" as const, requestId };
					const result = await sending.run((ctx) => remote.submit(message, ctx));
					if (result.kind === "done") setSent(true);
				}}
			>
				{t(sent ? "setupSent" : "setupAsk")}
			</Button>
			<ErrorLine text={sending.error} />
		</>
	);
}
