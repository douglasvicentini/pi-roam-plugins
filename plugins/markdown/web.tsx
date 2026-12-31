// The document kind on the page: its title and icon, its one view (`src/document-screen.tsx`), its documents as mentions
// (`@`), and a person's comments as the transcript draws them.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { EditSquareIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { DocumentComments, DocumentKind, DocumentView } from "./contract.ts";
import { messages } from "./messages.ts";
import { DOCUMENT_READ, DocumentScreen } from "./src/document-screen.tsx";
import { SentComments } from "./src/sent-comments.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, DocumentKind, {
		title: messages.message("kindTitle"),
		icon: EditSquareIcon,
		views: [
			{
				id: DocumentView,
				title: messages.message("view"),
				area: "main",
				component: DocumentScreen,
				read: DOCUMENT_READ,
				// Drawing it again drops the scroll and the caret: another tab shown keeps it.
				keepMounted: true,
			},
		],
	});
	thingMention(self, DocumentKind, { title: messages.message("kindTitle"), icon: EditSquareIcon });
	entryRenderer(self, DocumentComments, SentComments);
	self.contribute(Translations, messages.translations);
});
