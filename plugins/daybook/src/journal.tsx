// The journal: a heatmap of the workdays (a square's shade is its goals hit and learnings kept), this week wrapped up,
// and every Day with its title.
import { Button } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	AutoAwesomeIcon,
	ErrorLine,
	NotAvailable,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { type DaySummary, Journal } from "../contract.ts";
import { messages } from "../messages.ts";
import { useDate } from "./day-here.ts";
import styles from "./today.module.css";

const WEEKS = 22;
const DAY_MS = 24 * 3_600_000;
const DAYS = ["days"] as const;
const WORKDAYS = 5;

/** The journal; `back` returns to Today. */
export function JournalView({ back }: { readonly back: () => void }): ReactNode {
	const { t } = useMessages(messages);
	const today = useDate();
	const monday = mondayOf(today);
	const from = plusDays(monday, -7 * (WEEKS - 1));
	const hold = useHeld(Journal, { from, to: today }, DAYS);

	return (
		<div className={styles["page"]} data-journal="">
			<div>
				<Button hierarchy="tertiary" iconStart={<ArrowBackIcon />} onClick={back}>
					{t("backToToday")}
				</Button>
			</div>
			{hold.kind === "unavailable" ? <NotAvailable /> : null}
			{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
			{hold.kind === "ready" ? <Days days={hold.held.data.days} monday={monday} from={from} today={today} /> : null}
		</div>
	);
}

interface DaysProps {
	readonly days: readonly DaySummary[];
	readonly from: string;
	readonly monday: string;
	readonly today: string;
}

function Days({ days, from, monday, today }: DaysProps): ReactNode {
	const { t } = useMessages(messages);
	const byDate = new Map(days.map((day) => [day.date, day]));
	const week = Array.from({ length: WORKDAYS }, (_, n) => plusDays(monday, n)).flatMap((date) => {
		const day = byDate.get(date);

		return day === undefined || date > today ? [] : [day];
	});

	return (
		<>
			<Heatmap byDate={byDate} from={from} today={today} />
			{week.length === 0 ? null : <Wrapped monday={monday} week={week} />}
			<section aria-label={t("journal")} className={styles["section"]}>
				<div className={styles["sectionHead"]}>
					<h3>{t("journal")}</h3>
					<small>{t("daysKept", days.length)}</small>
				</div>
				{days.length === 0 ? <p className={styles["empty"]}>{t("noDaysYet")}</p> : null}
				<ul className={styles["list"]}>
					{days.map((day) => (
						<li className={styles["dayRow"]} data-journal-day={day.date} key={day.date}>
							<span className={styles["dayDate"]}>{dayName(day.date)}</span>
							<span className={styles["what"]}>
								{day.closed ? day.title || t("untitledDay") : t("notClosed")}
							</span>
							<small className={styles["dayStats"]}>
								{t("dayStats", day.done, day.goals, day.kept + day.sent)}
							</small>
						</li>
					))}
				</ul>
			</section>
		</>
	);
}

/** How much a Day got done: its goals hit and learnings kept, in four steps. */
export function levelOf(day: DaySummary | undefined): number {
	return day === undefined ? 0 : Math.min(4, day.done + day.kept + day.sent);
}

function Heatmap({
	byDate,
	from,
	today,
}: {
	readonly byDate: ReadonlyMap<string, DaySummary>;
	readonly from: string;
	readonly today: string;
}): ReactNode {
	const { t } = useMessages(messages);
	const weeks = Array.from({ length: WEEKS }, (_, week) =>
		Array.from({ length: WORKDAYS }, (_, day) => plusDays(from, week * 7 + day)),
	);

	return (
		<section aria-label={t("heatmap")} className={styles["heat"]} data-heatmap="">
			<div className={styles["heatDays"]} aria-hidden="true">
				<span>{t("mon")}</span>
				<span />
				<span>{t("wed")}</span>
				<span />
				<span>{t("fri")}</span>
			</div>
			<div className={styles["heatGrid"]}>
				{weeks.flat().map((date) => {
					const day = byDate.get(date);

					return (
						<span
							className={styles["heatCell"]}
							data-date={date}
							data-level={date > today ? "future" : String(levelOf(day))}
							data-today={date === today ? "" : undefined}
							key={date}
							title={
								day === undefined
									? dayName(date)
									: `${dayName(date)}: ${t("dayStats", day.done, day.goals, day.kept + day.sent)}`
							}
						/>
					);
				})}
			</div>
			<small className={styles["heatNote"]}>{t("heatNote")}</small>
		</section>
	);
}

function Wrapped({ monday, week }: { readonly monday: string; readonly week: readonly DaySummary[] }): ReactNode {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	const sum = (pick: (day: DaySummary) => number) => week.reduce((total, day) => total + pick(day), 0);
	const best = [...week].sort((a, b) => levelOf(b) - levelOf(a) || b.done - a.done)[0];
	const goals = sum(({ goals: count }) => count);
	const done = sum(({ done: count }) => count);
	const pulls = sum(({ pullsDone }) => pullsDone);
	const kept = sum(({ kept: count, sent }) => count + sent);
	const sent = sum(({ sent: count }) => count);
	const friday = plusDays(monday, WORKDAYS - 1);

	const update = [
		t("updateHead", dayName(monday), dayName(friday)),
		`- ${t("statGoals")}: ${String(done)}/${String(goals)}`,
		`- ${t("statPulls")}: ${String(pulls)}`,
		`- ${t("statKept")}: ${String(kept)} (${t("statSent", sent)})`,
		...week.map((day) => `- ${dayName(day.date)}: ${day.title || t("notClosed")}`),
	].join("\n");

	return (
		<section aria-label={t("yourWeek")} className={styles["section"]} data-wrapped="">
			<div className={styles["sectionHead"]}>
				<h3>{t("yourWeek")}</h3>
				<small>{t("weekOf", dayName(monday), dayName(friday))}</small>
			</div>
			<div className={styles["stats"]}>
				<Stat label={t("statGoals")} value={`${String(done)}/${String(goals)}`} />
				<Stat label={t("statPulls")} value={String(pulls)} />
				<Stat label={t("statKept")} value={String(kept)} />
				<Stat label={t("statNebula")} value={String(sent)} />
			</div>
			{best === undefined || best.title === "" ? null : (
				<p className={styles["best"]}>
					<AutoAwesomeIcon />
					<span>{t("bestDay", dayName(best.date), best.title)}</span>
				</p>
			)}
			<div className={styles["acts"]}>
				<Button
					hierarchy="secondary"
					onClick={() => {
						void navigator.clipboard.writeText(update).then(() => {
							setCopied(true);
						});
					}}
				>
					{copied ? t("copied") : t("copyUpdate")}
				</Button>
			</div>
		</section>
	);
}

function Stat({ label, value }: { readonly label: string; readonly value: string }): ReactNode {
	return (
		<div className={styles["stat"]}>
			<strong>{value}</strong>
			<small>{label}</small>
		</div>
	);
}

function plusDays(date: string, count: number): string {
	return new Date(Date.parse(date) + count * DAY_MS).toISOString().slice(0, 10);
}

function mondayOf(date: string): string {
	const weekday = new Date(Date.parse(date)).getUTCDay();

	return plusDays(date, -((weekday + 6) % 7));
}

function dayName(date: string): string {
	return new Date(Date.parse(date)).toLocaleDateString(undefined, {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
}
