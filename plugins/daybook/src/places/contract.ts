// An exact copy of the workstream memory kind of Profiles and Workstreams (pedroklein.places, contract.ts): a thing's
// contract connects only to a declaration that matches it whole. Closing a Day keeps what was learned in a workstream's
// memory through its `set`, with `base`, so what others changed meanwhile stays.
import { editor, method, nul, obj, opt, participant, str, viewer } from "@earendil-works/pi-roam/v1";
import { placesPlugin } from "./plugin.ts";

const messages = placesPlugin.messages({ en: { tickRead: "Read", tickEdit: "Edit" } });

/** The longest memory, in characters. */
export const MEMORY_MAX = 50_000;

const MemoryText = placesPlugin.text("live");

export const MemoryKind = placesPlugin.thing("memory", {
	version: 2,
	make: { atLeast: editor },
	state: { text: str(), ...MemoryText.state },
	methods: {
		...MemoryText.methods,
		set: method(obj({ text: str({ max: MEMORY_MAX }), base: opt(str({ max: MEMORY_MAX })) }), nul()),
	},
	events: { ...MemoryText.events },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["text", ...MemoryText.reads], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), gives: ["read", "set", ...MemoryText.writes], atLeast: participant },
	},
	input: obj({}),
});
