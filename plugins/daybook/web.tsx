// The Daybook on the page: Today over any page, its sidebar row and its command.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { suggestOnEveryPage } from "./src/suggesting.tsx";
import { todayOverPage } from "./src/today-row.tsx";

export default defineFacet((_host, self) => {
	todayOverPage(self);
	suggestOnEveryPage(self);
	self.contribute(Translations, messages.translations);
});
