// The Days on the server: one a person and date, holding at most three goals and the day's journal.
import {
	allow,
	and,
	arr,
	bool,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	gte,
	invalid,
	json,
	lte,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	type Tx,
	union,
} from "@earendil-works/pi-roam/v1";
import { People, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentDay,
	Day,
	DaybookSession,
	DayDate,
	DayOf,
	type DaySummary,
	DEFAULT_SETTINGS,
	DRAFT_MS,
	Draft,
	GOALS_MAX,
	Goal,
	Harvest,
	JOURNAL_DAYS,
	Journal,
	JournalLine,
	Learning,
	NewGoal,
	Result,
} from "../contract.ts";
import { daybookPlugin } from "../plugin.ts";
import { dateAt } from "./dates.ts";
import { sendToNebula } from "./nebula.ts";

const Key = { person: PersonId, date: DayDate };
// A table column can't hold a pattern: the remote's params check the date.
const Columns = { person: PersonId, date: str() };
const Id = str({ min: 1, max: 100 });
const Text = str({ min: 1, max: 1000 });

const Rows = daybookPlugin.table("day", {
	version: 1,
	columns: {
		...Columns,
		goals: json(arr(Goal), { version: 1 }),
		journal: json(arr(JournalLine), { version: 1 }),
		draft: json(union([Draft, nul()]), { version: 1 }),
		harvest: json(union([Harvest, nul()]), { version: 1 }),
		title: str(),
		closedAt: opt(EpochMs),
	},
	key: ["person", "date"],
});

const DayStore = daybookPlugin.local("day-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(
			obj({
				date: DayDate,
				goals: arr(Goal),
				journal: arr(JournalLine),
				draft: union([Draft, nul()]),
				harvest: union([Harvest, nul()]),
				title: str(),
				closedAt: opt(EpochMs),
			}),
			{ of: obj(Key), between: obj({ person: PersonId, from: DayDate, to: DayDate }) },
		),
		add: method(obj({ ...Key, goal: NewGoal, swapOut: union([Id, nul()]) })),
		edit: method(obj({ ...Key, id: Id, text: Text })),
		tick: method(obj({ ...Key, id: Id, done: bool() })),
		remove: method(obj({ ...Key, id: Id })),
		write: method(obj({ ...Key, id: Id, text: Text })),
		suggest: method(obj({ ...Key, id: Id, because: Text })),
		/** The Day of `person` on `date`, empty when it has none. */
		day: method(obj(Key), Day),
		notYet: method(obj({ ...Key, id: Id })),
		startDraft: method(obj({ ...Key, again: bool() }), bool()),
		putDraft: method(obj({ ...Key, put: union([obj({ goals: arr(NewGoal) }), obj({ error: Text })]) })),
		takeDraft: method(obj({ ...Key, ids: arr(Id) })),
		startHarvest: method(obj({ ...Key, again: bool() }), bool()),
		putHarvest: method(
			obj({ ...Key, put: union([obj({ title: str(), items: arr(Learning) }), obj({ error: Text })]) }),
		),
		close: method(obj({ ...Key, title: str(), results: arr(Result) })),
		sent: method(obj({ ...Key, id: Id, outcome: oneOf("sent", "failed"), detail: str() })),
		/** Marks the learnings `ids` that wait for Nebula as being sent. */
		sending: method(obj({ ...Key, ids: arr(Id) })),
	},
});

type Changed = Omit<Day, "date">;

