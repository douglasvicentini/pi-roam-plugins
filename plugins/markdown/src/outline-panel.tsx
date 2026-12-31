// The outline: the document's headings, indented by level, the section the caret is in marked; a press moves the caret
// to the heading and scrolls it into view.

import { Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { messages } from "../messages.ts";
import type { TextSession } from "./live-editor.tsx";
import { currentHeading, headingsOf } from "./outline.ts";
import { useTextVersion } from "./placed-threads.ts";
import styles from "./view.module.css";

export function OutlinePanel({
	session,
	caret,
	onPick,
}: {
	readonly session: TextSession;
	/** Where the caret is: its section is marked. */
	readonly caret: number;
	readonly onPick: (from: number) => void;
}) {
	const { t } = useMessages(messages);
	const version = useTextVersion(session);
	const headings = useMemo(() => {
		void version;
		return headingsOf(session.text.toString());
	}, [session, version]);
	const current = currentHeading(headings, caret);
	if (headings.length === 0) return <Text className={styles.faded}>{t("noHeadings")}</Text>;
	return (
		<nav aria-label={t("outline")} className={styles.outline}>
			{headings.map((heading) => (
				<button
					aria-current={heading === current ? "location" : undefined}
					className={styles.heading}
					data-level={heading.level}
					data-markdown-heading=""
					key={heading.from}
					onClick={() => onPick(heading.from)}
					type="button"
				>
					{heading.text || "#".repeat(heading.level)}
				</button>
			))}
		</nav>
	);
}
