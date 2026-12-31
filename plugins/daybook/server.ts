// The Daybook on the server: each person's Days, and what GitHub says waits on the machine's owner.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveDays } from "./src/days.ts";
import { servePulls } from "./src/pulls.ts";

export default defineFacet((host) => {
	serveDays(host);
	servePulls(host);
});
