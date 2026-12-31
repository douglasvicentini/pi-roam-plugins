// What the facets share: a person's Day (its goals, each linked to where it came from, and its journal) and their
// settings. A Day belongs to a person, not to a place, so one Day spans every profile they work in.
import {
	arr,
	bool,
	EpochMs,
	int,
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
import { daybookPlugin } from "./plugin.ts";

/** A day where the person is, such as `2026-01-31`. */
export const DayDate = str({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });

/** The most goals a Day holds: a fourth swaps one out to the Desk. */
export const GOALS_MAX = 3;

const TEXT_MAX = 1000;

/** Where a goal came from, so the Day can link to it and follow it to its end. */
export const Source = union([
	obj({ kind: oneOf("pr"), url: str({ min: 1, max: 2000 }), title: str({ max: TEXT_MAX }) }),
	obj({ kind: oneOf("session"), session: SessionId, name: str({ max: TEXT_MAX }) }),
	obj({ kind: oneOf("request"), request: str({ min: 1, max: 100 }), title: str({ max: TEXT_MAX }) }),
	obj({ kind: oneOf("desk"), id: str({ min: 1, max: 100 }) }),
]);

/** Where a goal came from (see `Source`). */
export type Source = Static<typeof Source>;

/**
 * How far a goal is: `open`; `suggested` when its source reached its end and the person hasn't confirmed yet (`because`
 * says what happened); `done` once they did.
 */
export const GoalState = union([
	obj({ kind: oneOf("open") }),
	obj({ kind: oneOf("suggested"), because: str({ max: TEXT_MAX }), at: EpochMs }),
	obj({ kind: oneOf("done"), at: EpochMs }),
]);

/** How far a goal is (see `GoalState`). */
export type GoalState = Static<typeof GoalState>;

const Id = str({ min: 1, max: 100 });
const Text = str({ min: 1, max: TEXT_MAX });

const NewGoalFields = {
	id: Id,
	text: Text,
	/** One line on why it matters today; `""` for a goal the person wrote. */
	why: str({ max: TEXT_MAX }),
	source: union([Source, nul()]),
};

export const Goal = obj({ ...NewGoalFields, state: GoalState });

/** One of a Day's goals. */
export type Goal = Static<typeof Goal>;

export const JournalLine = obj({ id: Id, at: EpochMs, text: Text });

/** One line of a Day's journal. */
export type JournalLine = Static<typeof JournalLine>;

export const Day = obj({
	date: DayDate,
	goals: arr(Goal, { max: GOALS_MAX }),
	journal: arr(JournalLine, { max: 500 }),
	/** The name the model gave the day when it closed; `""` before. */
	title: str({ max: 200 }),
	closedAt: union([EpochMs, nul()]),
});

/** A person's Day. */
export type Day = Static<typeof Day>;

const MINUTES_IN_DAY = 24 * 60;

export const Settings = obj({
	/** Minutes after midnight when a new Day starts, so work past midnight still counts for the day before. */
	dayStartsAt: int({ min: 0, max: MINUTES_IN_DAY - 1 }),
	/** Minutes after midnight after which the Day nudges to be closed. */
	dayEndsAt: int({ min: 0, max: MINUTES_IN_DAY - 1 }),
	/** GitHub hosts not to ask about pull requests, though `gh` is signed in to them. */
	hostsOff: arr(str({ min: 1, max: 253 }), { max: 20 }),
});

/** A person's Daybook settings. */
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = { dayStartsAt: 5 * 60, dayEndsAt: 18 * 60, hostsOff: [] };

export const NewGoal = obj(NewGoalFields);

/** A goal as it is added: open. */
export type NewGoal = Static<typeof NewGoal>;

/** The caller's Day on `date`, empty until something is added to it. */
export const DayOf = daybookPlugin.remote("day", {
	version: 1,
	params: { date: DayDate },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { day: whileFollowed(Day) },
	methods: {
		/**
		 * Adds a goal; the same `id` again changes nothing. A full Day refuses it unless `swapOut` names an open goal to
		 * take out for it.
		 */
		add: method(obj({ goal: NewGoal, swapOut: union([Id, nul()]) }), nul()),
		edit: method(obj({ id: Id, text: Text }), nul()),
		/** Marks a goal done, or open again. */
		tick: method(obj({ id: Id, done: bool() }), nul()),
		remove: method(obj({ id: Id }), nul()),
		/** Adds a line to the journal; the same `id` again changes nothing. */
		write: method(obj({ id: Id, text: Text }), nul()),
	},
});
