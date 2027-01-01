// What the facets share: a person's Day (its goals, each linked to where it came from, and its journal). A Day belongs
// to a person, not to a place, so one Day spans every profile they work in.
import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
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
 * How far a goal is: `open` (`dismissed`: the suggestion the person said "not yet" to, not made again); `suggested`
 * when its source reached its end and the person hasn't confirmed yet (`because` says what happened); `done` once they
 * did.
 */
export const GoalState = union([
	obj({ kind: oneOf("open"), dismissed: opt(str({ max: TEXT_MAX })) }),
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

export const Goal = obj({
	...NewGoalFields,
	state: GoalState,
	/** When it joined the Day: only what its source does after counts toward "looks done". */
	addedAt: opt(EpochMs),
});

/** One of a Day's goals. */
export type Goal = Static<typeof Goal>;

export const JournalLine = obj({ id: Id, at: EpochMs, text: Text });

/** One line of a Day's journal. */
export type JournalLine = Static<typeof JournalLine>;

/**
 * The goals the model drafted for the Day from what waited on the person: `drafting` while it writes (from `at`), then
 * `ready` to take or leave, `failed` with why, or `taken` once the person started the day with them.
 */
export const Draft = union([
	obj({ kind: oneOf("drafting"), at: EpochMs }),
	obj({ kind: oneOf("ready"), at: EpochMs, goals: arr(obj(NewGoalFields), { max: GOALS_MAX }) }),
	obj({ kind: oneOf("failed"), at: EpochMs, error: str({ max: TEXT_MAX }) }),
	obj({ kind: oneOf("taken"), at: EpochMs }),
]);

/** The model's draft of a Day's goals (see `Draft`). */
export type Draft = Static<typeof Draft>;

/** Where a learning is kept: its session's workstream memory, Nebula (the team's knowledge base), or the journal. */
export const Target = oneOf("memory", "nebula", "journal");

/** Where a learning is kept (see `Target`). */
export type Target = Static<typeof Target>;

/** The workstream memory a session's learnings go to: the memory thing and the workstream it lives in. */
export const MemoryPlace = obj({ thing: Id, workstream: WorkspaceId, name: str({ max: 200 }) });

export const Learning = obj({
	id: Id,
	text: Text,
	target: Target,
	/** The session it was learned in, by its name then. */
	session: union([SessionId, nul()]),
	sessionName: str({ max: TEXT_MAX }),
	/** Where `memory` keeps it: the nearest workstream memory of its session, `null` for a session in none. */
	memory: union([MemoryPlace, nul()]),
});

/** What the harvest proposes to keep (see `Learning`). */
export type Learning = Static<typeof Learning>;

/** What came of keeping a learning: kept in its memory or the journal, sent to Nebula (`waiting` until it is), or not. */
export const Result = obj({
	id: Id,
	text: Text,
	target: Target,
	outcome: oneOf("kept", "waiting", "sent", "failed"),
	/** Where it went, or why it didn't: "Checkout workstream memory", "Nebula · payments-kb". */
	detail: str({ max: TEXT_MAX }),
	/** When the Daybook session was last asked to send it to Nebula. */
	sending: opt(EpochMs),
});

/** What came of keeping a learning (see `Result`). */
export type Result = Static<typeof Result>;

/** How long the Daybook session's answer on what it sent to Nebula is waited for. */
export const NEBULA_WAIT_MS = 15 * 60_000;

/** Whether `result` is one to send to Nebula at `now`: never sent, failed, or asked too long ago to still answer. */
export function isNebulaDue({ target, outcome, sending }: Result, now: number): boolean {
	return (
		target === "nebula" &&
		(outcome === "failed" || (outcome === "waiting" && (sending === undefined || now - sending >= NEBULA_WAIT_MS)))
	);
}

/**
 * Closing the Day: `harvesting` while the model reads its sessions (from `at`), `ready` with a title and what it
 * proposes to keep, `failed` with why, `kept` once the person closed it with what came of each.
 */
export const Harvest = union([
	obj({ kind: oneOf("harvesting"), at: EpochMs }),
	obj({
		kind: oneOf("ready"),
		at: EpochMs,
		title: str({ max: 200 }),
		items: arr(Learning, { max: 30 }),
		/** How many of the Day's sessions couldn't be read. */
		unread: opt(int({ min: 0 })),
	}),
	obj({ kind: oneOf("failed"), at: EpochMs, error: Text }),
	obj({ kind: oneOf("kept"), at: EpochMs, results: arr(Result, { max: 30 }) }),
]);

/** Closing the Day (see `Harvest`). */
export type Harvest = Static<typeof Harvest>;

export const Day = obj({
	date: DayDate,
	goals: arr(Goal, { max: GOALS_MAX }),
	/** `null` until the first open of the Day asks for one. */
	draft: union([Draft, nul()]),
	journal: arr(JournalLine, { max: 500 }),
	/** `null` until the Day is closed, or its harvest asked for. */
	harvest: union([Harvest, nul()]),
	/** The name the model gave the day when it closed; `""` before. */
	title: str({ max: 200 }),
	closedAt: union([EpochMs, nul()]),
});

/** A person's Day. */
export type Day = Static<typeof Day>;

/** Minutes after midnight when a new Day starts, so work past midnight still counts for the day before. */
export const DAY_STARTS_AT = 5 * 60;

/** Minutes after midnight after which the Day nudges to be closed. */
export const DAY_ENDS_AT = 18 * 60;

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
		/** Marks an open goal as looking done, saying why; never done until the person says so. */
		suggest: method(obj({ id: Id, because: Text }), nul()),
		/** Takes a suggestion back: the goal is open again, and the same suggestion isn't made again. */
		notYet: method(obj({ id: Id }), nul()),
		/** Adds a line to the journal; the same `id` again changes nothing. */
		write: method(obj({ id: Id, text: Text }), nul()),
		/**
		 * Starts the Day's draft; answers whether the caller is to write it. Only once a Day unless `again`, never while
		 * one is written, and again whenever one has taken too long to still come.
		 */
		startDraft: method(obj({ again: bool() }), bool()),
		/** What came of the draft the caller started. */
		putDraft: method(union([obj({ goals: arr(NewGoal, { max: GOALS_MAX }) }), obj({ error: Text })]), nul()),
		/** Starts the day with the draft's goals `ids`, as many as fit beside the goals the Day already has. */
		takeDraft: method(obj({ ids: arr(Id, { max: GOALS_MAX }) }), nul()),
		/** Starts the Day's harvest; answers whether the caller is to write it, as `startDraft` does. */
		startHarvest: method(obj({ again: bool() }), bool()),
		/** What came of the harvest the caller started. */
		putHarvest: method(
			union([
				obj({ title: str({ max: 200 }), items: arr(Learning, { max: 30 }), unread: int({ min: 0 }) }),
				obj({ error: Text }),
			]),
			nul(),
		),
		/**
		 * Closes the Day with its `title` and what came of keeping each learning the person kept: the journal ones become
		 * journal lines.
		 */
		close: method(obj({ title: str({ max: 200 }), results: arr(Result, { max: 30 }) }), nul()),
		/**
		 * What came of a learning sent to Nebula after the Day closed, by the sending it came of (its `sending`): one an
		 * older sending tells of changes nothing.
		 */
		sent: method(
			obj({ id: Id, outcome: oneOf("sent", "failed"), detail: str({ max: TEXT_MAX }), sending: EpochMs }),
			nul(),
		),
		/**
		 * Has the caller's Daybook session send the closed Day's learnings due for Nebula (`isNebulaDue`); answers how
		 * many. What comes of each comes to the Day as the session answers.
		 */
		toNebula: method(obj({}), int({ min: 0 })),
	},
});

