// The Daybook on a session's worker: the model's writing for a Day, which only the Daybook session is asked for.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { daybookPlugin } from "./plugin.ts";
import { serveDrafter } from "./src/drafter.ts";
import { Draft } from "./src/drafting.ts";

export default defineFacet((host) => {
	contribute(host, daybookPlugin.id("tasks"), (part) => {
		part.contribute(HarnessPlugins, [defineExtension({ name: daybookPlugin.id("agent"), tasks: [Draft] })]);
	});
	serveDrafter(host);
});
