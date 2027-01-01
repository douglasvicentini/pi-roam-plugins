// Closing a Day from the page, as the person: each learning kept goes where they chose (a workstream memory, rewritten
// with `base` so what others changed meanwhile stays; the journal; Nebula, sent after), goals not done go back to the
// Desk (for tomorrow, or as todos) or are dropped, and the Day records its title and what came of each.
import { type Ctx, type IdOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { Day, Goal, Learning, Result } from "../contract.ts";
import { workday } from "./dates.ts";
import type { useDesk } from "./day-here.ts";
import { MEMORY_MAX, MemoryKind } from "./places/contract.ts";
import type { Send } from "./today-page.tsx";

/** What becomes of a goal not done: it comes back from the Desk the next workday, waits on the Desk, or is dropped. */
export type Carry = "tomorrow" | "desk" | "drop";

interface Closing {
	readonly day: Day;
	readonly title: string;
	readonly kept: readonly Learning[];
	readonly carry: ReadonlyMap<string, Carry>;
	readonly send: Pick<Send, "close">;
	readonly desk: ReturnType<typeof useDesk>;
}

/** Closes the Day as `closing` says. */
export async function closeDay({ day, title, kept, carry, send, desk }: Closing, ctx: Ctx): Promise<null> {
	const results = [
		...(await keepInMemories(
			day.date,
			kept.filter(({ target }) => target === "memory"),
			ctx,
		)),
		...kept.flatMap((learning): Result[] =>
			learning.target === "memory"
				? []
				: [
						learning.target === "journal"
							? { ...resultOf(learning), outcome: "kept", detail: "Journal" }
							: { ...resultOf(learning), outcome: "waiting", detail: "Nebula" },
					],
		),
	];

	for (const goal of day.goals.filter(({ state }) => state.kind !== "done")) {
		await carryGoal(goal, carry.get(goal.id) ?? "tomorrow", day.date, desk, ctx);
	}

	return send.close({ title, results }, ctx);
}

function resultOf({ id, text, target }: Learning): Pick<Result, "id" | "text" | "target"> {
	return { id, text, target };
}

/** Each memory's learnings, added at its end in one rewrite: what others wrote since it was read stays. */
async function keepInMemories(date: string, learnings: readonly Learning[], ctx: Ctx): Promise<Result[]> {
	const byThing = Map.groupBy(learnings, ({ memory }) => memory?.thing ?? "");

	const kept = await Promise.all(
		[...byThing].map(async ([thing, those]): Promise<Result[]> => {
			const place = those[0]?.memory;

			if (thing === "" || place === undefined || place === null) {
				return those.map((learning) => ({
					...resultOf(learning),
					outcome: "failed",
					detail: "No workstream memory",
				}));
			}

			try {
				const memory = withTicks(
					await ctx.get(MemoryKind.contract, {
						workspace: place.workstream,
						thing: thing as IdOf<typeof MemoryKind>,
					}),
					"edit",
				);

				if (memory === undefined) {
					throw new Error(`You may not edit the ${place.name} memory.`);
				}

				const base = await until(memory.text, () => true, ctx);
				// A close retried, or made again on another device, finds its lines there already.
				const lines = those
					.map(({ text }) => `- ${text.replaceAll("\n", " ")} (Daybook, ${date})`)
					.filter((line) => !base.includes(line));
				const text = `${base.trimEnd()}\n${lines.join("\n")}\n`;

				if (lines.length > 0) {
					if (text.length > MEMORY_MAX) {
						throw new Error(`The ${place.name} memory is full.`);
					}

					await memory.set({ text, base }, ctx);
				}

				return those.map((learning) => ({
					...resultOf(learning),
					outcome: "kept",
					detail: `${place.name} workstream memory`,
				}));
			} catch (error) {
				const detail = (error instanceof Error ? error.message : String(error)).slice(0, 1000);

				return those.map((learning) => ({ ...resultOf(learning), outcome: "failed", detail }));
			}
		}),
	);

	return kept.flat();
}

async function carryGoal(
	goal: Goal,
	carry: Carry,
	date: string,
	desk: ReturnType<typeof useDesk>,
	ctx: Ctx,
): Promise<void> {
	if (carry === "drop" || desk === undefined) {
		return;
	}

	// A goal from a Desk todo is that todo; any other becomes one, once, by the goal's id.
	const id = goal.source?.kind === "desk" ? goal.source.id : `daybook-${goal.id}`;

	if (goal.source?.kind !== "desk") {
		await desk.keep({ id, drawer: "todo", parts: [goal.text], from: null }, ctx);
	}

	await desk.move({ id, drawer: "todo", day: carry === "tomorrow" ? workday(date, 1) : null }, ctx);
}
