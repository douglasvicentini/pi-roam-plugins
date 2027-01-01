// The Daybook on the page: Today over any page, its sidebar row and its command, the "looks done" that follows today's
// goals, and the Settings part of the agents' tools.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CalendarMonthIcon, CheckRow } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { TOOL_SWITCHES, ToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { suggestOnEveryPage } from "./src/suggesting.tsx";
import { todayOverPage } from "./src/today-row.tsx";

export default defineFacet((_host, self) => {
	todayOverPage(self);
	suggestOnEveryPage(self);
	switchesPage(self, ToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CalendarMonthIcon,
		switches: TOOL_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			today: { label: messages.message("toolToday") },
			suggest: { label: messages.message("toolSuggest") },
		},
	});
	self.contribute(Translations, messages.translations);
});