/** How long a draft may take before another can start: one left by a page that closed doesn't hold the Day. */
export const DRAFT_MS = 3 * 60_000;

/** Whether a draft or harvest started at `at` has taken too long to still come by `now`. */
export function isStale(at: number, now: number): boolean {
	return now - at >= DRAFT_MS;
}

/** The caller's own Daybook session, where the model writes for their Days; made the first time it is asked for. */
export const DaybookSession = daybookPlugin.remote("daybook-session", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		/** The session once made, without making it: `null` before. */
		session: whileFollowed(union([SessionId, nul()])),
	},
	methods: {
		ensure: method(obj({}), SessionId),
	},
});

export const Pull = obj({
	host: str({ max: 253 }),
	repo: str({ max: 200 }),
	number: int({ min: 1 }),
	url: str({ max: 2000 }),
	title: str({ max: TEXT_MAX }),
	isDraft: bool(),
	/** When it last changed, as GitHub says it (ISO 8601). */
	updatedAt: str({ max: 40 }),
	checks: oneOf("failing", "running", "passing", "none"),
	review: oneOf("approved", "changes", "waiting", "none"),
});

/** An open pull request: the person's own, or one asking for their review. */
export type Pull = Static<typeof Pull>;

const HostPulls = obj({
	host: str({ max: 253 }),
	read: union([
		obj({ kind: oneOf("loading") }),
		obj({ kind: oneOf("failed"), error: str({ max: TEXT_MAX }) }),
		obj({ kind: oneOf("ready"), at: EpochMs, mine: arr(Pull), asked: arr(Pull) }),
	]),
});

