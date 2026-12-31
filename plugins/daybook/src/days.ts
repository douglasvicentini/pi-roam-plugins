// The Days on the server: one a person and date, holding at most three goals and the day's journal.
import {
	allow,
	and,
	arr,
	bool,
	type Context,
	constant,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	invalid,
	json,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { type Day, DayDate, DayOf, GOALS_MAX, Goal, JournalLine, NewGoal } from "../contract.ts";
import { daybookPlugin } from "../plugin.ts";

const Key = { person: PersonId, date: DayDate };
// A table column can't hold a pattern: the remote's params check the date.
const Columns = { person: PersonId, date: str() };
const Id = str({ min: 1, max: 100 });
const Text = str({ min: 1, max: 1000 });

const Rows = daybookPlugin.table("days", {
	version: 1,
	columns: {
		...Columns,
		goals: json(arr(Goal), { version: 1 }),
		journal: json(arr(JournalLine), { version: 1 }),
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
			obj({ date: DayDate, goals: arr(Goal), journal: arr(JournalLine), title: str(), closedAt: opt(EpochMs) }),
			{ of: obj(Key) },
		),
		add: method(obj({ ...Key, goal: NewGoal, swapOut: union([Id, nul()]) })),
		edit: method(obj({ ...Key, id: Id, text: Text })),
		tick: method(obj({ ...Key, id: Id, done: bool() })),
		remove: method(obj({ ...Key, id: Id })),
		write: method(obj({ ...Key, id: Id, text: Text })),
	},
});

type Changed = Omit<Day, "date">;

/** Serves `DayOf`: each person has their own Days. */
export function serveDays(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DayStore, (_params, self) => {
		const rows = self.table(Rows);
		const of = ({ person, date }: { person: PersonId; date: string }) =>
			query(Rows).where((row) => and(eq(row.person, person), eq(row.date, date)));

		/** Changes the Day of `person` on `date` as `change` says, from an empty one when it has none yet. */
		const update = async (
			{ person, date }: { person: PersonId; date: string },
			change: (day: Changed) => Changed,
			ctx: Context,
		): Promise<null> =>
			self.tx(async (tx) => {
				const row = await tx.get(rows, { person, date });
				const { closedAt, ...day } = change(
					row === undefined ? empty() : { ...row, closedAt: row.closedAt ?? null },
				);
				tx.put(rows, { person, date, ...day, ...(closedAt === null ? {} : { closedAt }) });

				return null;
			}, ctx);

		return {
			rows: self.queries(rows, { map: ({ person: _person, ...day }) => day }, { of }),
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
		};
	});

	host.serve(
		DayOf,
		({ date }, _principal, { person }, self) => {
			const store = self.get(DayStore, {});
			const key = { person, date };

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
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("a Day is a person's")),
		},
	);
}

function empty(): Changed {
	return { goals: [], journal: [], title: "", closedAt: null };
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

	const fresh: Goal = { ...goal, state: { kind: "open" } };

	if (out !== undefined) {
		return goals.map((g) => (g === out ? fresh : g));
	}

	if (goals.length >= GOALS_MAX) {
		throw invalid("args", `a day holds at most ${String(GOALS_MAX)} goals: swap one out`);
	}

	return [...goals, fresh];
}