/** Serves `DayOf`: each person has their own Days. */
export function serveDays(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DayStore, (_params, self) => {
		const rows = self.table(Rows);
		const of = ({ person, date }: { person: PersonId; date: string }) =>
			query(Rows).where((row) => and(eq(row.person, person), eq(row.date, date)));
		const between = ({ person, from, to }: { person: PersonId; from: string; to: string }) =>
			query(Rows).where((row) => and(eq(row.person, person), gte(row.date, from), lte(row.date, to)));

		type At = { person: PersonId; date: string };

		const read = async (tx: Tx, { person, date }: At): Promise<Changed> => {
			const row = await tx.get(rows, { person, date });

			return row === undefined ? empty() : { ...row, closedAt: row.closedAt ?? null };
		};

		const put = (tx: Tx, { person, date }: At, { closedAt, ...day }: Changed): void => {
			tx.put(rows, { person, date, ...day, ...(closedAt === null ? {} : { closedAt }) });
		};

		/** Changes the Day of `person` on `date` as `change` says, from an empty one when it has none yet. */
		const update = async (at: At, change: (day: Changed) => Changed, ctx: Context): Promise<null> =>
			self.tx(async (tx) => {
				put(tx, at, change(await read(tx, at)));

				return null;
			}, ctx);

		return {
			rows: self.queries(rows, { map: ({ person: _person, ...day }) => day }, { of, between }),
			add: async ({ goal, swapOut, ...key }, ctx) =>
				update(key, (day) => ({ ...day, goals: added(day.goals, goal, swapOut) }), ctx),
			edit: async ({ id, text, ...key }, ctx) =>
				update(key, (day) => ({ ...day, goals: day.goals.map((g) => (g.id === id ? { ...g, text } : g)) }), ctx),
			tick: async ({ id, done, ...key }, ctx) => {
				const state = done ? ({ kind: "done", at: epochNow() } as const) : ({ kind: "open" } as const);

				return update(
					key,
					(day) => ({ ...day, goals: day.goals.map((g) => (g.id === id ? { ...g, state } : g)) }),
					ctx,
				);
			},
			day: async (key, ctx) => ({ date: key.date, ...(await self.tx(async (tx) => read(tx, key), ctx)) }),
			suggest: async ({ id, because, ...key }, ctx) =>
				update(
					key,
					(day) => ({
						...day,
						goals: day.goals.map((g) =>
							g.id === id && g.state.kind === "open" && g.state.dismissed !== because
								? { ...g, state: { kind: "suggested", because, at: epochNow() } }
								: g,
						),
					}),
					ctx,
				),
			notYet: async ({ id, ...key }, ctx) =>
				update(
					key,
					(day) => ({
						...day,
						goals: day.goals.map((g) =>
							g.id === id && g.state.kind === "suggested"
								? { ...g, state: { kind: "open", dismissed: g.state.because } }
								: g,
						),
					}),
					ctx,
				),
			remove: async ({ id, ...key }, ctx) =>
				update(key, (day) => ({ ...day, goals: day.goals.filter((g) => g.id !== id) }), ctx),
			write: async ({ id, text, ...key }, ctx) =>
				update(
					key,
					(day) =>
						day.journal.some((line) => line.id === id)
							? day
							: { ...day, journal: [...day.journal, { id, at: epochNow(), text }] },
					ctx,
				),
			startDraft: async ({ again, ...key }, ctx) =>
				self.tx(async (tx) => {
					const day = await read(tx, key);
					const now = epochNow();
					const isWriting = day.draft?.kind === "drafting" && now - day.draft.at < DRAFT_MS;

					if (isWriting || !(again || day.draft === null)) {
						return false;
					}

					put(tx, key, { ...day, draft: { kind: "drafting", at: now } });

					return true;
				}, ctx),
			putDraft: async ({ put: came, ...key }, ctx) =>
				update(
					key,
					(day) => {
						if (day.draft?.kind !== "drafting") {
							return day;
						}

						const at = epochNow();

						return {
							...day,
							draft:
								"goals" in came
									? { kind: "ready", at, goals: came.goals }
									: { kind: "failed", at, error: came.error },
						};
					},
					ctx,
				),
			takeDraft: async ({ ids, ...key }, ctx) =>
				update(
					key,
					(day) => {
						if (day.draft?.kind !== "ready") {
							return day;
						}

						const taken = day.draft.goals.filter(
							({ id }) => ids.includes(id) && !day.goals.some((g) => g.id === id),
						);
						const room = Math.max(0, GOALS_MAX - day.goals.length);
						const goals = [...day.goals, ...taken.slice(0, room).map((goal) => ({ ...goal, state: OPEN }))];

						return { ...day, goals, draft: { kind: "taken", at: epochNow() } };
					},
					ctx,
				),
			startHarvest: async ({ again, ...key }, ctx) =>
				self.tx(async (tx) => {
					const day = await read(tx, key);
					const now = epochNow();
					const { harvest } = day;
					const isWriting = harvest?.kind === "harvesting" && now - harvest.at < DRAFT_MS;

					if (isWriting || harvest?.kind === "kept" || !(again || harvest === null)) {
						return false;
					}

					put(tx, key, { ...day, harvest: { kind: "harvesting", at: now } });

					return true;
				}, ctx),
			putHarvest: async ({ put: came, ...key }, ctx) =>
				update(
					key,
					(day) => {
						if (day.harvest?.kind !== "harvesting") {
							return day;
						}

						const at = epochNow();

						return {
							...day,
							harvest:
								"items" in came
									? { kind: "ready", at, title: came.title, items: came.items }
									: { kind: "failed", at, error: came.error },
						};
					},
					ctx,
				),
			close: async ({ title, results, ...key }, ctx) =>
				update(
					key,
					(day) => {
						if (day.closedAt !== null) {
							return day;
						}

						const at = epochNow();
						const lines = results.flatMap((result) =>
							result.target === "journal" && result.outcome === "kept"
								? [{ id: `kept-${result.id}`, at, text: result.text }]
								: [],
						);

						return {
							...day,
							title,
							closedAt: at,
							harvest: { kind: "kept", at, results },
							journal: [
								...day.journal,
								...lines.filter(({ id }) => !day.journal.some((line) => line.id === id)),
							],
						};
					},
					ctx,
				),
			sending: async ({ ids, ...key }, ctx) =>
				update(
					key,
					(day) =>
						day.harvest?.kind === "kept"
							? {
									...day,
									harvest: {
										...day.harvest,
										results: day.harvest.results.map((result) =>
											ids.includes(result.id) && result.outcome === "waiting"
												? { ...result, detail: SENDING }
												: result,
										),
									},
								}
							: day,
					ctx,
				),
			sent: async ({ id, outcome, detail, ...key }, ctx) =>
				update(
					key,
					(day) =>
						day.harvest?.kind === "kept"
							? {
									...day,
									harvest: {
										...day.harvest,
										results: day.harvest.results.map((result) =>
											result.id === id && result.outcome === "waiting"
												? { ...result, outcome, detail }
												: result,
										),
									},
								}
							: day,
					ctx,
				),
		};
	});

	host.serve(
		DayOf,
		({ date }, principal, { person }, self) => {
			const store = self.get(DayStore, {});
			const runtime = self.registry(ServerRuntime);
			const key = { person, date };
			const name = principal.kind === "person" ? principal.name : "";

			return {
				day: self.derive([self.liveQuery(store.rows.of, key, { first: 1 })], ([{ rows: found }]) => {
					const [row] = found;

					return row === undefined ? { date, ...empty() } : { ...row, closedAt: row.closedAt ?? null };
				}),
				add: async ({ goal, swapOut }, ctx) => store.add({ ...key, goal, swapOut }, ctx),
				edit: async ({ id, text }, ctx) => store.edit({ ...key, id, text }, ctx),
				tick: async ({ id, done }, ctx) => store.tick({ ...key, id, done }, ctx),
				remove: async ({ id }, ctx) => store.remove({ ...key, id }, ctx),
				write: async ({ id, text }, ctx) => store.write({ ...key, id, text }, ctx),
				suggest: async ({ id, because }, ctx) => store.suggest({ ...key, id, because }, ctx),
				notYet: async ({ id }, ctx) => store.notYet({ ...key, id }, ctx),
				startDraft: async ({ again }, ctx) => store.startDraft({ ...key, again }, ctx),
				putDraft: async (put, ctx) => store.putDraft({ ...key, put }, ctx),
				takeDraft: async ({ ids }, ctx) => store.takeDraft({ ...key, ids }, ctx),
				startHarvest: async ({ again }, ctx) => store.startHarvest({ ...key, again }, ctx),
				putHarvest: async (put, ctx) => store.putHarvest({ ...key, put }, ctx),
				close: async ({ title, results }, ctx) => store.close({ ...key, title, results }, ctx),
				sent: async ({ id, outcome, detail }, ctx) => store.sent({ ...key, id, outcome, detail }, ctx),
				toNebula: async (_args, ctx) => {
					const day = await store.day(key, ctx);
					const learnings =
						day.harvest?.kind === "kept"
							? day.harvest.results.filter(
									({ target, outcome, detail }) =>
										target === "nebula" && outcome === "waiting" && detail !== SENDING,
								)
							: [];

					if (learnings.length === 0) {
						return 0;
					}

					const session = await (await ctx.get(DaybookSession, {})).ensure({}, ctx);
					await store.sending({ ...key, ids: learnings.map(({ id }) => id) }, ctx);
					await sendToNebula(
						runtime.value,
						{ person: { person, name }, session, date, learnings },
						async (results, root) => {
							const rows = await root.get(DayStore, {});

							for (const result of results) {
								await rows.sent({ ...key, ...result }, root);
							}
						},
						ctx,
					);

					return learnings.length;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("a Day is a person's")),
		},
	);
}

