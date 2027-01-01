// The way to Today: a row in the coding app's sidebar with the Day's goals under it, and a command.
import { ButtonLink } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	CalendarMonthIcon,
	type Command,
	command,
	pageHold,
	useCommand,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView, openModalRoute, useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import type { ReactNode } from "react";
import { messages } from "../messages.ts";
import { daybookPlugin } from "../plugin.ts";
import { usePastEnd, useToday } from "./day-here.ts";
import styles from "./today.module.css";
import { TodayModalRoute, TodayPage } from "./today-page.tsx";

const OpenToday: Command = {
	id: daybookPlugin.id("open-today"),
	title: messages.message("openToday"),
	icon: CalendarMonthIcon,
};

/** Puts Today on the page, with its row and its command. */
export function todayOverPage(self: FacetSelf): void {
	modalRouteView(self, { id: TodayModalRoute, component: TodayPage });
	// Right after ADHD's Desk (3) and its Now (4).
	self.contribute(CodingRailSections, [
		{ slot: "header", part: daybookPlugin.id("today"), order: 5, component: TodayRow },
	]);
	command(self, OpenToday);
	pageHold(self, TodayCommand);
}

function TodayCommand(): null {
	useCommand(OpenToday, () => {
		openModalRoute(TodayModalRoute);
	});

	return null;
}

function TodayRow(): ReactNode {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	const hold = useToday();
	const isLate = usePastEnd();

	if (hold.kind !== "ready") {
		return null;
	}

	const { goals, closedAt } = hold.held.data.day;
	const done = goals.filter(({ state }) => state.kind === "done").length;

	return (
		<>
			<ButtonLink
				className={styles["rail"]}
				data-today-row=""
				hierarchy="tertiary"
				href={href(TodayModalRoute)}
				iconStart={<CalendarMonthIcon />}
			>
				<span>{t("today")}</span>
				{goals.length === 0 ? null : (
					<span className={styles["railCount"]}>{`${String(done)}/${String(goals.length)}`}</span>
				)}
				{isLate && closedAt === null && goals.length > 0 ? (
					<span aria-label={t("closeDue")} className={styles["railDot"]} data-close-due="" role="img" />
				) : null}
			</ButtonLink>
			{goals.length === 0 ? null : (
				<ul className={styles["railGoals"]}>
					{goals.map(({ id, text, state }) => (
						<li data-goal={state.kind} key={id}>
							<a href={href(TodayModalRoute)}>{text}</a>
						</li>
					))}
				</ul>
			)}
		</>
	);
}
