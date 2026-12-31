// The document view: the live text in the live-preview editor, a bar over it, and a panel beside it (the outline, the
// comment threads or the history), kept per document in a page slot. On a narrow screen the panel takes the editor's
// place while it is open.

import { openSearchPanel } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type ThingViewProps,
	useCollabText,
	useErrorText,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cut, type DocumentId, type DocumentKind, DocumentText, QUOTE_MAX } from "../contract.ts";
import { messages } from "../messages.ts";
import { CommentsPanel } from "./comments-panel.tsx";
import { HistoryPanel } from "./history-panel.tsx";
import { LiveEditor, type OpenText } from "./live-editor.tsx";
import { MARKDOWN_EDITING } from "./markdown-editor.ts";
import { OutlinePanel } from "./outline-panel.tsx";
import { type Placed, usePlacedThreads } from "./placed-threads.ts";
import { CommentDraft, OpenPanel, type Panel } from "./slots.ts";
import { setThreadMarks, threadMarks } from "./thread-marks.ts";
import styles from "./view.module.css";

/** What the view reads of the document: its threads, live (the history panel holds the revisions while it shows). */
export const DOCUMENT_READ = ["threads"] as const;

export type DocumentHeld = ThingViewProps<typeof DocumentKind, typeof DOCUMENT_READ>["held"];

export function DocumentScreen({ workspace, thing, held }: ThingViewProps<typeof DocumentKind, typeof DOCUMENT_READ>) {
	const text = useCollabText(DocumentText, held.can.read, held.can.write);
	const errorText = useErrorText();
	switch (text.kind) {
		case "none":
		case "loading":
			return null;
		case "failed":
			return <ErrorLine text={errorText(text.error)} />;
		case "open":
			return <Document document={thing} held={held} text={text} workspace={workspace} />;
	}
}

/** A selection in the editor: where it is in the text shown. */
export type Selected = { readonly from: number; readonly to: number };

function Document({
	workspace,
	document,
	held,
	text,
}: {
	readonly workspace: WorkspaceId;
	readonly document: DocumentId;
	readonly held: DocumentHeld;
	readonly text: OpenText;
}) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [panel, setPanel] = usePageSlot(OpenPanel, document);
	const [draft, setDraft] = usePageSlot(CommentDraft, document);
	const [view, setView] = useState<EditorView>();
	const [selected, setSelected] = useState<Selected>();
	const [caret, setCaret] = useState(0);
	const [active, setActive] = useState<string>();
	const threads = held.data.threads;
	const placed = usePlacedThreads(text.session, threads, held.can.read);
	// The editor's extensions are made once: what they call is read through refs, the latest render's.
	const onThread = useRef((_id: string) => {});
	// The caret's place renders the view only while the outline shows it.
	const outlineShown = useRef(false);
	useLayoutEffect(() => {
		onThread.current = (id) => {
			setActive(id);
			setPanel("comments");
		};
		outlineShown.current = panel === "outline";
	});
	const extensions = useMemo<Extension>(
		() => [
			MARKDOWN_EDITING,
			threadMarks(onThread),
			EditorView.updateListener.of((update) => {
				if (!update.selectionSet && !update.docChanged) return;
				const { from, to, head } = update.state.selection.main;
				if (outlineShown.current) setCaret(head);
				setSelected((now) => (to > from ? (now?.from === from && now.to === to ? now : { from, to }) : undefined));
			}),
		],
		[],
	);
	useEffect(() => {
		view?.dispatch({ effects: setThreadMarks.of(marksOf(placed, active)) });
	}, [view, placed, active]);
	const toggle = (next: Panel) => setPanel((now) => (now === next ? "" : next));
	const startComment = () => {
		if (selected === undefined || view === undefined) return;
		const quote = cut(view.state.doc.sliceString(selected.from, selected.to), QUOTE_MAX);
		setDraft({ anchor: text.session.anchor(selected.from, selected.to), quote, text: "" });
		setPanel("comments");
	};
	const reveal = (from: number, to = from) => {
		if (view === undefined) return;
		view.dispatch({
			selection: { anchor: from, head: to },
			effects: EditorView.scrollIntoView(from, { y: "center" }),
		});
		if (narrow) setPanel("");
		view.focus();
	};
	const open = threads.filter((thread) => !thread.resolved).length;
	const panelShown = panel !== "";
	return (
		<div className={styles.view} data-markdown-view="">
			<div className={styles.bar} role="toolbar">
				<Button
					aria-pressed={panel === "outline"}
					className={styles.quiet}
					density="compact"
					hierarchy="tertiary"
					onClick={() => toggle("outline")}
				>
					{t("outline")}
				</Button>
				<Button
					aria-pressed={panel === "comments"}
					className={styles.quiet}
					data-markdown-comments-toggle=""
					density="compact"
					hierarchy="tertiary"
					onClick={() => toggle("comments")}
				>
					{t("commentsCount", open)}
				</Button>
				<Button
					aria-pressed={panel === "history"}
					className={styles.quiet}
					density="compact"
					hierarchy="tertiary"
					onClick={() => toggle("history")}
				>
					{t("history")}
				</Button>
				<span className={styles.spacer} />
				{view === undefined ? null : (
					<Button
						className={styles.quiet}
						density="compact"
						hierarchy="tertiary"
						onClick={() => openSearchPanel(view)}
						onMouseDown={keepFocus}
					>
						{t("find")}
					</Button>
				)}
				<Button
					data-markdown-comment=""
					density="compact"
					disabled={selected === undefined || draft !== null}
					hierarchy="secondary"
					onClick={startComment}
					onMouseDown={keepFocus}
				>
					{t("comment")}
				</Button>
			</div>
			<div className={styles.body} data-narrow={narrow ? "" : undefined}>
				<div className={styles.editor} hidden={narrow && panelShown}>
					<LiveEditor
						className={styles.source}
						extensions={extensions}
						label={t("source")}
						onView={setView}
						text={text}
					/>
				</div>
				{panel === "outline" ? (
					<aside className={styles.panel}>
						<OutlinePanel
							caret={view?.state.selection.main.head ?? caret}
							onPick={reveal}
							session={text.session}
						/>
					</aside>
				) : null}
				{panel === "comments" ? (
					<aside className={styles.panel}>
						<CommentsPanel
							active={active}
							document={document}
							draft={draft}
							held={held}
							onActive={(id, from) => {
								setActive(id);
								if (from !== undefined) reveal(from);
							}}
							onDraft={setDraft}
							placed={placed}
							session={text.session}
						/>
					</aside>
				) : null}
				{panel === "history" ? (
					<aside className={styles.panel}>
						<HistoryPanel document={document} session={text.session} workspace={workspace} />
					</aside>
				) : null}
			</div>
		</div>
	);
}

/** A press on a bar button keeps the editor's focus and selection. */
function keepFocus(event: { preventDefault(): void }): void {
	event.preventDefault();
}

function marksOf(placed: readonly Placed[], active: string | undefined) {
	return placed.flatMap(({ thread, place }) =>
		place.kind === "range" && !thread.resolved
			? [{ id: thread.id, from: place.from, to: place.to, active: thread.id === active }]
			: [],
	);
}