/** What one GitHub host said (see `HostPulls`). */
export type HostPulls = Static<typeof HostPulls>;

/**
 * What GitHub says waits on the caller, from `gh` on the server's machine: for its owner only, since `gh` is
 * signed in as them. `failed` when `gh` itself can't run.
 */
export const PullsRead = union([
	obj({ kind: oneOf("loading") }),
	obj({ kind: oneOf("notOwner") }),
	obj({ kind: oneOf("failed"), error: str({ max: TEXT_MAX }) }),
	obj({ kind: oneOf("hosts"), hosts: arr(HostPulls, { max: 20 }) }),
]);

/** What GitHub says waits on the caller (see `PullsRead`). */
export type PullsRead = Static<typeof PullsRead>;

/** How a pull request ended for the person: merged or closed, or reviewed by them, at `at` (ISO 8601). */
export const PullEnd = obj({
	url: str({ max: 2000 }),
	end: union([nul(), obj({ kind: oneOf("merged", "closed", "reviewed"), at: str({ max: 40 }) })]),
});

/** How a pull request ended (see `PullEnd`). */
export type PullEnd = Static<typeof PullEnd>;

export const Pulls = daybookPlugin.remote("pulls", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { pulls: whileFollowed(PullsRead) },
	methods: {
		/** Asks every host again. */
		refresh: method(obj({}), nul()),
	},
});

/**
 * How pull requests ended, from `gh` as `Pulls` asks it, for the machine's owner only; apart from `Pulls`, so asking it
 * asks nothing more of GitHub.
 */
export const PullEnds = daybookPlugin.remote("pull-ends", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	methods: {
		/** How the pull requests `urls` ended; `end: null` for one still open, or one its host didn't say of. */
		of: method(obj({ urls: arr(str({ max: 2000 }), { max: 20 }) }), arr(PullEnd)),
	},
});

/** Where follow-ups come from, in the order the Day shows them. */
export const FollowUpGroup = oneOf("github", "sessions", "inbox", "desk");

/** Where follow-ups come from (see `FollowUpGroup`). */
export type FollowUpGroup = Static<typeof FollowUpGroup>;

export const FollowUp = obj({
	/** Unique among the follow-ups: the goal made of it takes it as its id. */
	key: Id,
	group: FollowUpGroup,
	title: Text,
	/** One line on its state: "Yours · checks failing", "Failed yesterday 15:10". */
	detail: str({ max: TEXT_MAX }),
	/** How much it asks for today: a higher one comes first. */
	weight: int({ min: 0, max: 100 }),
	source: Source,
});

/** Something that waits on the person, which can become a goal. */
export type FollowUp = Static<typeof FollowUp>;

/** A goal the model drafted: of the follow-up `key`, in its own words, with why it matters today. */
export const Drafted = obj({ key: Id, text: Text, why: str({ max: TEXT_MAX }) });

/** A goal the model drafted (see `Drafted`). */
export type Drafted = Static<typeof Drafted>;

