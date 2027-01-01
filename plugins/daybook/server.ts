// The Daybook on the server: each person's Days and Daybook session, what GitHub says waits on the machine's owner,
// and the owner's Day for the agents of their sessions, with the switches of those tools.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { TOOL_SWITCHES, ToolsKind } from "./contract.ts";
import { daybookPlugin } from "./plugin.ts";
import { serveDaybookSessions } from "./src/daybook-session.ts";
import { serveAgentDays, serveDays, serveJournal } from "./src/days.ts";
import { serveDigests } from "./src/digests.ts";
import { servePulls } from "./src/pulls.ts";

const Switches = daybookPlugin.thingValue(ToolsKind, "switches", switchesValue(TOOL_SWITCHES));

export default defineFacet((host) => {
	serveDays(host);
	serveAgentDays(host);
	serveJournal(host);
	servePulls(host);
	serveDaybookSessions(host);
	serveDigests(host);
	serveToolSwitches(host, ToolsKind, TOOL_SWITCHES, Switches);
});
