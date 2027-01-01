// Today as a person meets it: goals of their own, ticked done, and a fourth only by swapping an open one out.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, epochOf } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { ModalRouteProps } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { DAY_STARTS_AT, DayOf, type Goal } from "../contract.ts";
import { dateAt, workday } from "../src/dates.ts";
import { pullEnded } from "../src/suggesting.tsx";
import { TodayPage } from "../src/today-page.tsx";

function goals(): string[] {
	return [...document.querySelectorAll("[data-goal] p")].map((p) => p.textContent);
}

async function write(page: ComponentPage, ...texts: readonly string[]): Promise<void> {
	for (const text of texts) {
		await page.user.type(await page.screen.findByRole("textbox", { name: "Write a goal for today" }), text);
		await page.user.keyboard("{Enter}");
		await page.screen.findByText(text, { selector: "[data-goal] p, [data-today-swap] p" });
	}
}

it("ticks a goal done, and takes a fourth only for one swapped out", async () => {
	const page = await componentPage();
	// The route carries nothing for Today.
	page.render(<TodayPage {...({ close: () => undefined } as ModalRouteProps)} />);
	await write(page, "Merge billing #925", "Review checkout #1490", "Finish the mockups");
	await waitFor(() => {
		assert.equal(goals().length, 3);
	});

	await page.user.click(await page.screen.findByRole("checkbox", { name: "Done: Review checkout #1490" }));
	await page.screen.findByText("1 of 3 done");

	await write(page, "Review registrations #343");
	await page.screen.findByText("Today already has 3 goals");
	await page.user.click(await page.screen.findByRole("radio", { name: "Merge billing #925" }));
	// No ADHD here, so no Desk: the goal swapped out is dropped.
	await page.user.click(await page.screen.findByRole("button", { name: "Swap it out" }));

	await waitFor(() => {
		assert.deepEqual(goals(), ["Review registrations #343", "Review checkout #1490", "Finish the mockups"]);
	});
	assert.equal(page.screen.queryByRole("radio", { name: "Review checkout #1490" }), null);
});

it("starts the day with the draft's goals, less those left out", async () => {
	const page = await componentPage();
	const date = dateAt(new Date(), DAY_STARTS_AT);
	const drafted = ["Get billing #925 green", "Review checkout #1490", "Ask Sam about staging"].map((text, n) => ({
		id: `g${String(n)}`,
		text,
		why: `Why ${text}`,
		source: null,
	}));
	await page.host.root(async (ctx) => {
		const day = await ctx.get(DayOf, { date });
		await day.startDraft({ again: false }, ctx);
		await day.putDraft({ goals: drafted }, ctx);
	}, BACKGROUND_CONTEXT);
	page.render(<TodayPage {...({ close: () => undefined } as ModalRouteProps)} />);

	await page.screen.findByText("Why Review checkout #1490");
	await page.user.click(await page.screen.findByRole("button", { name: "Leave out Review checkout #1490" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Start the day" }));

	await waitFor(() => {
		assert.deepEqual(goals(), ["Get billing #925 green", "Ask Sam about staging"]);
	});
	assert.equal(document.querySelector("[data-draft]"), null);
});

it("says a goal looks done once its request is answered, and leaves it open until the person says so", async () => {
	const page = await componentPage();
	const date = dateAt(new Date(), DAY_STARTS_AT);
	const source = { kind: "request", request: "answered-already", title: "Allow the force push?" } as const;
	await page.host.root(async (ctx) => {
		const day = await ctx.get(DayOf, { date });
		await day.add({ goal: { id: "push", text: "Answer the guard ask", why: "", source }, swapOut: null }, ctx);
	}, BACKGROUND_CONTEXT);
	page.render(<TodayPage {...({ close: () => undefined } as ModalRouteProps)} />);

	await page.screen.findByText("Looks done: No longer waits for your answer.");
	assert.equal(document.querySelector("[data-goal]")?.getAttribute("data-goal"), "suggested");
	await page.user.click(await page.screen.findByRole("button", { name: "Not yet" }));
	await waitFor(() => {
		assert.equal(document.querySelector("[data-goal]")?.getAttribute("data-goal"), "open");
	});
	await page.loaded();
	assert.equal(document.querySelector("[data-suggested]"), null);
});

it("offers next morning to close a day left open, and closes it", async () => {
	const page = await componentPage();
	const today = dateAt(new Date(), DAY_STARTS_AT);
	// The workday before: Friday on a Monday.
	const yesterday = workday(today, -1);
	await page.host.root(async (ctx) => {
		const day = await ctx.get(DayOf, { date: yesterday });
		await day.add(
			{ goal: { id: "rotation", text: "Finish key rotation", why: "", source: null }, swapOut: null },
			ctx,
		);
	}, BACKGROUND_CONTEXT);
	page.render(<TodayPage {...({ close: () => undefined } as ModalRouteProps)} />);

	const nudge = await page.screen.findByText(/wasn't closed: what you learned there waits to be kept\./);
	await page.user.click(nudge.parentElement?.querySelector("button") as Element);
	// No session was touched yesterday here: nothing to keep, and the goal not done is dropped without a Desk.
	await page.screen.findByText("Nothing from today's sessions looks worth keeping.");
	await page.user.click(await page.screen.findByRole("button", { name: "Close the day" }));

	await page.screen.findByText("0 of 1 goals · 0 kept");
	await page.user.click(await page.screen.findByRole("button", { name: "Today" }));
	await page.loaded();
	assert.equal(page.screen.queryByText(/wasn't closed: what you learned there waits to be kept\./), null);
});

it("says a goal's pull request looks done for a review given after the goal was set, not one asked for again", () => {
	const url = "https://github.example.com/acme/checkout/pull/1490";
	const goal: Goal = {
		id: "review",
		text: "Review checkout #1490",
		why: "",
		source: { kind: "pr", url, title: "retry provisioning" },
		state: { kind: "open" },
		addedAt: epochOf(Date.parse("2026-12-31T09:00:00Z")),
	};
	const reviewed = (at: string) => [{ url, end: { kind: "reviewed", at } } as const];

	assert.equal(pullEnded(goal, reviewed("2026-12-30T16:00:00Z")), undefined);
	assert.match(pullEnded(goal, reviewed("2026-12-31T11:00:00Z")) ?? "", /^You reviewed it /);
});
