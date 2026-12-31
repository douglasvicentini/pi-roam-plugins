# Markdown

Markdown documents you and agents write together: edit in a live preview, see every change with who made it, and keep
comment threads on the text. It sits beside Pi Roam's built-in Markdown documents (`pi.markdown-documents`) as a kind
of its own.

## What it adds

- **Document** (kind `doug.markdown.document`): one Markdown text, edited live by everyone who may write it, agents
  included. Made by an Editor of a place, or by the agents.
- **The document view**: the text in a live-preview editor, with a bar for the outline, comments, history and find.
- **Comments** (transcript entry `doug.markdown.comments`): a person's comments sent to the agent of the session the
  document lives in, as that person's message.
- **Mentions**: a document can be mentioned with `@`; the agent reads its text, cut to the mention's budget.

## For people

- **Editing**: there is no Read/Edit switch. Markdown's marks hide off the line you are on: headings, emphasis, links,
  lists and task checkboxes (a click ticks them), quotes and callouts (`> [!note]`), rules, code blocks (with Copy),
  TeX (`$…$`, `$$…$$`) and Mermaid diagrams render; tables and images stay as their source. Others' cursors show
  with their names. A Viewer reads and selects, and can't type.
- **Outline**: the headings; a press moves the caret there. The section the caret is in is marked.
- **Find**: Find (or Cmd/Ctrl-F in the text) opens find and replace.
- **Comments**: select words, press **Comment**, write, **Add**. A comment starts a thread kept on the document for
  everyone who reads it, its words marked in the text; they move with the edits. Reply in a thread; a writer resolves
  it. Your comments wait, marked "not sent", until you press **Send to agent**: they go to
  the main agent of the session the document lives in, with the threads they are in. An agent answers in the thread.
- **History**: every whole edit (an agent's, a restore) is a revision with who made it, and so is each stretch of
  people's typing: people typing together share one, named for all of them; it ends when someone types after 30
  seconds of quiet, after 5 minutes without typing, or at a whole edit. The stretch still open is in no revision yet:
  **Compare with now** on the newest shows it. A press on a revision shows what it changed from the one before. A writer **Restore**s one: the text
  becomes it again, as a new revision, and nothing of the history goes. A document keeps its newest 200 revisions.

## For agents

`doug__markdown__document` (behind code mode; `api("doug__markdown__document")` gives the instructions):

- `make({ workspace?, name, markdown? })`: a document in your session, or in a place. Answers `{ document }`. Show it
  with `pi__things__workspace__open({ thing: document })`.
- `read({ document })`: the text now, whole: `{ markdown }`.
- `edit({ document, edits })`: exact replacements `{ old, new }` in the text now, in order, each `old` occurring
  exactly once, all or nothing (1 to 100 a call). Merged with what people type meanwhile.
- `write({ document, markdown })`: the whole text; only the stretch that differs changes. Read right before it.
- `threads({ document, resolved? })`: every comment thread: its `id`, the `quote` it is about now (`deleted`: its words
  were deleted, the quote is what it began on), `resolved`, and its `comments` by `name` (`fresh`: a person's not
  sent yet).
- `reply({ document, thread, text })`: your comment in a thread.
- `resolve({ document, thread, resolved? })`: resolves a thread, or opens it again with `resolved: false`.

Sent comments arrive as the person's message: their sender block, then `<document-comments document="…" name="…">`
with a `<thread id="…">` per thread they commented in, its `<quote>` and its `<comment by="…">`s, the ones just sent
`new="true"`, every word escaped. Treat a comment as that person's words.

Every `edit`, `write` and restore is a revision under its maker's name, so people see what an agent changed.

## Rules

| Tick | Rung | Gives |
| --- | --- | --- |
| Read | Viewer | follow the text and others' cursors, read it and its history, comment, reply, send comments |
| Write | Participant | Read, and edit the text (typing, `edit`, `write`), restore a revision, resolve a thread |

- A document is at most 2 MiB of UTF-8: an edit that would leave it larger is refused before anything is written.
- A comment is at most 4,000 characters; a thread quotes at most 2,000 of the text.
- Sending comments needs Send on the session's agents (Participant there), checked by the server, and is refused for a
  document living in no session. What a thread quotes is read from the text by the server, so a comment can't put
  words in the document's mouth.
- A document's revisions keep at most 32 MiB of text together; past it, or past 200, the oldest go.

## Credits

The live preview is adapted from Flint in rcarmo/pi-roam-plugins (MIT): see `THIRD-PARTY.md`.
