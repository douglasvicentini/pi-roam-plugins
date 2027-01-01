// Closing a Day: the model's title and what it proposes to keep, each with where it goes, what becomes of the goals not
// done, and once closed, where each learning went.
import { Button, Checkbox } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	CheckIcon,
	ErrorIcon,
	ErrorLine,
	NotAvailable,
	RefreshIcon,
	useAction,
	useHeld,
	useHost,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import { type Day, DayOf, type Harvest, type Learning, type Target } from "../contract.ts";
import { messages } from "../messages.ts";
import { useDesk } from "./day-here.ts";
import { useHarvest } from "./harvest.ts";
import { type Carry, closeDay } from "./keeping.ts";
import styles from "./today.module.css";
import type { Send } from "./today-page.tsx";

const DAY = ["day"] as const;

/** Closing the Day of `date`; `back` returns to Today. */
export function CloseDay({ date, back }: { readonly date: string; readonly back: () => void }): ReactNode {
	const { t } = useMessages(messages);
	const hold = useHeld(DayOf, { date }, DAY);

	return (
		<div className={styles["page"]} data-close-day={date}>
			<div>
				<Button hierarchy="tertiary" iconStart={<ArrowBackIcon />} onClick={back}>
					{t("backToToday")}
				</Button>
			</div>
			{hold.kind === "unavailable" ? <NotAvailable /> : null}
			{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
			{hold.kind === "ready" ? <Closing day={hold.held.data.day} send={hold.held.plain} /> : null}
		</div>
	);
}

function Closing({ day, send }: { readonly day: Day; readonly send: Send }): ReactNode {
	const { t } = useMessages(messages);
	const again = useHarvest(day, send);
	const { harvest } = day;

	if (harvest === null || harvest.kind === "harvesting") {
		return (
			<section aria-label={t("closeTheDay")} className={styles["section"]} data-harvest="harvesting">
				<div className={styles["sectionHead"]}>
					<h3>{t("harvesting")}</h3>
				</div>
				{[1, 2, 3].map((n) => (
					<div className={styles["goal"]} key={n}>
						<div className={styles["said"]}>
							<span className={styles["skeleton"]} />
							<span className={`${styles["skeleton"] ?? ""} ${styles["short"] ?? ""}`} />
						</div>
					</div>
				))}
			</section>
		);
	}

	if (harvest.kind === "failed") {
		return (
			<section aria-label={t("closeTheDay")} className={styles["section"]} data-harvest="failed">
				<ErrorLine text={t("harvestFailed", harvest.error)} />
				<div className={styles["acts"]}>
					<Button hierarchy="secondary" iconStart={<RefreshIcon />} onClick={again}>
						{t("harvestAgain")}
					</Button>
				</div>
			</section>
		);
	}

	return harvest.kind === "kept" ? (
		<Closed day={day} harvest={harvest} send={send} />
	) : (
		<Choose day={day} harvest={harvest} send={send} />
	);
}

interface ChooseProps {
	readonly day: Day;
	readonly harvest: Extract<Harvest, { kind: "ready" }>;
	readonly send: Send;
}

function Choose({ day, harvest, send }: ChooseProps): ReactNode {
	const { t } = useMessages(messages);
	const desk = useDesk();
	const host = useHost();
	const closing = useAction();
	const [title, setTitle] = useState(harvest.title);
	const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
	const [targets, setTargets] = useState<ReadonlyMap<string, Target>>(new Map());
	const [carry, setCarry] = useState<ReadonlyMap<string, Carry>>(new Map());
	const open = day.goals.filter(({ state }) => state.kind !== "done");
	const done = day.goals.length - open.length;
	const kept = harvest.items
		.filter(({ id }) => !left.has(id))
		.map((item) => ({ ...item, target: targets.get(item.id) ?? item.target }));

	return (
		<>
			<section aria-label={t("dayTitle")} className={styles["titleBox"]}>
				<small>{t("dayTitle")}</small>
				<input
					aria-label={t("dayTitle")}
					data-day-title=""
					maxLength={200}
					onChange={(event) => {
						setTitle(event.currentTarget.value);
					}}
					placeholder={t("nameTheDay")}
					value={title}
				/>
			</section>
			{day.goals.length === 0 ? null : (
				<section aria-label={t("goals")} className={styles["section"]}>
					<div className={styles["sectionHead"]}>
						<h3>{t("goals")}</h3>
						<small>{t("goalsDone", done, day.goals.length)}</small>
					</div>
					<ul className={styles["list"]}>
						{open.map((goal) => (
							<li className={styles["followUp"]} key={goal.id}>
								<div className={styles["said"]}>
									<p className={styles["what"]}>{goal.text}</p>
								</div>
								{desk === undefined ? (
									<small>{t("dropped")}</small>
								) : (
									<div
										className={styles["choices"]}
										role="radiogroup"
										aria-label={t("whatBecomes", goal.text)}
									>
										{(["tomorrow", "desk", "drop"] as const).map((each) => (
											<Button
												aria-checked={(carry.get(goal.id) ?? "tomorrow") === each}
												density="compact"
												hierarchy={(carry.get(goal.id) ?? "tomorrow") === each ? "secondary" : "tertiary"}
												key={each}
												onClick={() => {
													setCarry(new Map([...carry, [goal.id, each]]));
												}}
												role="radio"
											>
												{t(each)}
											</Button>
										))}
									</div>
								)}
							</li>
						))}
					</ul>
				</section>
			)}
			<section aria-label={t("learnings")} className={styles["section"]}>
				<div className={styles["sectionHead"]}>
					<h3>{t("learnings")}</h3>
					<small>{t("keptCount", kept.length, harvest.items.length)}</small>
				</div>
				{harvest.items.length === 0 ? <p className={styles["empty"]}>{t("nothingLearned")}</p> : null}
				<ul className={styles["list"]}>
					{harvest.items.map((item) => (
						<LearningRow
							isKept={!left.has(item.id)}
							item={item}
							key={item.id}
							keep={(isKept) => {
								const next = new Set(left);

								if (isKept) {
									next.delete(item.id);
								} else {
									next.add(item.id);
								}

								setLeft(next);
							}}
							target={targets.get(item.id) ?? item.target}
							to={(target) => {
								setTargets(new Map([...targets, [item.id, target]]));
							}}
						/>
					))}
				</ul>
			</section>
			<ErrorLine text={closing.error} />
			<div className={styles["acts"]}>
				<Button
					data-keep-and-close=""
					hierarchy="primary"
					onClick={() =>
						void closing.run(async (context) =>
							host.root(
								async (ctx) => closeDay({ day, title: title.trim(), kept, carry, send, desk }, ctx),
								context,
							),
						)
					}
					pending={closing.pending}
				>
					{kept.length === 0 ? t("closeWithoutKeeping") : t("keepAndClose", kept.length)}
				</Button>
			</div>
		</>
	);
}

interface LearningRowProps {
	readonly item: Learning;
	readonly isKept: boolean;
	readonly target: Target;
	readonly keep: (isKept: boolean) => void;
	readonly to: (target: Target) => void;
}

function LearningRow({ item, isKept, target, keep, to }: LearningRowProps): ReactNode {
	const { t } = useMessages(messages);
	const targets: readonly Target[] = item.memory === null ? ["nebula", "journal"] : ["memory", "nebula", "journal"];

	return (
		<li className={styles["goal"]} data-learning={item.id} data-kept={isKept ? "yes" : "no"}>
			<Checkbox.Root
				aria-label={t("keepLearning", item.text.slice(0, 80))}
				checked={isKept}
				className={styles["tick"]}
				onCheckedChange={keep}
			>
				<CheckIcon />
			</Checkbox.Root>
			<div className={styles["said"]}>
				<p className={styles["what"]}>{item.text}</p>
				{item.sessionName === "" ? null : <small>{t("fromSession", item.sessionName)}</small>}
				<div className={styles["choices"]} role="radiogroup" aria-label={t("whereTo", item.text.slice(0, 80))}>
					{targets.map((each) => (
						<Button
							aria-checked={target === each}
							density="compact"
							disabled={!isKept}
							hierarchy={target === each ? "secondary" : "tertiary"}
							key={each}
							onClick={() => {
								to(each);
							}}
							role="radio"
						>
							{each === "memory"
								? t("toMemory", item.memory?.name ?? "")
								: t(each === "nebula" ? "toNebula" : "toJournal")}
						</Button>
					))}
				</div>
			</div>
		</li>
	);
}

interface ClosedProps {
	readonly day: Day;
	readonly harvest: Extract<Harvest, { kind: "kept" }>;
	readonly send: Send;
}

function Closed({ day, harvest, send }: ClosedProps): ReactNode {
	const { t } = useMessages(messages);
	const sending = useAction();
	const toNebula = harvest.results.filter(
		({ target, outcome, detail }) => target === "nebula" && outcome === "waiting" && detail === "Nebula",
	);
	const done = day.goals.filter(({ state }) => state.kind === "done").length;

	return (
		<>
			<section aria-label={t("dayTitle")} className={styles["titleBox"]} data-day-closed="">
				<small>
					{t(
						"closedSummary",
						done,
						day.goals.length,
						harvest.results.filter(({ outcome }) => outcome !== "failed").length,
					)}
				</small>
				<strong>{day.title === "" ? t("untitledDay") : day.title}</strong>
			</section>
			{harvest.results.length === 0 ? null : (
				<section aria-label={t("whereWent")} className={styles["section"]}>
					<div className={styles["sectionHead"]}>
						<h3>{t("whereWent")}</h3>
					</div>
					<ul className={styles["list"]}>
						{harvest.results.map((result) => (
							<li className={styles["followUp"]} data-result={result.outcome} key={result.id}>
								<span aria-hidden="true" className={styles[result.outcome === "failed" ? "bad" : "icon"]}>
									{result.outcome === "failed" ? (
										<ErrorIcon />
									) : result.outcome === "waiting" ? (
										<RefreshIcon />
									) : (
										<CheckIcon />
									)}
								</span>
								<div className={styles["said"]}>
									<p className={styles["what"]}>{result.text}</p>
									<small>
										{result.outcome === "waiting" ? t("waitingFor", result.detail) : result.detail}
									</small>
								</div>
							</li>
						))}
					</ul>
				</section>
			)}
			{toNebula.length === 0 ? null : (
				<div className={styles["acts"]}>
					<ErrorLine text={sending.error} />
					<Button
						data-to-nebula=""
						hierarchy="primary"
						onClick={() => void sending.run(async (context) => send.toNebula({}, context))}
						pending={sending.pending}
					>
						{t("sendToNebula", toNebula.length)}
					</Button>
				</div>
			)}
		</>
	);
}

/** The nudge to close today, or a reminder that `date` before it wasn't. */
export function CloseNudge({ text, onClose }: { readonly text: string; readonly onClose: () => void }): ReactNode {
	const { t } = useMessages(messages);

	return (
		<div className={styles["nudge"]} data-close-nudge="">
			<span>{text}</span>
			<Button density="compact" hierarchy="secondary" onClick={onClose}>
				{t("closeTheDay")}
			</Button>
		</div>
	);
}
