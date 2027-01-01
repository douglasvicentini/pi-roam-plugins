// Today over whatever page shows: the Day's goals, at most three, a goal of one's own (a fourth swaps one out to the
// Desk), and the journal.
import { Button, Checkbox, IconButton, Input, Modal } from "@earendil-works/elanor-react";
import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArchiveIcon,
	CheckIcon,
	CloseIcon,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	Menu,
	MenuBookIcon,
	MoreHorizIcon,
	NotAvailable,
	OpenInNewIcon,
	plugin,
	RefreshIcon,
	SheetFrame,
	TaskAltIcon,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type ModalRouteProps, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useState } from "react";
import {
	DAY_ENDS_AT,
	type Day,
	DayOf,
	type Draft,
	GOALS_MAX,
	type Goal,
	isStale,
	type NewGoal,
	type Source,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { daybookPlugin } from "../plugin.ts";
import { Choices } from "./choices.tsx";
import { CloseDay, CloseNudge } from "./close-day.tsx";
import { workday } from "./dates.ts";
import { useDesk, useMinute, usePastEnd, useToday } from "./day-here.ts";
import { useFollowUps } from "./follow-ups.ts";
import { JournalView } from "./journal.tsx";
import { useMorningDraft } from "./morning.ts";
import { NotPicked } from "./not-picked.tsx";
import styles from "./today.module.css";

const page = plugin(daybookPlugin.name);

/** Where Today shows. */
export const TodayModalRoute = page.modalRoute("today");

// Drafts survive a plugin reload, which draws the page again from nothing.
const GoalDraft = page.pageSlot<string>("goal-draft", { initial: "" });
const LineDraft = page.pageSlot<string>("line-draft", { initial: "" });
// The draft's goals left out, by the Day's date; a goal's text being edited, by the date and its id.
const DraftLeft = page.pageSlot<readonly string[]>("draft-left", { initial: [] });
const GoalEditing = page.pageSlot<string | null>("goal-editing", { initial: null });

export type Send = Extract<ReturnType<typeof useToday>, { kind: "ready" }>["held"]["plain"];

/** Today. */
export function TodayPage({ close }: ModalRouteProps): ReactNode {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const { ref } = useOverlayCommandScope();
	const body = <Body />;

	if (narrow) {
		return (
			<SheetFrame onClose={close} title={t("today")}>
				{body}
			</SheetFrame>
		);
	}

	return (
		<Modal.Root
			onOpenChange={(open) => {
				if (!open) {
					close();
				}
			}}
			open
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles["today"]} ref={ref}>
						<header className={styles["head"]}>
							<Modal.Title>{t("today")}</Modal.Title>
							<Modal.Close render={<IconButton aria-label={t("close")} hierarchy="tertiary" />}>
								<CloseIcon />
							</Modal.Close>
						</header>
						{body}
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Body(): ReactNode {
	const hold = useToday();
	const [view, setView] = useState<{ readonly kind: "close"; readonly date: string } | { readonly kind: "journal" }>();
	const back = () => {
		setView(undefined);
	};

	if (view?.kind === "close") {
		return <CloseDay back={back} date={view.date} />;
	}

	if (view?.kind === "journal") {
		return <JournalView back={back} />;
	}

	const setClosing = (date: string) => {
		setView({ kind: "close", date });
	};

	const openJournal = () => {
		setView({ kind: "journal" });
	};

	switch (hold.kind) {
		case "loading":
			return <div className={styles["page"]} data-today="loading" />;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return (
				<div className={styles["page"]}>
					<ErrorLine text={hold.error} />
				</div>
			);
		case "ready":
			return <Ready close={setClosing} day={hold.held.data.day} journal={openJournal} send={hold.held.plain} />;
	}
}

const DAY = ["day"] as const;
const DAY_MS = 24 * 3_600_000;
const WEEKDAY = { weekday: "long", timeZone: "UTC" } as const;
const FRIDAY = 5;

/** The reminder that the Day before wasn't closed, with its goals or journal, or that today is past its end. */
function Nudges({ day, close }: { readonly day: Day; readonly close: (date: string) => void }): ReactNode {
	const { t } = useMessages(messages);
	const yesterday = workday(day.date, -1);
	const before = useHeld(DayOf, { date: yesterday }, DAY);
	const last = before.kind === "ready" ? before.held.data.day : undefined;
	const isLate = usePastEnd();

	return (
		<>
			{last !== undefined && last.closedAt === null && (last.goals.length > 0 || last.journal.length > 0) ? (
				<CloseNudge
					onClose={() => {
						close(yesterday);
					}}
					text={
						Date.parse(day.date) - Date.parse(yesterday) > DAY_MS
							? t("dayOpen", new Date(Date.parse(yesterday)).toLocaleDateString(undefined, WEEKDAY))
							: t("yesterdayOpen")
					}
				/>
			) : null}
			{isLate && day.closedAt === null && day.goals.length > 0 ? (
				<CloseNudge
					onClose={() => {
						close(day.date);
					}}
					text={t("pastEnd", hourOf(DAY_ENDS_AT))}
				/>
			) : null}
		</>
	);
}

function hourOf(minutes: number): string {
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

interface ReadyProps {
	readonly day: Day;
	readonly send: Send;
	readonly close: (date: string) => void;
	readonly journal: () => void;
}

function Ready({ day, send, close, journal }: ReadyProps): ReactNode {
	const { t } = useMessages(messages);
	const gathered = useFollowUps();
	const draftAgain = useMorningDraft(day, send, gathered);
	const [swapping, setSwapping] = useState<{ readonly goal: NewGoal; readonly end: (added: boolean) => void }>();
	const adding = useAction();
	const done = day.goals.filter(({ state }) => state.kind === "done").length;
	const isFull = day.goals.length >= GOALS_MAX;

	/** Adds `goal`, or on a full Day once the person picked one to swap out for it; answers whether it was added. */
	const offer = async (goal: NewGoal): Promise<boolean> => {
		if (isFull) {
			return new Promise((end) => {
				setSwapping({ goal, end });
			});
		}

		return (await adding.run(async (context) => send.add({ goal, swapOut: null }, context))).kind === "done";
	};

	return (
		<div className={styles["page"]} data-today="">
			<Nudges close={close} day={day} />
			{day.draft === null || day.draft.kind === "taken" ? null : (
				<DraftSection
					again={draftAgain}
					date={day.date}
					draft={day.draft}
					hasGoals={day.goals.length > 0}
					send={send}
				/>
			)}
			<section aria-label={t("goals")} className={styles["section"]}>
				<div className={styles["sectionHead"]}>
					<h3>{t("goals")}</h3>
					{day.goals.length === 0 ? null : <small>{t("goalsDone", done, day.goals.length)}</small>}
				</div>
				{day.goals.length === 0 && day.draft?.kind !== "drafting" ? (
					<p className={styles["empty"]}>{t("noGoals")}</p>
				) : null}
				<ul className={styles["list"]}>
					{day.goals.map((goal) => (
						<GoalRow date={day.date} goal={goal} key={goal.id} send={send} />
					))}
				</ul>
				{swapping === undefined ? (
					<WriteGoal error={adding.error} isAdding={adding.pending} offer={offer} />
				) : (
					<Swap
						goal={swapping.goal}
						goals={day.goals}
						onEnd={(added) => {
							setSwapping(undefined);
							swapping.end(added);
						}}
						send={send}
					/>
				)}
			</section>
			<NotPicked
				gathered={gathered}
				isOpen={!isFull}
				pick={({ key, title, detail, source }) => void offer({ id: key, text: title, why: detail, source })}
				picked={
					new Set([
						...day.goals.map(({ id }) => id),
						...(day.draft?.kind === "ready" ? day.draft.goals.map(({ id }) => id) : []),
					])
				}
			/>
			<Journal day={day} send={send} />
			<div className={styles["acts"]}>
				<Button
					data-close-today=""
					hierarchy="secondary"
					iconStart={<ArchiveIcon />}
					onClick={() => {
						close(day.date);
					}}
				>
					{t(day.closedAt === null ? "closeTheDay" : "seeClosedDay")}
				</Button>
				<Button data-open-journal="" hierarchy="tertiary" iconStart={<MenuBookIcon />} onClick={journal}>
					{t(new Date().getDay() === FRIDAY ? "yourWeek" : "journalButton")}
				</Button>
			</div>
		</div>
	);
}

interface DraftProps {
	readonly date: string;
	readonly draft: Exclude<Draft, { kind: "taken" }>;
	readonly hasGoals: boolean;
	readonly send: Send;
	readonly again: () => void;
}

/** The model's draft of today's goals: being written, ready to take, or failed. */
function DraftSection({ date, draft, hasGoals, send, again }: DraftProps): ReactNode {
	const { t } = useMessages(messages);
	const taking = useAction();
	const now = useMinute();
	const [leftOut, setLeftOut] = usePageSlot(DraftLeft, date);
	const left = new Set(leftOut);

	if (draft.kind === "drafting") {
		return (
			<section aria-label={t("draft")} className={styles["section"]} data-draft="drafting">
				<div className={styles["sectionHead"]}>
					<h3>{t("drafting")}</h3>
				</div>
				{isStale(draft.at, now) ? (
					<div className={styles["acts"]}>
						<Button hierarchy="secondary" iconStart={<RefreshIcon />} onClick={again}>
							{t("draftAgain")}
						</Button>
					</div>
				) : null}
				{[1, 2, 3].map((n) => (
					<div className={styles["goal"]} key={n}>
						<span className={styles["number"]}>{n}</span>
						<div className={styles["said"]}>
							<span className={styles["skeleton"]} />
							<span className={`${styles["skeleton"] ?? ""} ${styles["short"] ?? ""}`} />
						</div>
					</div>
				))}
			</section>
		);
	}

	if (draft.kind === "failed") {
		return (
			<section aria-label={t("draft")} className={styles["section"]} data-draft="failed">
				<div className={styles["sectionHead"]}>
					<h3>{t("draftFor")}</h3>
				</div>
				<ErrorLine text={t("draftFailed", draft.error)} />
				<div className={styles["acts"]}>
					<Button hierarchy="secondary" iconStart={<RefreshIcon />} onClick={again}>
						{t("draftAgain")}
					</Button>
				</div>
			</section>
		);
	}

	const goals = draft.goals.filter(({ id }) => !left.has(id));

	if (draft.goals.length === 0) {
		return hasGoals ? null : <p className={styles["empty"]}>{t("nothingWaits")}</p>;
	}

	return (
		<section aria-label={t("draft")} className={styles["section"]} data-draft="ready">
			<div className={styles["sectionHead"]}>
				<h3>{t("draftFor")}</h3>
				<small>{t("draftCount", goals.length)}</small>
			</div>
			<ul className={styles["list"]}>
				{goals.map((goal, index) => (
					<li className={styles["goal"]} data-draft-goal={goal.id} key={goal.id}>
						<span className={styles["number"]}>{index + 1}</span>
						<div className={styles["said"]}>
							<p className={styles["what"]}>{goal.text}</p>
							{goal.why === "" ? null : <small>{goal.why}</small>}
							{goal.source === null ? null : <SourceLink source={goal.source} />}
						</div>
						<IconButton
							aria-label={t("leaveOut", goal.text.slice(0, 80))}
							density="compact"
							hierarchy="tertiary"
							onClick={() => {
								setLeftOut([...leftOut, goal.id]);
							}}
						>
							<CloseIcon />
						</IconButton>
					</li>
				))}
			</ul>
			<ErrorLine text={taking.error} />
			<div className={styles["acts"]}>
				<Button
					data-start-day=""
					hierarchy="primary"
					onClick={() =>
						void taking.run(async (context) => send.takeDraft({ ids: goals.map(({ id }) => id) }, context))
					}
					pending={taking.pending}
				>
					{t("startDay")}
				</Button>
				<Button hierarchy="tertiary" iconStart={<RefreshIcon />} onClick={again}>
					{t("draftAgain")}
				</Button>
			</div>
		</section>
	);
}

function GoalRow({ date, goal, send }: { readonly date: string; readonly goal: Goal; readonly send: Send }): ReactNode {
	const { t } = useMessages(messages);
	const acting = useAction();
	const menu = usePopup();
	const desk = useDesk();
	// A goal's id is its follow-up's, the same on another Day: the edit is this Day's.
	const [edited, setEdited] = usePageSlot(GoalEditing, `${date}:${goal.id}`);
	const editing = edited ?? undefined;
	const setEditing = (next: string | undefined) => setEdited(next ?? null);
	const { id, text, why, state, source } = goal;
	const act = (change: (context: Context) => Promise<null>) => void acting.run(change);

	/** Ticks the goal, and the Desk todo it came from with it. */
	const tick = (done: boolean) => {
		act(async (context) => {
			await send.tick({ id, done }, context);

			if (source?.kind === "desk") {
				await desk?.finish({ id: source.id, done }, context);
			}

			return null;
		});
	};

	return (
		<li className={styles["goal"]} data-goal={state.kind}>
			<Checkbox.Root
				aria-label={t("finish", text.slice(0, 80))}
				checked={state.kind === "done"}
				className={styles["tick"]}
				disabled={acting.pending}
				onCheckedChange={tick}
			>
				<CheckIcon />
			</Checkbox.Root>
			<div className={styles["said"]}>
				{editing === undefined ? (
					<p className={styles["what"]}>{text}</p>
				) : (
					<form
						className={styles["editing"]}
						onSubmit={(event) => {
							event.preventDefault();
							const next = editing.trim();

							if (next !== "") {
								act(async (context) => send.edit({ id, text: next }, context));
							}

							setEditing(undefined);
						}}
					>
						<Input
							aria-label={t("edit")}
							className={styles["field"]}
							maxLength={1000}
							onChange={(event) => {
								setEditing(event.currentTarget.value);
							}}
							value={editing}
						/>
						<Button density="compact" hierarchy="secondary" type="submit">
							{t("save")}
						</Button>
						<Button
							density="compact"
							hierarchy="tertiary"
							onClick={() => {
								setEditing(undefined);
							}}
						>
							{t("cancel")}
						</Button>
					</form>
				)}
				{why === "" ? null : <small>{why}</small>}
				{source === null ? null : <SourceLink source={source} />}
				{state.kind === "suggested" ? (
					<div className={styles["suggest"]} data-suggested="">
						<TaskAltIcon />
						<span>{t("looksDone", state.because)}</span>
						<Button
							density="compact"
							hierarchy="secondary"
							onClick={() => {
								tick(true);
							}}
						>
							{t("yesDone")}
						</Button>
						<Button
							density="compact"
							hierarchy="tertiary"
							onClick={() => {
								act(async (context) => send.notYet({ id }, context));
							}}
						>
							{t("notYet")}
						</Button>
					</div>
				) : null}
				<ErrorLine text={acting.error} />
			</div>
			<Menu.Root popup={menu}>
				<Menu.Trigger
					render={
						<IconButton
							aria-label={t("more", text.slice(0, 80))}
							density="compact"
							disabled={acting.pending}
							hierarchy="tertiary"
						>
							<MoreHorizIcon />
						</IconButton>
					}
				/>
				<Menu.Portal>
					<Menu.Positioner align="end" sideOffset={4}>
						<Menu.Popup>
							<Menu.Item
								icon={<EditIcon />}
								onClick={() => {
									setEditing(text);
								}}
							>
								{t("edit")}
							</Menu.Item>
							<Menu.Item
								icon={<DeleteIcon />}
								onClick={() => {
									act(async (context) => send.remove({ id }, context));
								}}
							>
								{t("remove")}
							</Menu.Item>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</li>
	);
}

interface WriteGoalProps {
	readonly offer: (goal: NewGoal) => Promise<boolean>;
	readonly isAdding: boolean;
	readonly error: string | undefined;
}

function WriteGoal({ offer, isAdding, error }: WriteGoalProps): ReactNode {
	const { t } = useMessages(messages);
	const [text, setText] = usePageSlot(GoalDraft);
	const isBlank = text.trim() === "";

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();

				if (!isBlank) {
					void offer({ id: uuidv7(), text: text.trim(), why: "", source: null }).then((added) => {
						if (added) {
							setText("");
						}
					});
				}
			}}
		>
			<div className={styles["write"]}>
				<Input
					aria-label={t("writeGoal")}
					className={styles["field"]}
					data-today-write=""
					maxLength={1000}
					onChange={(event) => {
						setText(event.currentTarget.value);
					}}
					placeholder={t("writeGoal")}
					value={text}
				/>
				<IconButton aria-label={t("addGoal")} disabled={isBlank || isAdding} hierarchy="tertiary" type="submit">
					<AddIcon />
				</IconButton>
			</div>
			<ErrorLine text={error} />
		</form>
	);
}