/** What one session said on a Day, cut to what the harvest reads of it. */
export const Digest = obj({ session: SessionId, text: str({ max: 8000 }) });

/** What one session said on a Day (see `Digest`). */
export type Digest = Static<typeof Digest>;

/** The longest digest of a session. */
export const DIGEST_MAX = 6000;

/** What the caller's sessions said between `since` and `until`: their agents' final answers. */
export const Digests = daybookPlugin.remote("digests", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	methods: {
		/** `unread`: how many of `sessions` couldn't be read. */
		of: method(
			obj({ sessions: arr(SessionId, { max: 40 }), since: EpochMs, until: EpochMs }),
			obj({ digests: arr(Digest), unread: int({ min: 0 }) }),
		),
	},
});

/** A session as the harvest reads it: its digest, by its name and where it is. */
export const Harvested = obj({
	session: SessionId,
	name: str({ max: TEXT_MAX }),
	place: str({ max: 400 }),
	digest: str({ max: 8000 }),
});

/** A learning the model proposes: of the session `session`, where it would keep it. */
export const Proposed = obj({ session: union([SessionId, nul()]), text: Text, target: Target });

/** A learning the model proposes (see `Proposed`). */
export type Proposed = Static<typeof Proposed>;

/** What a session's model writes for a Day, in the person's Daybook session. */
export const Drafter = daybookPlugin.remote("drafter", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** At most three goals for `date` from `followUps`, the heaviest need first. */
		draft: method(
			obj({ date: DayDate, followUps: arr(FollowUp, { max: 80 }) }),
			union([obj({ goals: arr(Drafted, { max: GOALS_MAX }) }), obj({ error: Text })]),
		),
		/** A title for the Day and what is worth keeping of what its sessions said, and where. */
		harvest: method(
			obj({
				date: DayDate,
				goals: arr(obj({ text: Text, done: bool() }), { max: GOALS_MAX }),
				sessions: arr(Harvested, { max: 40 }),
			}),
			union([obj({ title: str({ max: 200 }), items: arr(Proposed, { max: 30 }) }), obj({ error: Text })]),
		),
	},
	ticks: { send: { gives: ["draft", "harvest"] } },
});

/** The agents' tools, one switch each: the last part of each tool's name (`doug__daybook__tools__today`). */
export const TOOL_SWITCHES = ["today", "suggest"] as const;

/** The agents' tools, switchable per place. */
export const ToolsKind = daybookPlugin.thing("tools", toolSwitches(TOOL_SWITCHES, "Daybook"));

/**
 * Today's Day of this machine's owner, for the agents of a session they are in: the person `gh` and the Day are kept
 * for. `null` in a session the owner isn't in.
 */
export const AgentDay = daybookPlugin.remote("agent-day", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		read: method(obj({}), union([Day, nul()])),
		/** Marks an open goal as looking done, saying why; the person confirms it. */
		suggest: method(obj({ id: Id, because: Text }), bool()),
	},
});

/** A Day in the journal: its title, how its goals went and what was kept of it. */
export const DaySummary = obj({
	date: DayDate,
	title: str({ max: 200 }),
	goals: int({ min: 0, max: GOALS_MAX }),
	done: int({ min: 0, max: GOALS_MAX }),
	/** Of them, goals that came from a pull request. */
	pullsDone: int({ min: 0, max: GOALS_MAX }),
	/** Learnings kept (in a memory or the journal) or sent to Nebula. */
	kept: int({ min: 0 }),
	sent: int({ min: 0 }),
	lines: int({ min: 0 }),
	closed: bool(),
});

/** A Day in the journal (see `DaySummary`). */
export type DaySummary = Static<typeof DaySummary>;

/** The most days the journal shows at once: about half a year of workdays. */
export const JOURNAL_DAYS = 200;

/** The caller's Days from `from` to `to`, the newest first, each summed up. */
export const Journal = daybookPlugin.remote("journal", {
	version: 1,
	params: { from: DayDate, to: DayDate },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { days: whileFollowed(arr(DaySummary, { max: JOURNAL_DAYS })) },
});
