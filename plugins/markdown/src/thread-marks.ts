// The comment threads' stretches, tinted in the editor: an open thread's words marked, the one being looked at
// stronger; a click on a mark tells which thread (`onThread`). The page places them (`setThreadMarks`) as the text and
// the threads change.

import { type Extension, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export type ThreadMark = { readonly id: string; readonly from: number; readonly to: number; readonly active: boolean };

export const setThreadMarks = StateEffect.define<readonly ThreadMark[]>();

const marksField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update: (marks, transaction) => {
		for (const effect of transaction.effects) if (effect.is(setThreadMarks)) return decorationsOf(effect.value);
		return transaction.docChanged ? marks.map(transaction.changes) : marks;
	},
	provide: (field) => EditorView.decorations.from(field),
});

function decorationsOf(marks: readonly ThreadMark[]): DecorationSet {
	const ranges: Range<Decoration>[] = [];
	for (const { id, from, to, active } of marks) {
		if (to <= from) continue;
		const mark = Decoration.mark({
			class: active ? "md-thread md-thread-active" : "md-thread",
			attributes: { "data-thread": id },
		});
		ranges.push(mark.range(from, to));
	}
	return Decoration.set(ranges, true);
}

/** The marks, their look, and a click on one telling `onThread` (read when clicked: the latest callback). */
export function threadMarks(onThread: { readonly current: (id: string) => void }): Extension {
	return [
		marksField,
		EditorView.domEventHandlers({
			click(event) {
				const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-thread]") : null;
				const id = target?.dataset.thread;
				if (id === undefined) return false;
				onThread.current(id);
				return false;
			},
		}),
		EditorView.theme({
			".md-thread": {
				backgroundColor: "var(--semantic-color-background-fill-ghost-warning-hover)",
				borderBottom: "2px solid var(--semantic-color-border-warning)",
				cursor: "pointer",
			},
			".md-thread-active": { backgroundColor: "var(--semantic-color-background-fill-ghost-warning-active)" },
		}),
	];
}