interface SwapProps {
	readonly goal: NewGoal;
	readonly goals: readonly Goal[];
	readonly send: Send;
	readonly onEnd: (added: boolean) => void;
}

/** A fourth goal: which open one goes back to the Desk for it. */
function Swap({ goal, goals, send, onEnd }: SwapProps): ReactNode {
	const { t } = useMessages(messages);
	const desk = useDesk();
	const swapping = useAction();
	const open = goals.filter(({ state }) => state.kind !== "done");
	const [out, setOut] = useState(open.at(-1)?.id);

	const swap = async () => {
		const leaving = open.find(({ id }) => id === out);

		if (leaving === undefined) {
			return;
		}

		const done = await swapping.run(async (context) => {
			// On the Desk first: the same id again keeps it once, so a retry after a failed swap loses nothing. A goal from
			// the Desk is that todo, still there.
			if (leaving.source?.kind !== "desk") {
				await desk?.keep(
					{ id: `daybook-${leaving.id}`, drawer: "todo", parts: [leaving.text], from: null },
					context,
				);
			}

			return send.add({ goal, swapOut: leaving.id }, context);
		});

		if (done.kind === "done") {
			onEnd(true);
		}
	};

	return (
		<div className={styles["swap"]} data-today-swap="">
			<strong>{t("full")}</strong>
			<p className={styles["adding"]}>
				<small>{t("adding")}</small>
				{goal.text}
			</p>
			<small>{t(desk === undefined ? "pickSwapNoDesk" : "pickSwap")}</small>
			<Choices
				choices={open.map(({ id, text }) => ({ value: id, label: text }))}
				label={t("pickSwap")}
				onChange={setOut}
				value={out}
			/>
			<ErrorLine text={swapping.error} />
			<div className={styles["acts"]}>
				<Button
					disabled={out === undefined}
					hierarchy="primary"
					onClick={() => void swap()}
					pending={swapping.pending}
				>
					{t(desk === undefined ? "swapDrop" : "swap")}
				</Button>
				<Button
					hierarchy="tertiary"
					onClick={() => {
						onEnd(false);
					}}
				>
					{t("keepThree")}
				</Button>
			</div>
		</div>
	);
}

