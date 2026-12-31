// The Daybook on the server: each person's Days.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveDays } from "./src/days.ts";

export default defineFacet((host) => {
	serveDays(host);
});
