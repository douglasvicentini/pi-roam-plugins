// The history beside the text: the revisions, the newest first, each by who made it (a person's name, an agent's
// session) and when; a press shows what it changed from the one before, or what changed since it (`Compare with now`).
// A writer restores one: the text becomes it again, as a new revision.

import { Button, Text } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { diffLines } from "diff";
import { useMemo, useState } from "react";
import { type DocumentId, DocumentKind, type RevisionRow } from "../contract.ts";
import { messages } from "../messages.ts";
import type { TextSession } from "./live-editor.tsx";
import { useCallerNames } from "./names.ts";
import styles from "./view.module.css";

const REVISIONS = ["revisions"] as const;
const NO_ROWS: readonly RevisionRow[] = [];

/** A diff shown: the revision pressed, the texts compared, and whether against the text now. */
type Shown = { readonly n: number; readonly before: string; readonly after: string; readonly now: boolean };

export function HistoryPanel({
	workspace,
	document,
	session,
}: {
	readonly workspace: WorkspaceId;
	readonly document: DocumentId;
	readonly session: TextSession;
}) {
	const { t } = useMessages(messages);
	const hold = useThing(DocumentKind, workspace, document, REVISIONS);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const write = held?.can.write;
	const rows = held?.data.revisions ?? NO_ROWS;
	const loading = useAction(read);
	const restoring = useAction(write);
	const [shown, setShown] = useState<Shown>();
	const [confirming, setConfirming] = useState<number>();
	const callerName = useCallerNames(rows.map(({ by }) => by));
	const name = (row: RevisionRow) => callerName(row.by, row.name);
	const kindText = useKindText();
	if (read === undefined) return null;
	const show = (row: RevisionRow, now: boolean) =>
		void loading.run(async (ctx) => {
			const { text } = await read.readRevision({ n: row.n }, ctx);
			if (now) {
				setShown({ n: row.n, before: text, after: session.text.toString(), now });
				return;
			}
			// The one before, whether listed or not; an empty text once it is out of the history.
			const before =
				row.n === 1
					? ""
					: await read.readRevision({ n: row.n - 1 }, ctx).then(
							({ text: older }) => older,
							() => "",
						);
			setShown({ n: row.n, before, after: text, now });
		});
	return (
		<section aria-label={t("history")} className={styles.history} data-markdown-history={rows.length}>
			{rows.length === 0 ? <Text className={styles.faded}>{t("noHistory")}</Text> : null}
			<ol className={styles.revisions}>
				{rows.map((row) => (
					<li data-active={shown?.n === row.n ? "" : undefined} key={row.n}>
						<button
							className={styles.revision}
							data-markdown-revision={row.n}
							onClick={() => show(row, false)}
							type="button"
						>
							<Text className={styles.author}>{name(row)}</Text>
							<Text className={styles.faded}>
								{kindText(row)} · {when(row.at)}
							</Text>
						</button>
					</li>
				))}
			</ol>
			<ErrorLine text={loading.error ?? restoring.error} />
			{shown === undefined ? null : (
				<div className={styles.diffPane}>
					<div className={styles.actions}>
						<Button
							className={styles.quiet}
							density="compact"
							hierarchy="tertiary"
							onClick={() => {
								const row = rows.find(({ n }) => n === shown.n);
								if (row !== undefined) show(row, !shown.now);
							}}
						>
							{shown.now ? t("comparePrevious") : t("compareNow")}
						</Button>
						{write === undefined ? null : confirming === shown.n ? (
							<>
								<Button
									className={styles.quiet}
									density="compact"
									hierarchy="tertiary"
									onClick={() => setConfirming(undefined)}
								>
									{t("cancel")}
								</Button>
								<Button
									data-markdown-restore-confirm=""
									density="compact"
									disabled={restoring.pending}
									onClick={() =>
										void restoring
											.run((ctx) => write.restore({ n: shown.n }, ctx))
											.then((done) => {
												if (done.kind === "done") setConfirming(undefined);
											})
									}
								>
									{t("restoreConfirm", shown.n)}
								</Button>
							</>
						) : (
							<Button density="compact" hierarchy="secondary" onClick={() => setConfirming(shown.n)}>
								{t("restore")}
							</Button>
						)}
					</div>
					<Diff after={shown.after} before={shown.before} />
				</div>
			)}
		</section>
	);
}

/** Unchanged stretches longer than this show as a count of lines, keeping `CONTEXT` lines on each side. */
const FOLD_AT = 8;
const CONTEXT = 2;

function Diff({ before, after }: { readonly before: string; readonly after: string }) {
	const { t } = useMessages(messages);
	const rows = useMemo(() => diffRows(before, after), [before, after]);
	if (rows.every((row) => row.kind === "same" || row.kind === "fold"))
		return <Text className={styles.faded}>{t("noChange")}</Text>;
	const classes = { added: styles.added, removed: styles.removed, fold: styles.folded, same: undefined };
	return (
		<pre className={styles.diff} data-markdown-diff="" data-selectable="">
			{rows.map((row) => (
				<span className={classes[row.kind]} key={row.key}>
					{row.kind === "fold" ? `  ${t("unchangedLines", row.hidden)}\n` : `${SIGNS[row.kind]} ${row.text}\n`}
				</span>
			))}
		</pre>
	);
}

const SIGNS = { added: "+", removed: "-", same: " " } as const;

type DiffRow =
	| { readonly kind: "added" | "removed" | "same"; readonly key: string; readonly text: string }
	| { readonly kind: "fold"; readonly key: string; readonly hidden: number };

/**
 * The lines of `before` and `after`, each kept, added or removed; an unchanged stretch longer than `FOLD_AT` folded to
 * its count but for `CONTEXT` lines next to a change. Each row keyed by its line numbers in the two texts.
 */
export function diffRows(before: string, after: string): DiffRow[] {
	const rows: DiffRow[] = [];
	let old = 0;
	let next = 0;
	const parts = diffLines(before, after);
	parts.forEach((part, index) => {
		const lines = part.value.replace(/\n$/, "").split("\n");
		if (part.added || part.removed) {
			for (const text of lines) {
				const key = part.added ? `+${next++}` : `-${old++}`;
				rows.push({ kind: part.added ? "added" : "removed", key, text });
			}
			return;
		}
		const keep = (text: string) => rows.push({ kind: "same", key: `=${old++}:${next++}`, text });
		if (lines.length <= FOLD_AT) {
			lines.forEach(keep);
			return;
		}
		const head = index === 0 ? [] : lines.slice(0, CONTEXT);
		const tail = index === parts.length - 1 ? [] : lines.slice(-CONTEXT);
		const hidden = lines.length - head.length - tail.length;
		head.forEach(keep);
		rows.push({ kind: "fold", key: `~${old}:${next}`, hidden });
		old += hidden;
		next += hidden;
		tail.forEach(keep);
	});
	return rows;
}

function useKindText(): (row: RevisionRow) => string {
	const { t } = useMessages(messages);
	return (row) => {
		if (row.kind === "restore") return t("restored", row.from ?? 0);
		return row.kind === "typing" ? t("typed") : t("edited");
	};
}

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** When, said relatively: seconds to days ago, then the date. */
function when(at: number): string {
	const seconds = Math.round((at - Date.now()) / 1000);
	if (Math.abs(seconds) < 60) return RELATIVE.format(seconds, "second");
	const minutes = Math.round(seconds / 60);
	if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, "minute");
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 24) return RELATIVE.format(hours, "hour");
	const days = Math.round(hours / 24);
	if (Math.abs(days) < 7) return RELATIVE.format(days, "day");
	return new Date(at).toLocaleDateString();
}
