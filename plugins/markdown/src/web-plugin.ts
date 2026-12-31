// The maker of the plugin's names on the page (`/v1/web`'s `plugin`): its page slots. A module of its own, so every page
// file declaring one imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1/web";

export const markdownWeb = plugin("doug.markdown");