function Journal({ day, send }: { readonly day: Day; readonly send: Send }): ReactNode {
	const { t } = useMessages(messages);
	const [text, setText] = usePageSlot(LineDraft);
	const writing = useAction();
	const isBlank = text.trim() === "";

	return (
		<section aria-label={t("journal")} className={styles["section"]}>
			<div className={styles["sectionHead"]}>
				<h3>{t("journal")}</h3>
				{day.journal.length === 0 ? null : <small>{t("lines", day.journal.length)}</small>}
			</div>
			<ul className={styles["lines"]}>
				{day.journal.map(({ id, at, text: line }) => (
					<li key={id}>
						<time dateTime={new Date(at).toISOString()}>
							{new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
						</time>
						<span>{line}</span>
					</li>
				))}
			</ul>
			<form
				onSubmit={(event) => {
					event.preventDefault();

					if (isBlank) {
						return;
					}

					void writing
						.run(async (context) => send.write({ id: uuidv7(), text: text.trim() }, context))
						.then((done) => {
							if (done.kind === "done") {
								setText("");
							}
						});
				}}
			>
				<div className={styles["write"]}>
					<Input
						aria-label={t("writeLine")}
						className={styles["field"]}
						maxLength={1000}
						onChange={(event) => {
							setText(event.currentTarget.value);
						}}
						placeholder={t("writeLine")}
						value={text}
					/>
					<IconButton
						aria-label={t("addLine")}
						disabled={isBlank || writing.pending}
						hierarchy="tertiary"
						type="submit"
					>
						<AddIcon />
					</IconButton>
				</div>
				<ErrorLine text={writing.error} />
			</form>
		</section>
	);
}

/** Where a goal came from, as a link: a pull request opens on GitHub, a session here. */
function SourceLink({ source }: { readonly source: Source }): ReactNode {
	const { t } = useMessages(messages);
	const links = useLinks();

	switch (source.kind) {
		case "pr":
			return (
				<a className={styles["source"]} href={source.url} rel="noreferrer" target="_blank">
					<OpenInNewIcon />
					{t("openPull")}
				</a>
			);
		case "session":
			return (
				<a className={styles["source"]} href={links.href({ kind: "workspace", workspace: source.session })}>
					<OpenInNewIcon />
					{t("openSession", source.name)}
				</a>
			);
		default:
			return null;
	}
}
