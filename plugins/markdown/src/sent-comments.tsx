// A person's comments in a session's transcript (`DocumentComments`), the body of their message: the document's chip
// (opening it), then each thread they commented in: its words (as the server read them at the send) and its comments,
// the ones just sent stronger.

import { Text } from "@earendil-works/elanor-react";
import { thingMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, MessageMention } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { type DocumentCommentsData, DocumentKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { excerpt } from "./comments-panel.tsx";
import styles from "./view.module.css";

const DOCUMENT_MENTION = thingMentionType(DocumentKind).name;

export function SentComments({ entry, session }: EntryRendererProps<DocumentCommentsData>) {
	const { t } = useMessages(messages);
	const { document, name, threads } = entry.data;
	const subject = useMemo(() => ({ workspace: session, thing: document }), [session, document]);
	return (
		<div className={styles.sent} data-markdown-sent={document}>
			<div>
				<MessageMention label={name} subject={subject} type={DOCUMENT_MENTION} />
			</div>
			{threads.map((thread) => (
				<div className={styles.card} key={thread.id}>
					<Text className={styles.quote}>{excerpt(thread.quote)}</Text>
					{thread.deleted ? <Text className={styles.faded}>{t("deleted")}</Text> : null}
					<ol className={styles.comments}>
						{thread.comments.map((comment, index) => (
							// A thread's comments never reorder: their place is their key.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							<li className={styles.comment} data-fresh={comment.fresh ? "" : undefined} key={index}>
								<Text className={styles.author}>{comment.name}</Text>
								<Text className={comment.fresh ? styles.commentText : styles.faded}>{comment.text}</Text>
							</li>
						))}
					</ol>
				</div>
			))}
		</div>
	);
}
