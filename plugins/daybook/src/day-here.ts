// Today's Day on the page, and the Desk when ADHD is on.
import { type Held, type Hold, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSyncExternalStore } from "react";
import { DayOf, DEFAULT_SETTINGS } from "../contract.ts";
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

const today = (): string => dateAt(new Date(), DEFAULT_SETTINGS.dayStartsAt);

/** The date of today's Day, also once a new one starts. */
export function useDate(): string {
	return useSyncExternalStore(everyMinute, today, today);
}

function everyMinute(changed: () => void): () => void {
	const timer = setInterval(changed, MINUTE_MS);

	return () => {
		clearInterval(timer);
	};
}
