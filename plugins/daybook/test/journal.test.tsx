// The journal as a person reads it: each Day's square shaded by what it got done, this week wrapped up with its best
// day, and every Day by its title.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type Ctx } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { DayOf, DEFAULT_SETTINGS } from "../contract.ts";
import { dateAt } from "../src/dates.ts";
import { JournalView } from "../src/journal.tsx";

const DAY_MS = 24 * 3_600_000;

function plusDays(date: string, count: number): string {
	return new Date(Date.parse(date) + count * DAY_MS).toISOString().slice(0, 10);
}

/** A closed Day on `date` with `done` of `goals` goals hit and `kept` learnings kept. */
async function seed(ctx: Ctx, date: string, title: string, goals: number, done: number, kept: number): Promise<void> {
	const day = await ctx.get(DayOf, { date });

	for (let n = 0; n < goals; n += 1) {
		await day.add(
			{ goal: { id: `g${String(n)}`, text: `Goal ${String(n)}`, why: "", source: null }, swapOut: null },
			ctx,
		);

		if (n < done) {
			await day.tick({ id: `g${String(n)}`, done: true }, ctx);
		}
	}

	const results = Array.from({ length: kept }, (_, n) => ({
		id: `k${String(n)}`,
		text: `Learning ${String(n)}`,
		target: "journal" as const,
		outcome: "kept" as const,
		detail: "Journal",
	}));
	await day.close({ title, results }, ctx);
}

it("shades each Day by what it got done, wraps up the week, and lists the Days by title", async () => {
	const page = await componentPage();
	const today = dateAt(new Date(), DEFAULT_SETTINGS.dayStartsAt);
	const monday = plusDays(today, -((new Date(Date.parse(today)).getUTCDay() + 6) % 7));
	const lastWeek = plusDays(monday, -7);
	await page.host.root(async (ctx) => {
		await seed(ctx, monday, "Rebase Monday", 3, 3, 2);
		await seed(ctx, lastWeek, "A quiet one with Temporal retries", 2, 1, 0);
	}, BACKGROUND_CONTEXT);
	page.render(<JournalView back={() => undefined} />);

	await page.screen.findByText("Rebase Monday");
	await page.screen.findByText("A quiet one with Temporal retries");
	const level = (date: string) =>
		document.querySelector(`[data-heatmap] [data-date="${date}"]`)?.getAttribute("data-level");
	assert.equal(level(monday), "4");
	assert.equal(level(lastWeek), "1");

	const wrapped = document.querySelector("[data-wrapped]");
	assert.ok(wrapped);
	assert.match(wrapped.textContent, /3\/3Goals hit/);
	assert.match(wrapped.textContent, /2Learnings kept/);
	assert.match(wrapped.textContent, /Best day, .*: Rebase Monday/);
});