const OPEN = { kind: "open" } as const;

/** What a learning waiting for Nebula says while its Daybook session submits it. */
const SENDING = "The Daybook session is submitting it";

function empty(): Changed {
	return { goals: [], journal: [], draft: null, harvest: null, title: "", closedAt: null };
}

/** `goals` with `goal` added, taking out `swapOut` for it when they are full. */
function added(goals: readonly Goal[], goal: NewGoal, swapOut: string | null): Goal[] {
	if (goals.some(({ id }) => id === goal.id)) {
		return [...goals];
	}

	const out = swapOut === null ? undefined : goals.find(({ id }) => id === swapOut);

	if (swapOut !== null && out === undefined) {
		throw invalid("args", "the goal to swap out isn't on this day");
	}

	if (out?.state.kind === "done") {
		throw invalid("args", "a done goal stays on its day");
	}

	const fresh: Goal = { ...goal, state: OPEN };

	if (out !== undefined) {
		return goals.map((g) => (g === out ? fresh : g));
	}

	if (goals.length >= GOALS_MAX) {
		throw invalid("args", `a day holds at most ${String(GOALS_MAX)} goals: swap one out`);
	}

	return [...goals, fresh];
}

/** Serves `AgentDay`: the owner's Day today, for the agents of a session the owner is in. */
export function serveAgentDays(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AgentDay,
		(_params, _principal, { session }, self) => {
			const store = self.get(DayStore, {});

			/** The owner and today's date, when the owner is in `session`. */
			const ownerHere = async (ctx: Ctx): Promise<{ person: PersonId; date: string } | undefined> => {
				const { person } = await (await ctx.get(People, {})).owner({}, ctx);
				const callerKey = callerKeyOf({ kind: "person", person });
				const seen = await (await ctx.get(Things, {})).answerOf(
					{ workspace: session, thing: session, callerKey },
					ctx,
				);

				return seen === null ? undefined : { person, date: dateAt(new Date(), DEFAULT_SETTINGS.dayStartsAt) };
			};

			return {
				read: async (_args, ctx) => {
					const at = await ownerHere(ctx);

					if (at === undefined) {
						return null;
					}

					return store.day(at, ctx);
				},
				suggest: async ({ id, because }, ctx) => {
					const at = await ownerHere(ctx);

					if (at === undefined) {
						return false;
					}

					await store.suggest({ ...at, id, because }, ctx);

					return true;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker" ? allow({ session: principal.session }) : deny("for a session's agents"),
				),
		},
	);
}

/** Serves `Journal`: a person's Days in a range, summed up. */
export function serveJournal(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Journal,
		({ from, to }, _principal, { person }, self) => {
			const store = self.get(DayStore, {});

			return {
				days: self.derive(
					[self.liveQuery(store.rows.between, { person, from, to }, { first: JOURNAL_DAYS })],
					([{ rows: found }]) =>
						found
							.map((row) => summaryOf({ ...row, harvest: row.harvest ?? null, closedAt: row.closedAt ?? null }))
							.sort((a, b) => b.date.localeCompare(a.date)),
				),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person" ? allow({ person: principal.person }) : deny("a journal is a person's"),
				),
		},
	);
}

function summaryOf(day: Day): DaySummary {
	const results = day.harvest?.kind === "kept" ? day.harvest.results : [];
	const done = day.goals.filter(({ state }) => state.kind === "done");

	return {
		date: day.date,
		title: day.title,
		goals: day.goals.length,
		done: done.length,
		pullsDone: done.filter(({ source }) => source?.kind === "pr").length,
		kept: results.filter(({ outcome }) => outcome === "kept").length,
		sent: results.filter(({ outcome }) => outcome === "sent").length,
		lines: day.journal.length,
		closed: day.closedAt !== null,
	};
}
