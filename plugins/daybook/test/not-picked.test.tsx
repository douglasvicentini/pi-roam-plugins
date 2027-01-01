// What waits on the person, as Today shows it: a row for each pull request, session, Inbox request and Desk todo,
// a failing source as a row that says so beside the rest, and a follow-up made a goal leaves the list.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import type { FollowUp } from "../contract.ts";
import { deskGathered, inboxGathered, pullsGathered, sessionsGathered } from "../src/follow-ups.ts";
import { NotPicked } from "../src/not-picked.tsx";

const DATE = "2026-12-31";
const YESTERDAY = Date.parse("2026-12-30T15:10:00");

const GATHERED = [
	pullsGathered({
		kind: "hosts",
		hosts: [
			{
				host: "github.example.com",
				read: {
					kind: "ready",
					at: YESTERDAY as never,
					mine: [
						{
							host: "github.example.com",
							repo: "acme/billing",
							number: 925,
							url: "https://github.example.com/acme/billing/pull/925",
							title: "enforce non-root",
							isDraft: false,
							updatedAt: "2026-12-30T22:55:49Z",
							checks: "failing",
							review: "approved",
						},
					],
					asked: [],
				},
			},
			{ host: "git.example.org", read: { kind: "failed", error: "HTTP 401: Bad credentials" } },
		],
	}),
	sessionsGathered(
		[
			{
				workspace: "s1",
				name: "Checkout rollout check",
				path: [{ name: "Payments" }, { name: "Checkout" }, { name: "Checkout rollout check" }],
				activity: { touchedAt: YESTERDAY as never, attention: "failed" },
			},
		],
		YESTERDAY - 3_600_000,
	),
	inboxGathered([{ request: "r1", title: "Allow git push --force-with-lease?", description: "", why: "", place: "" }]),
	deskGathered(
		[
			{
				id: "sam",
				drawer: "todo",
				parts: ["Ask Sam who owns the staging db"],
				from: null,
				now: false,
				day: DATE,
				steps: [],
				keptAt: YESTERDAY as never,
				doneAt: null,
			},
		],
		DATE,
	),
];

it("shows each source's follow-ups and a failing host beside them, and makes one a goal", async () => {
	const page = await componentPage();
	const picked: FollowUp[] = [];
	page.render(<NotPicked gathered={GATHERED} isOpen pick={(item) => picked.push(item)} picked={new Set()} />);

	await page.screen.findByText("acme/billing #925: enforce non-root");
	await page.screen.findByText("Yours · checks failing · github.example.com");
	await page.screen.findByText("Couldn't read pull requests from git.example.org: HTTP 401: Bad credentials");
	await page.screen.findByText("Checkout rollout check");
	await page.screen.findByText("Allow git push --force-with-lease?");
	await page.screen.findByText("Came back today");

	const row = document.querySelector("[data-follow-up='desk:sam']");
	assert.ok(row);
	await page.user.click(row.querySelector("button") as Element);
	await waitFor(() => {
		assert.deepEqual(
			picked.map(({ source }) => source),
			[{ kind: "desk", id: "sam" }],
		);
	});
});
