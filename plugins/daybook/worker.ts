// The Daybook on a session's worker: the model's writing for a Day (only the Daybook session is asked for it), and the
// agents' tools.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { TOOL_SWITCHES, ToolsKind } from "./contract.ts";
import { daybookPlugin } from "./plugin.ts";
import { serveDrafter } from "./src/drafter.ts";
import { Draft } from "./src/drafting.ts";
import { daybookTools, TOOLS_DESCRIPTION } from "./src/tools.ts";

export default defineFacet((host, self) => {
	contribute(host, daybookPlugin.id("tasks"), (part) => {
		part.contribute(HarnessPlugins, [defineExtension({ name: daybookPlugin.id("agent"), tasks: [Draft] })]);
	});
	serveDrafter(host);
	switchedTools(self, ToolsKind, daybookTools());
	switchesTools(self, ToolsKind, { description: TOOLS_DESCRIPTION, names: TOOL_SWITCHES, seed: "Daybook" });
});
