// The date of a person's Day where they are (on the server, where the server is): a Day starts at their set hour, so
// work past midnight still counts for the day before.

const MINUTE_MS = 60_000;

/** The date of the Day at `now`, a Day starting `startsAt` minutes after midnight. */
export function dateAt(now: Date, startsAt: number): string {
	const shifted = new Date(now.getTime() - startsAt * MINUTE_MS);
	const local = new Date(shifted.getTime() - shifted.getTimezoneOffset() * MINUTE_MS);

	return local.toISOString().slice(0, 10);
}

/** When the Day of `date` starts, where the person is. */
export function dayStart(date: string, startsAt: number): number {
	const [year = 0, month = 1, day = 1] = date.split("-").map(Number);

	return new Date(year, month - 1, day, 0, startsAt).getTime();
}

const DAY_MS = 24 * 60 * MINUTE_MS;

/** The workday `step` days before (-1) or after (1) `date`, past a weekend: Friday before a Monday. */
export function workday(date: string, step: -1 | 1): string {
	let at = Date.parse(date) + step * DAY_MS;

	while ([0, 6].includes(new Date(at).getUTCDay())) {
		at += step * DAY_MS;
	}

	return new Date(at).toISOString().slice(0, 10);
}
