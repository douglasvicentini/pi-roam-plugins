// Where each comment thread is in the text shown now, followed as the text changes: its stretch, `deleted` once every
// character of it was, or `lost` (its anchor is of a lineage older than the last fold this page saw). A thread whose
// anchor the text now names otherwise (after a fold) is kept so (`reanchor`); a lost one is found again by its words
// when they occur exactly once.

import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { Access } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import { type DocumentKind, QUOTE_MAX, type ThreadRow } from "../contract.ts";
import type { TextSession } from "./live-editor.tsx";

export type Place =
	| { readonly kind: "range"; readonly from: number; readonly to: number }
	| { readonly kind: "deleted" }
	| { readonly kind: "lost" };

export type Placed = { readonly thread: ThreadRow; readonly place: Place };

type Read = Access<typeof DocumentKind.contract, "read">;

export function usePlacedThreads(
	session: TextSession,
	threads: readonly ThreadRow[],
	read: Read | undefined,
): readonly Placed[] {
	const version = useTextVersion(session);
	const placed = useMemo(() => {
		void version;
		const text = session.text.toString();
		return threads.map((thread) => placeOf(session, thread, text));
	}, [session, threads, version]);
	// Each anchor named anew is told once per thread and anchor.
	const told = useRef(new Set<string>());
	useEffect(() => {
		if (read === undefined) return;
		for (const { thread, anchor } of placed.flatMap((p) => (p.renamed === undefined ? [] : [p.renamed]))) {
			const key = `${thread}:${JSON.stringify(anchor)}`;
			if (told.current.has(key)) continue;
			told.current.add(key);
			// Best effort: another page may do the same; a refusal leaves the thread where the next render finds it.
			void read.reanchor({ thread, anchor }, BACKGROUND_CONTEXT).catch(() => {});
		}
	}, [placed, read]);
	return useMemo(() => placed.map(({ thread, place }) => ({ thread, place })), [placed]);
}

type PlacedNow = Placed & { readonly renamed?: { readonly thread: string; readonly anchor: ThreadRow["anchor"] } };

function placeOf(session: TextSession, thread: ThreadRow, text: string): PlacedNow {
	const range = session.rangeOf(thread.anchor);
	if (range.kind === "range") {
		const place = { kind: "range", from: range.from, to: range.to } as const;
		return sameAnchor(range.anchor, thread.anchor)
			? { thread, place }
			: { thread, place, renamed: { thread: thread.id, anchor: range.anchor } };
	}
	if (range.kind === "deleted") return { thread, place: { kind: "deleted" } };
	// Lost: found again by its words, when they occur exactly once (a quote cut at `QUOTE_MAX` by its start).
	const whole = thread.quote.length <= QUOTE_MAX;
	const words = whole ? thread.quote : thread.quote.slice(0, -1);
	const at = words === "" ? -1 : text.indexOf(words);
	if (at < 0 || text.indexOf(words, at + 1) >= 0) return { thread, place: { kind: "lost" } };
	const to = at + words.length;
	return {
		thread,
		place: { kind: "range", from: at, to },
		renamed: { thread: thread.id, anchor: session.anchor(at, to) },
	};
}

function sameAnchor(a: ThreadRow["anchor"], b: ThreadRow["anchor"]): boolean {
	return (
		a.lineage === b.lineage &&
		a.start[0] === b.start[0] &&
		a.start[1] === b.start[1] &&
		a.end[0] === b.end[0] &&
		a.end[1] === b.end[1]
	);
}

/** A number that changes with every change of the text `session` shows. */
export function useTextVersion(session: TextSession): number {
	const [version, setVersion] = useState(0);
	useEffect(() => session.follow(() => setVersion((n) => n + 1)), [session]);
	return version;
}
