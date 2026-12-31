// Today as a person meets it: goals of their own, ticked done, and a fourth only by swapping an open one out.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import type { ModalRouteProps } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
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
