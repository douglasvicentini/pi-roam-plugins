// A CodeMirror 6 editor over an open shared text (`useCollabText`), as the base's `TextEditor` binds one, with the
// extensions the caller adds (the live preview, find, comment marks). The person's edits go to the session at once;
// the session's changes (others' edits, a correction) are applied as change sets, never by setting the whole text;
// others' cursors show in their colours with their names.
//
// CodeMirror here is the plugin's own copy, pinned to the base's version: the session speaks in the base's
// `ChangeSet`s, so changes cross between the two copies as JSON (`toJSON`/`fromJSON`), never as objects (a change set
// of the other copy fails CodeMirror's `instanceof` checks). The document splits lines at `\n` only, as the session's
// text does, so positions agree.

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
	Annotation,
	ChangeSet,
	Compartment,
	EditorState,
	type Extension,
	type Range,
	StateEffect,
	StateField,
	Transaction,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from "@codemirror/view";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type CollabText, ErrorLine, useErrorText, useMessages, useTargetNames } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";

export type OpenText = Extract<CollabText, { readonly kind: "open" }>;
export type TextSession = OpenText["session"];
type ShownCursor = ReturnType<TextSession["cursors"]>[number];
/** The base's change set, as the session gives and takes it. */
type BaseChangeSet = Parameters<TextSession["edit"]>[0];

export type LiveEditorProps = {
	readonly text: OpenText;
	readonly label: string;
	/** What the caller adds: fixed for the editor's life (a new value makes a new editor). */
	readonly extensions?: Extension;
	/** Told the editor once it is made, and `undefined` when it goes. */
	readonly onView?: (view: EditorView | undefined) => void;
	readonly className?: string;
};

/** Marks the transactions the session made: they are not the person's edits. */
const FromSession = Annotation.define<boolean>();
const READ_ONLY = new Compartment();
const LABEL = new Compartment();
const setCursors = StateEffect.define<readonly ShownCursor[]>();
const COLOURS = 6;
const NO_SESSIONS: readonly SessionId[] = [];

export function LiveEditor({ text, label, extensions, onView, className }: LiveEditorProps): ReactNode {
	const { session, writable } = text;
	const { t } = useMessages(messages);
	const parent = useRef<HTMLDivElement>(null);
	const views = useRef<EditorView>(undefined);
	const [refusal, setRefusal] = useState<{ readonly error: unknown }>();
	const refused = useRef(false);
	const [sessions, setSessions] = useState<readonly SessionId[]>(NO_SESSIONS);
	const agents = useTargetNames({ workspaces: sessions }).workspaces;
	const agentWord = t("agent");
	const nameOf = useRef<(cursor: ShownCursor) => string>(() => "");
	useLayoutEffect(() => {
		nameOf.current = (cursor) => {
			if (cursor.kind === "person") return cursor.name;
			const named = agents.get(cursor.session);
			return named?.present === true ? named.name : agentWord;
		};
		views.current?.dispatch({ effects: setCursors.of(session.cursors()) });
	}, [agents, agentWord, session]);
	const writing = useRef(writable);
	useLayoutEffect(() => {
		writing.current = writable;
		views.current?.dispatch({ effects: READ_ONLY.reconfigure(EditorState.readOnly.of(!writable)) });
	}, [writable]);
	const labelNow = useRef(label);
	useLayoutEffect(() => {
		labelNow.current = label;
		views.current?.dispatch({ effects: LABEL.reconfigure(labelled(label)) });
	}, [label]);
	const told = useRef(onView);
	useLayoutEffect(() => {
		told.current = onView;
	});
	useLayoutEffect(() => {
		const element = parent.current;
		if (element === null) return;
		// CodeMirror's styles go into a shadow root's adopted style sheets: in the document they would be an inline
		// `<style>`, which the page's CSP refuses. The design tokens and fonts still reach in.
		const shadow = element.shadowRoot ?? shadowOf(element);
		const holder = element.ownerDocument.createElement("div");
		holder.style.height = "100%";
		shadow.append(holder);
		const view: EditorView = new EditorView({
			parent: holder,
			root: shadow,
			state: EditorState.create({
				doc: session.text.toString(),
				extensions: [
					EditorState.lineSeparator.of("\n"),
					READ_ONLY.of(EditorState.readOnly.of(!writing.current)),
					EditorView.lineWrapping,
					LABEL.of(labelled(labelNow.current)),
					history(),
					keymap.of([...defaultKeymap, ...historyKeymap]),
					cursorsField((cursor) => nameOf.current(cursor)),
					CURSOR_THEME,
					extensions ?? [],
					EditorView.updateListener.of((update) => {
						for (const transaction of update.transactions) {
							if (!transaction.docChanged || transaction.annotation(FromSession) === true) continue;
							if (refused.current) {
								refused.current = false;
								setRefusal(undefined);
							}
							// The session reads a change set through `iterChanges` alone: ours passes for the base's.
							const correction = session.edit(transaction.changes as unknown as BaseChangeSet);
							if (correction !== undefined) queueMicrotask(() => apply(view, correction));
						}
						if (update.selectionSet || update.docChanged) {
							const { anchor, head } = update.state.selection.main;
							session.select(anchor, head);
						}
					}),
				],
			}),
		});
		const placeCursors = () => {
			const cursors = session.cursors();
			setSessions((now) => sessionsOf(cursors, now));
			view.dispatch({ effects: setCursors.of(cursors) });
		};
		session.listen({
			changes: (changes) => {
				apply(view, changes);
				placeCursors();
			},
			cursors: placeCursors,
			refused: (error) => {
				refused.current = true;
				setRefusal({ error });
			},
		});
		placeCursors();
		views.current = view;
		told.current?.(view);
		return () => {
			views.current = undefined;
			told.current?.(undefined);
			session.listen(undefined);
			view.destroy();
			holder.remove();
		};
	}, [session, extensions]);
	return (
		<>
			<div className={className} data-markdown-editor="" ref={parent} />
			{refusal === undefined ? null : <RefusalLine error={refusal.error} />}
		</>
	);
}

