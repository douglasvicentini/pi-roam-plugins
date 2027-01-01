// Today's Day on the page, and the Desk when ADHD is on.
import { type Held, type Hold, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSyncExternalStore } from "react";
import { DAY_ENDS_AT, DAY_STARTS_AT, DayOf } from "../contract.ts";
import { Desk } from "./adhd/contract.ts";
import { dateAt } from "./dates.ts";

const DAY = ["day"] as const;
const KEPT = ["kept"] as const;

/** Today's Day, as it holds. */
export function useToday(): Hold<typeof DayOf, typeof DAY> {
	return useHeld(DayOf, { date: useDate() }, DAY);
}

/** The Desk's methods; `undefined` while it doesn't hold, as when ADHD is off. */
export function useDesk(): Held<typeof Desk, typeof KEPT>["plain"] | undefined {
	const hold = useHeld(Desk, {}, KEPT);

	return hold.kind === "ready" ? hold.held.plain : undefined;
}

const MINUTE_MS = 60_000;

const today = (): string => dateAt(new Date(), DAY_STARTS_AT);

/** The date of today's Day, also once a new one starts. */
export function useDate(): string {
	return useSyncExternalStore(everyMinute, today, today);
}

const minute = (): number => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;

/** The time now, to the minute. */
export function useMinute(): number {
	return useSyncExternalStore(everyMinute, minute, minute);
}

/** Whether it is past the Day's end now, where the person is. */
export function usePastEnd(): boolean {
	const now = new Date(useMinute());

	return now.getHours() * 60 + now.getMinutes() >= DAY_ENDS_AT;
}

function everyMinute(changed: () => void): () => void {
	const timer = setInterval(changed, MINUTE_MS);

	return () => {
		clearInterval(timer);
	};
}
