// Every document's revisions (`HistoryStore`), keyed by the document's id: what the text was after a whole edit (an
// agent's), a restore, or a stretch of people's typing. The base's text log keeps only its newest rows, so the history
// is ours.
//
// Typing is coalesced into stretches. The store keeps each document's open stretch (`Stretches`: who typed in it and
// when they last did). Someone else typing within `SHARED_MS` of the last keystroke joins the stretch
// (people typing together make one revision, named for all of them); typing after that, or after `IDLE_MS` of the
// same person's quiet, ends the stretch, and so does a whole edit or a restore: its text then becomes one revision.
// The typing of the stretch still open is in no revision yet: the history compares a revision with the text now for it.
//
// A document's revisions are numbered without gaps from its oldest kept (`Totals`: the oldest and newest numbers and
// their bytes together), so dropping the oldest past the bounds reads one row at a time.
//
// It checks no caller: the things layer admits them.

import {
	type Caller,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	json,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { Author, DocumentId, type RevisionKind, RevisionN, RevisionRead, RevisionRow } from "../contract.ts";
import { markdownPlugin } from "../plugin.ts";

/** How long without typing ends a person's stretch. */
export const IDLE_MS = 5 * 60 * 1000;

/** How soon after the last keystroke someone else's typing joins the stretch instead of ending it. */
export const SHARED_MS = 30 * 1000;

/** How many revisions a document keeps; past it the oldest go. */
export const REVISIONS_MAX = 200;

/** How many bytes of text a document's revisions keep together; past it the oldest go, the newest always kept. */
export const REVISION_BYTES_MAX = 32 * 1024 * 1024;

export const HistoryStore = markdownPlugin.local("history", {
	version: 1,
	params: {},
	members: {
		revisions: queries(RevisionRow, { ofDocument: obj({ document: DocumentId }) }),
		/** Revision `n` of `document` whole. */
		read: method(obj({ document: DocumentId, n: RevisionN }), obj({ revision: opt(RevisionRead) })),
		/**
		 * `author` is about to type in `document`, whose text is `text` before it: they join the open stretch, or it ends
		 * (with `text`) and theirs begins.
		 */
		typed: method(obj({ document: DocumentId, author: Author, text: str() })),
		/** Ends the open stretch with `text`, if one is open: a whole edit or a restore comes. */
		settle: method(obj({ document: DocumentId, text: str() })),
		/** Adds a revision of `text`, a whole edit or a restore (of revision `from`) by `author`; answers its number. */
		record: method(
			obj({
				document: DocumentId,
				text: str(),
				kind: oneOf("edit", "restore"),
				author: Author,
				from: opt(RevisionN),
			}),
			RevisionN,
		),
		/** Drops a document's revisions. Safe to repeat. */
		clear: method(obj({ document: DocumentId }), nul()),
	},
});

const Revisions = markdownPlugin.table("revisions", {
	version: 1,
	columns: {
		document: DocumentId,
		n: int(),
		/** A `RevisionKind`: a column takes no literals. */
		kind: str(),
		author: json(Author, { version: 1 }),
		at: EpochMs,
		text: str(),
		bytes: int(),
		/** The revision a restore brought back; 0 for none. */
		from: int(),
	},
	key: ["document", "n"],
});

/** Each document's open stretch of typing: who typed in it (the first one's caller) and the last keystroke. */
const Stretches = markdownPlugin.table("stretches", {
	version: 1,
	columns: { document: DocumentId, author: json(Author, { version: 1 }), at: EpochMs },
	key: ["document"],
});

/** Each document's kept revisions: the oldest and newest numbers, and their bytes together. */
const Totals = markdownPlugin.table("totals", {
	version: 1,
	columns: { document: DocumentId, oldest: int(), newest: int(), bytes: int() },
	key: ["document"],
});

/** A revision as stored. */
type Stored = {
	readonly document: DocumentId;
	readonly n: number;
	readonly kind: string;
	readonly author: Author;
	readonly at: Static<typeof EpochMs>;
	readonly text: string;
	readonly bytes: number;
	readonly from: number;
};

export function serveHistory(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(HistoryStore, (_params, self) => {
		const revisions = self.table(Revisions);
		const stretches = self.table(Stretches);
		const totals = self.table(Totals);

		/** Adds a revision after the newest, dropping the oldest past the bounds; answers its number. */
		const added = async (tx: Tx, row: Omit<Stored, "n" | "bytes">): Promise<number> => {
			const { document } = row;
			const bytes = Buffer.byteLength(row.text, "utf8");
			const kept = (await tx.get(totals, { document })) ?? { document, oldest: 1, newest: 0, bytes: 0 };
			const n = kept.newest + 1;
			tx.put(revisions, { ...row, n, bytes });
			let { oldest } = kept;
			let total = kept.bytes + bytes;
			while (oldest < n && (n - oldest + 1 > REVISIONS_MAX || total > REVISION_BYTES_MAX)) {
				const old = await tx.get(revisions, { document, n: oldest });
				if (old !== undefined) {
					total -= old.bytes;
					tx.delete(revisions, { document, n: oldest });
				}
				oldest += 1;
			}
			tx.put(totals, { document, oldest, newest: n, bytes: total });
			return n;
		};

		/** The stretch's text as a revision, unless the newest revision has that text already. */
		const ended = async (tx: Tx, document: DocumentId, stretch: StretchRow, text: string): Promise<void> => {
			const newest = (await tx.get(totals, { document }))?.newest;
			const last = newest === undefined ? undefined : await tx.get(revisions, { document, n: newest });
			if (last?.text === text) return;
			await added(tx, { document, kind: "typing", author: stretch.author, at: stretch.at, text, from: 0 });
		};

		return {
			revisions: self.queries(
				revisions,
				{
					map: ({ n, kind, author, at, from }) => rowOf({ n, kind, author, at, from }),
					reads: ["n", "kind", "author", "at", "from"],
				},
				{ ofDocument: ({ document }: { document: DocumentId }) => newestFirst(document) },
			),
			read: ({ document, n }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(revisions, { document, n });
					return row === undefined ? {} : { revision: { ...rowOf(row), text: row.text } };
				}, ctx),
			typed: ({ document, author, text }, ctx) =>
				self.tx(async (tx) => {
					const now = epochNow();
					const stretch = await tx.get(stretches, { document });
					if (stretch !== undefined) {
						const same = sameCaller(stretch.author.by, author.by);
						if (same && now - stretch.at < IDLE_MS) {
							tx.put(stretches, { ...stretch, at: now });
							return null;
						}
						if (!same && now - stretch.at < SHARED_MS) {
							tx.put(stretches, { ...stretch, author: joined(stretch.author, author), at: now });
							return null;
						}
						await ended(tx, document, stretch, text);
					}
					tx.put(stretches, { document, author, at: now });
					return null;
				}, ctx),
			settle: ({ document, text }, ctx) =>
				self.tx(async (tx) => {
					const stretch = await tx.get(stretches, { document });
					if (stretch === undefined) return null;
					await ended(tx, document, stretch, text);
					tx.delete(stretches, { document });
					return null;
				}, ctx),
			record: ({ document, text, kind, author, from }, ctx) =>
				self.tx((tx) => added(tx, { document, kind, author, at: epochNow(), text, from: from ?? 0 }), ctx),
			clear: ({ document }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(revisions, (row) => eq(row.document, document));
					tx.delete(stretches, { document });
					tx.delete(totals, { document });
					return null;
				}, ctx),
		};
	});
}

type StretchRow = { readonly author: Author; readonly at: Static<typeof EpochMs> };

/** A stretch's author with `other` joined: the first one's caller, every one's name once. */
function joined(author: Author, other: Author): Author {
	const names = author.name.split(", ");
	return other.name === "" || names.includes(other.name)
		? author
		: { ...author, name: `${author.name}, ${other.name}` };
}

function newestFirst(document: DocumentId) {
	return query(Revisions)
		.where((row) => eq(row.document, document))
		.orderBy((row) => row.n, "desc");
}

function rowOf(row: Pick<Stored, "n" | "kind" | "author" | "at" | "from">): RevisionRow {
	return {
		n: row.n,
		kind: kindOf(row.kind),
		by: row.author.by,
		name: row.author.name,
		at: row.at,
		...(row.from > 0 ? { from: row.from } : {}),
	};
}

function kindOf(kind: string): RevisionKind {
	return kind === "typing" || kind === "restore" ? kind : "edit";
}

function sameCaller(a: Caller, b: Caller): boolean {
	if (a.kind === "person") return b.kind === "person" && a.person === b.person;
	if (a.kind === "agent") return b.kind === "agent" && a.session === b.session;
	return b.kind === "server";
}