function RefusalLine({ error }: { readonly error: unknown }) {
	const errorText = useErrorText();
	return <ErrorLine text={errorText(error)} />;
}

function shadowOf(element: HTMLElement): ShadowRoot {
	const shadow = element.attachShadow({ mode: "open" });
	const host = new CSSStyleSheet();
	host.replaceSync(":host { display: block; height: 100%; }");
	shadow.adoptedStyleSheets = [host];
	return shadow;
}

function labelled(label: string): Extension {
	return EditorView.contentAttributes.of({ "aria-label": label });
}

/** The session's `changes`, in our copy of CodeMirror: not the person's edits, and no step of their undo history. */
function apply(view: EditorView, changes: BaseChangeSet): void {
	view.dispatch({
		changes: ChangeSet.fromJSON(changes.toJSON()),
		annotations: [FromSession.of(true), Transaction.addToHistory.of(false)],
	});
}

function sessionsOf(cursors: readonly ShownCursor[], now: readonly SessionId[]): readonly SessionId[] {
	const sessions = [...new Set(cursors.flatMap((cursor) => (cursor.kind === "agent" ? [cursor.session] : [])))].sort();
	return sessions.length === now.length && sessions.every((session, i) => session === now[i]) ? now : sessions;
}

function cursorsField(nameOf: (cursor: ShownCursor) => string): StateField<DecorationSet> {
	return StateField.define<DecorationSet>({
		create: () => Decoration.none,
		update: (cursors, transaction) => {
			for (const effect of transaction.effects)
				if (effect.is(setCursors)) return decorationsOf(effect.value, nameOf);
			return transaction.docChanged ? cursors.map(transaction.changes) : cursors;
		},
		provide: (field) => EditorView.decorations.from(field),
	});
}

function decorationsOf(cursors: readonly ShownCursor[], nameOf: (cursor: ShownCursor) => string): DecorationSet {
	const ranges: Range<Decoration>[] = [];
	for (const cursor of cursors) {
		const colour = (cursor.client % COLOURS) + 1;
		const from = Math.min(cursor.anchor, cursor.head);
		const to = Math.max(cursor.anchor, cursor.head);
		if (to > from) ranges.push(Decoration.mark({ class: `md-tint md-colour-${colour}` }).range(from, to));
		ranges.push(Decoration.widget({ widget: new Caret(nameOf(cursor), colour), side: 1 }).range(cursor.head));
	}
	return Decoration.set(ranges, true);
}

class Caret extends WidgetType {
	readonly name: string;
	readonly colour: number;

	constructor(name: string, colour: number) {
		super();
		this.name = name;
		this.colour = colour;
	}

	override eq(other: Caret): boolean {
		return other.name === this.name && other.colour === this.colour;
	}

	toDOM(): HTMLElement {
		const caret = document.createElement("span");
		caret.className = `md-caret md-colour-${this.colour}`;
		caret.dataset.textCaret = this.name;
		const name = document.createElement("span");
		name.className = "md-caret-name";
		name.textContent = this.name;
		caret.append(name);
		return caret;
	}

	override ignoreEvent(): boolean {
		return true;
	}
}

const COLOUR_CLASSES = Object.fromEntries(
	Array.from({ length: COLOURS }, (_, i) => [
		`.md-colour-${i + 1}`,
		{ "--md-colour": `var(--semantic-color-text-message-sender-${i + 1})` },
	]),
);

const CURSOR_THEME: Extension = EditorView.theme({
	"&": { height: "100%", color: "var(--semantic-color-text-primary)", backgroundColor: "transparent" },
	"&.cm-focused": { outline: "none" },
	".cm-content": { caretColor: "var(--semantic-color-text-primary)", minHeight: "100%" },
	".cm-scroller": { overflow: "auto" },
	...COLOUR_CLASSES,
	".md-tint": { backgroundColor: "color-mix(in srgb, var(--md-colour) 20%, transparent)" },
	".md-caret": {
		position: "relative",
		borderLeft: "2px solid var(--md-colour)",
		marginLeft: "-1px",
		marginRight: "-1px",
	},
	".md-caret-name": {
		position: "absolute",
		bottom: "100%",
		left: "-2px",
		padding: "0 4px",
		borderRadius: "var(--semantic-dimension-radius-small)",
		backgroundColor: "var(--md-colour)",
		color: "var(--semantic-color-text-on-primary-fill)",
		fontFamily: "var(--semantic-font-family-ui)",
		fontSize: "var(--semantic-typography-ui-label-font-size)",
		lineHeight: "var(--semantic-typography-ui-label-line-height)",
		whiteSpace: "nowrap",
		pointerEvents: "none",
		userSelect: "none",
	},
});
