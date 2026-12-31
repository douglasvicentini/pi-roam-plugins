// The document's editing extensions over the shared text: Markdown (GFM) highlighted in the page's palette, the live
// preview (`live-preview.ts`), and find and replace (Mod-F, in a panel at the top).

import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { livePreview } from "./live-preview.ts";

/** Markdown's marks in the design tokens' colours, sized like the rendered headings (adapted from Flint's). */
const HIGHLIGHTING = syntaxHighlighting(
	HighlightStyle.define([
		{
			tag: [tags.processingInstruction, tags.contentSeparator, tags.meta],
			color: "var(--semantic-color-text-code-punctuation)",
		},
		{ tag: tags.heading1, fontWeight: "700", fontSize: "1.5em" },
		{ tag: tags.heading2, fontWeight: "650", fontSize: "1.3em" },
		{ tag: tags.heading3, fontWeight: "630", fontSize: "1.15em" },
		{ tag: tags.heading4, fontWeight: "620", fontSize: "1.05em" },
		{ tag: [tags.heading5, tags.heading6, tags.heading], fontWeight: "600" },
		{ tag: tags.strong, fontWeight: "700" },
		{ tag: tags.emphasis, fontStyle: "italic" },
		{ tag: tags.strikethrough, textDecoration: "line-through", color: "var(--semantic-color-text-secondary)" },
		{ tag: [tags.link, tags.url], color: "var(--semantic-color-text-link)" },
		{ tag: [tags.monospace, tags.string], color: "var(--semantic-color-text-code-string)" },
		{ tag: tags.comment, color: "var(--semantic-color-text-code-comment)", fontStyle: "italic" },
	]),
);

/** Find and replace in the page's look: its words capitalised, Elanor's fields and quiet buttons, the matches tinted. */
const SEARCH_PANEL: Extension = [
	EditorState.phrases.of({
		next: "Next",
		previous: "Previous",
		all: "All",
		"match case": "Match case",
		regexp: "Regex",
		"by word": "Whole word",
		replace: "Replace",
		"replace all": "Replace all",
		close: "Close",
	}),
	EditorView.theme({
		".cm-panels": {
			backgroundColor: "var(--semantic-color-background-canvas)",
			color: "var(--semantic-color-text-primary)",
			fontFamily: "var(--semantic-font-family-ui)",
		},
		".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--semantic-color-border-secondary)" },
		".cm-search": {
			position: "relative",
			padding: "6px 36px 8px 0",
			font: "var(--semantic-typography-ui-secondary)",
			lineHeight: "2.2",
		},
		".cm-search > input, .cm-search > button, .cm-search > label": { margin: "0 6px 0 0", verticalAlign: "middle" },
		".cm-textfield": {
			boxSizing: "border-box",
			minInlineSize: "16em",
			padding: "3px 8px",
			border: "1px solid var(--semantic-color-border-primary)",
			borderRadius: "var(--semantic-dimension-radius-small)",
			backgroundColor: "var(--semantic-color-background-canvas)",
			color: "var(--semantic-color-text-primary)",
			font: "var(--semantic-typography-ui-secondary)",
			outline: "none",
		},
		".cm-textfield:focus": {
			borderColor: "var(--semantic-color-border-focus, var(--semantic-color-border-primary))",
			boxShadow: "0 0 0 1px var(--semantic-color-border-focus, var(--semantic-color-border-primary))",
		},
		".cm-button": {
			backgroundImage: "none",
			backgroundColor: "transparent",
			border: "none",
			borderRadius: "var(--semantic-dimension-radius-small)",
			padding: "3px 8px",
			color: "var(--semantic-color-text-secondary)",
			font: "var(--semantic-typography-ui-secondary)",
			cursor: "pointer",
		},
		".cm-button:hover": {
			backgroundColor: "var(--semantic-color-background-fill-ghost-neutral-hover)",
			color: "var(--semantic-color-text-primary)",
		},
		".cm-button:active": {
			backgroundImage: "none",
			backgroundColor: "var(--semantic-color-background-fill-ghost-neutral-active)",
		},
		".cm-search label": {
			display: "inline-flex",
			alignItems: "center",
			gap: "4px",
			color: "var(--semantic-color-text-secondary)",
			fontSize: "inherit",
			cursor: "pointer",
		},
		".cm-search input[type=checkbox]": { margin: "0", accentColor: "var(--semantic-color-background-fill-primary)" },
		".cm-search button[name=close]": {
			position: "absolute",
			top: "6px",
			right: "0",
			padding: "0 6px",
			border: "none",
			borderRadius: "var(--semantic-dimension-radius-small)",
			backgroundColor: "transparent",
			color: "var(--semantic-color-text-secondary)",
			fontSize: "18px",
			lineHeight: "1.6",
			cursor: "pointer",
		},
		".cm-search button[name=close]:hover": {
			backgroundColor: "var(--semantic-color-background-fill-ghost-neutral-hover)",
			color: "var(--semantic-color-text-primary)",
		},
		".cm-searchMatch": {
			backgroundColor: "var(--semantic-color-background-fill-ghost-warning-hover)",
			outline: "1px solid var(--semantic-color-border-warning)",
		},
		".cm-searchMatch.cm-searchMatch-selected": {
			backgroundColor: "var(--semantic-color-background-fill-ghost-warning-active)",
		},
		".cm-selectionMatch": { backgroundColor: "var(--semantic-color-background-fill-ghost-neutral-hover)" },
	}),
];

/** Every extension of the document's editor. One value: the editor is made once per text. */
export const MARKDOWN_EDITING: Extension = [
	markdown({ base: markdownLanguage }),
	HIGHLIGHTING,
	livePreview(),
	search({ top: true }),
	SEARCH_PANEL,
	highlightSelectionMatches(),
	keymap.of(searchKeymap),
	EditorView.contentAttributes.of({ spellcheck: "true" }),
];
