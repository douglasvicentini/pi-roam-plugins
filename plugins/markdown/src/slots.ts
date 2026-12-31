// What a person's page keeps per document across a tab switch, a reload or a plugin apply: the panel open beside the
// text, and a comment being written (the text itself is the document's live text: nothing of it is kept here).

import { nullable, obj, oneOf, type Static, str, TextAnchor } from "@earendil-works/pi-roam/v1";
import { COMMENT_MAX, QUOTE_MAX } from "../contract.ts";
import { markdownWeb } from "./web-plugin.ts";

/** The panel beside the text: the outline, the comment threads or the history; `""` for none. */
export const Panel = oneOf("", "outline", "comments", "history");
export type Panel = Static<typeof Panel>;

export const OpenPanel = markdownWeb.pageSlot<Panel>("panel", {
	initial: "",
	stored: { version: 1, schema: Panel },
});

/** A comment being written: the stretch it is on (an anchor, which moves with the edits), its words then, its text. */
const DraftComment = obj({
	anchor: TextAnchor,
	quote: str({ max: QUOTE_MAX }),
	text: str({ max: COMMENT_MAX }),
});
export type DraftComment = Static<typeof DraftComment>;

/** Each document's comment being written, `null` for none; given up last when storage is full (a person's words). */
export const CommentDraft = markdownWeb.pageSlot<DraftComment | null>("comment-draft", {
	initial: null,
	stored: { version: 1, schema: nullable(DraftComment), evict: "last" },
});
