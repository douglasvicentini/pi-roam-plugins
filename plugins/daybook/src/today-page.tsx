// Today over whatever page shows: the Day's goals, at most three, a goal of one's own (a fourth swaps one out to the
// Desk), and the journal.
import { Button, Checkbox, IconButton, Modal } from "@earendil-works/elanor-react";
import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CheckIcon,
	CloseIcon,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	Menu,
	MoreHorizIcon,
	NotAvailable,
	plugin,
	SheetFrame,
	useAction,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type ModalRouteProps, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useState } from "react";
import { type Day, GOALS_MAX, type Goal, type NewGoal } from "../contract.ts";
import { messages } from "../messages.ts";
import { daybookPlugin } from "../plugin.ts";
import { useDesk, useToday } from "./day-here.ts";
import styles from "./today.module.css";

const page = plugin(daybookPlugin.name);

/** Where Today shows. */
export const TodayModalRoute = page.modalRoute("today");

// Drafts survive a plugin reload, which draws the page again from nothing.
const GoalDraft = page.pageSlot<string>("goal-draft", { initial: "" });
const LineDraft = page.pageSlot<string>("line-draft", { initial: "" });

type Send = Extract<ReturnType<typeof useToday>, { kind: "ready" }>["held"]["plain"];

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
			return <Ready day={hold.held.data.day} send={hold.held.plain} />;
	}
}

function Ready({ day, send }: { readonly day: Day; readonly send: Send }): ReactNode {
	const { t } = useMessages(messages);
	const done = day.goals.filter(({ state }) => state.kind === "done").length;

	return (
		<div className={styles["page"]} data-today="">
			<section aria-label={t("goals")} className={styles["section"]}>
				<div className={styles["sectionHead"]}>
					<h3>{t("goals")}</h3>
					{day.goals.length === 0 ? null : <small>{t("goalsDone", done, day.goals.length)}</small>}
				</div>
				{day.goals.length === 0 ? <p className={styles["empty"]}>{t("noGoals")}</p> : null}
				<ul className={styles["list"]}>
					{day.goals.map((goal) => (
						<GoalRow goal={goal} key={goal.id} send={send} />
					))}
				</ul>
				<WriteGoal goals={day.goals} send={send} />
			</section>
			<Journal day={day} send={send} />
		</div>
	);
}

function GoalRow({ goal, send }: { readonly goal: Goal; readonly send: Send }): ReactNode {
	const { t } = useMessages(messages);
	const acting = useAction();
	const menu = usePopup();
	const [editing, setEditing] = useState<string | undefined>(undefined);
	const { id, text, why, state } = goal;
	const act = (change: (context: Context) => Promise<null>) => void acting.run(change);

	return (
		<li className={styles["goal"]} data-goal={state.kind}>
			<Checkbox.Root
				aria-label={t("finish", text.slice(0, 80))}
				checked={state.kind === "done"}
				className={styles["tick"]}
				disabled={acting.pending}
				onCheckedChange={(next) => {
					act(async (context) => send.tick({ id, done: next }, context));
				}}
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
						<input
							aria-label={t("edit")}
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

function WriteGoal({ goals, send }: { readonly goals: readonly Goal[]; readonly send: Send }): ReactNode {
	const { t } = useMessages(messages);
	const [text, setText] = usePageSlot(GoalDraft);
	const [swapping, setSwapping] = useState<NewGoal | undefined>(undefined);
	const adding = useAction();
	const isBlank = text.trim() === "";

	const add = async (goal: NewGoal) => {
		const done = await adding.run(async (context) => send.add({ goal, swapOut: null }, context));

		if (done.kind === "done") {
			setText("");
		}
	};

	if (swapping !== undefined) {
		return (
			<Swap
				goal={swapping}
				goals={goals}
				onEnd={(added) => {
					setSwapping(undefined);

					if (added) {
						setText("");
					}
				}}
				send={send}
			/>
		);
	}

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();

				if (isBlank) {
					return;
				}

				const goal = { id: uuidv7(), text: text.trim(), why: "", source: null };

				if (goals.length >= GOALS_MAX) {
					setSwapping(goal);
				} else {
					void add(goal);
				}
			}}
		>
			<div className={styles["write"]}>
				<input
					aria-label={t("writeGoal")}
					data-today-write=""
					maxLength={1000}
					onChange={(event) => {
						setText(event.currentTarget.value);
					}}
					placeholder={t("writeGoal")}
					value={text}
				/>
				<IconButton
					aria-label={t("addGoal")}
					disabled={isBlank || adding.pending}
					hierarchy="tertiary"
					type="submit"
				>
					<AddIcon />
				</IconButton>
			</div>
			<ErrorLine text={adding.error} />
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
			// On the Desk first: the same id again keeps it once, so a retry after a failed swap loses nothing.
			await desk?.keep({ id: `daybook-${leaving.id}`, drawer: "todo", parts: [leaving.text], from: null }, context);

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
			<fieldset className={styles["choices"]}>
				<legend className={styles["hidden"]}>{t("pickSwap")}</legend>
				{open.map(({ id, text }) => (
					<label className={styles["choice"]} key={id}>
						<input
							checked={out === id}
							name="swap-out"
							onChange={() => {
								setOut(id);
							}}
							type="radio"
						/>
						<span>{text}</span>
					</label>
				))}
			</fieldset>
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
					<input
						aria-label={t("writeLine")}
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
