// An exact copy of ADHD's Desk remote (pedroklein.adhd, contract.ts): a remote connects only to a declaration that
// matches it whole. Goals swapped out of a Day go back to the Desk as todos, and goals can link to Desk todos.
import {
	arr,
	bool,
	EpochMs,
	method,
	nul,
	obj,
	oneOf,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	union,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { adhdPlugin } from "./plugin.ts";

const From = obj({ session: SessionId, name: str(), place: str() });

/** The session something came from, by the names it and the place it is in had. */
export type From = Static<typeof From>;

/**
 * Where a kept thing is: not sorted yet, to do, to remember, or in the session it came from, as a message for Pi or as
 * a note.
 */
const Drawer = oneOf("unsorted", "todo", "remember", "message", "note");

/** Where a kept thing is (see `Drawer`). */
export type Drawer = Static<typeof Drawer>;

/** A day where the person is, such as `2026-01-31`. */
const Day = str({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });

/** One small step of a todo. */
const Step = obj({ id: str({ min: 1, max: 100 }), text: str({ min: 1, max: 1000 }), done: bool() });

/** One small step of a todo (see `Step`). */
export type Step = Static<typeof Step>;

const Kept = obj({
	id: str(),
	drawer: Drawer,
	parts: arr(SendPart),
	from: union([From, nul()]),
	/** The one being done now: at most one. */
	now: bool(),
	/** The day it comes back; out of sight until then. */
	day: union([Day, nul()]),
	steps: arr(Step),
	keptAt: EpochMs,
	doneAt: union([EpochMs, nul()]),
});

/** One thing a person kept. */
export type Kept = Static<typeof Kept>;

const WhichKept = { id: str({ min: 1, max: 100 }) };

/** All the caller kept, in every session and outside: what is open, and what got done in the last week. */
export const Desk = adhdPlugin.remote("desk", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { kept: whileFollowed(arr(Kept)) },
	methods: {
		/** Keeps something; the same `id` again changes nothing. */
		keep: method(
			obj({ ...WhichKept, drawer: Drawer, parts: arr(SendPart, { min: 1, max: 1000 }), from: union([From, nul()]) }),
			nul(),
		),
		/** Puts it elsewhere, to come back on `day` if it names one. */
		move: method(obj({ ...WhichKept, drawer: Drawer, day: union([Day, nul()]) }), nul()),
		/** Makes a todo the one being done now, or none. */
		focus: method(obj({ id: union([str(), nul()]) }), nul()),
		finish: method(obj({ ...WhichKept, done: bool() }), nul()),
		/** Replaces a todo's steps. */
		plan: method(obj({ ...WhichKept, steps: arr(Step, { max: 100 }) }), nul()),
		remove: method(obj(WhichKept), nul()),
	},
});
