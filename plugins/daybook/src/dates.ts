// The date of a person's Day, where they are: a Day starts at their set hour, so work past midnight still counts for
// the day before.
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS } from "../contract.ts";

const MINUTE_MS = 60_000;

/** The date of the Day at `now`, a Day starting `startsAt` minutes after midnight. */
export function dateAt(now: Date, startsAt: number): string {
	const shifted = new Date(now.getTime() - startsAt * MINUTE_MS);
	const local = new Date(shifted.getTime() - shifted.getTimezoneOffset() * MINUTE_MS);

	return local.toISOString().slice(0, 10);
}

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

/** When the Day of `date` starts, where the person is. */
export function dayStart(date: string, startsAt: number): number {
	const [year = 0, month = 1, day = 1] = date.split("-").map(Number);

	return new Date(year, month - 1, day, 0, startsAt).getTime();
}
