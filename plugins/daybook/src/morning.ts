// The morning draft from the page: the first open of a Day waits until every source answered (or long enough), then
// has the person's Daybook session draft at most three goals from what waits on them. The Day keeps the draft, so
// opening it again, here or on another device, drafts nothing more.
import { BACKGROUND_CONTEXT, type Ctx, withTicks } from "@earendil-works/pi-roam/v1";
import { useHost } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { type Day, DaybookSession, Drafter, type FollowUp, type NewGoal } from "../contract.ts";
import type { Gathered } from "./follow-ups.ts";
import type { Send } from "./today-page.tsx";

/** How long the draft waits for a slow source before it drafts from what came. */
const WAIT_MS = 15_000;
const FOLLOW_UPS_MAX = 80;

/** Drafts the Day once on its first open; answers how to draft it again. */
export function useMorningDraft(day: Day, send: Send, gathered: readonly Gathered[]): () => void {
	const host = useHost();
	const [isLate, setLate] = useState(false);
	const isAnswered = gathered.every(({ read }) => read.kind !== "loading");
	const latest = useRef(gathered);
	latest.current = gathered;

	const draft = (again: boolean) => {
		void host.root(async (ctx) => draftDay(day.date, again, latest.current, send, ctx), BACKGROUND_CONTEXT);
	};

	useEffect(() => {
		const timer = setTimeout(() => {
			setLate(true);
		}, WAIT_MS);

		return () => {
			clearTimeout(timer);
		};
	}, []);

	const isDue = day.draft === null && day.goals.length === 0 && (isAnswered || isLate);
	const started = useRef(false);

	useEffect(() => {
		if (isDue && !started.current) {
			started.current = true;
			draft(false);
		}
	});

	return () => {
		draft(true);
	};
}

async function draftDay(
	date: string,
	again: boolean,
	gathered: readonly Gathered[],
	send: Send,
	ctx: Ctx,
): Promise<void> {
	if (!(await send.startDraft({ again }, ctx))) {
		return;
	}

	const followUps = gathered
		.flatMap(({ items }) => items)
		.sort((a, b) => b.weight - a.weight)
		.slice(0, FOLLOW_UPS_MAX);

	if (followUps.length === 0) {
		await send.putDraft({ goals: [] }, ctx);

		return;
	}

	try {
		const session = await (await ctx.get(DaybookSession, {})).ensure({}, ctx);
		const drafter = withTicks(await ctx.get(Drafter, { session }), "send");
		const written =
			drafter === undefined
				? { error: "The Daybook session can't be asked." }
				: await drafter.draft({ date, followUps }, ctx);

		await send.putDraft("error" in written ? written : { goals: written.goals.flatMap(goalOf(followUps)) }, ctx);
	} catch (error) {
		await send.putDraft({ error: String(error).slice(0, 1000) || "The draft failed." }, ctx);
	}
}

const goalOf =
	(followUps: readonly FollowUp[]) =>
	({ key, text, why }: { key: string; text: string; why: string }): NewGoal[] => {
		const followUp = followUps.find((each) => each.key === key);

		return followUp === undefined ? [] : [{ id: key, text, why, source: followUp.source }];
	};
