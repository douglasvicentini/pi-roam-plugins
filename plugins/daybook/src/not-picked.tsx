// What waits on the person and isn't a goal today, by source, each row ready to become one. A source still asking,
// failing or off says so in a row of its own.
import { Button } from "@earendil-works/elanor-react";
import {
	AddIcon,
	CallSplitIcon,
	ChatBubbleIcon,
	ChevronRightIcon,
	ErrorIcon,
	InboxIcon,
	InfoIcon,
	RefreshIcon,
	TaskAltIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { type FollowUp, type FollowUpGroup, Pulls } from "../contract.ts";
import { messages } from "../messages.ts";
import type { Gathered } from "./follow-ups.ts";
import styles from "./today.module.css";

const ICONS = {
	github: CallSplitIcon,
	sessions: ChatBubbleIcon,
	inbox: InboxIcon,
	desk: TaskAltIcon,
} as const satisfies Record<FollowUpGroup, unknown>;

interface NotPickedProps {
	readonly gathered: readonly Gathered[];
	/** The keys of the follow-ups already goals today. */
	readonly picked: ReadonlySet<string>;
	readonly isOpen: boolean;
	readonly pick: (followUp: FollowUp) => void;
}

/** The follow-ups not picked. */
export function NotPicked({ gathered, picked, isOpen, pick }: NotPickedProps): ReactNode {
	const { t } = useMessages(messages);
	const groups = gathered.map((group) => ({ ...group, items: group.items.filter(({ key }) => !picked.has(key)) }));
	const count = groups.reduce((sum, { items }) => sum + items.length, 0);

	return (
		<details className={styles["notPicked"]} data-not-picked="" open={isOpen}>
			<summary>
				<ChevronRightIcon />
				<span>{t("notPicked")}</span>
				<small>{count}</small>
			</summary>
			{groups.map((group) => (
				<Group group={group} key={group.group} pick={pick} />
			))}
		</details>
	);
}

function Group({ group, pick }: { readonly group: Gathered; readonly pick: (followUp: FollowUp) => void }): ReactNode {
	const { t } = useMessages(messages);
	const { read, items, failed } = group;
	const Icon = ICONS[group.group];

	return (
		<section aria-label={t(group.group)} className={styles["group"]} data-group={group.group}>
			<h4>{t(group.group)}</h4>
			<ul className={styles["list"]}>
				{read.kind === "loading" ? <Note icon={<RefreshIcon />} text={t("asking")} /> : null}
				{read.kind === "failed" ? (
					<Note icon={<ErrorIcon />} isBad text={t("sourceFailed", read.error)}>
						{group.group === "github" ? <AskAgain /> : null}
					</Note>
				) : null}
				{read.kind === "off" ? <Note icon={<InfoIcon />} text={t(read.why)} /> : null}
				{failed.map(({ host, error }) => (
					<Note icon={<ErrorIcon />} isBad key={host} text={t("hostFailed", host, error)}>
						<AskAgain />
					</Note>
				))}
				{read.kind === "ready" && items.length === 0 && failed.length === 0 ? (
					<Note icon={<Icon />} text={t("nothingHere")} />
				) : null}
				{items.map((item) => (
					<li className={styles["followUp"]} data-follow-up={item.key} key={item.key}>
						<span aria-hidden="true" className={styles["icon"]}>
							<Icon />
						</span>
						<div className={styles["said"]}>
							<p className={styles["what"]}>{item.title}</p>
							{item.detail === "" ? null : <small>{item.detail}</small>}
						</div>
						<Button
							density="compact"
							hierarchy="tertiary"
							iconStart={<AddIcon />}
							onClick={() => {
								pick(item);
							}}
						>
							{t("makeGoal")}
						</Button>
					</li>
				))}
			</ul>
		</section>
	);
}

interface NoteProps {
	readonly icon: ReactNode;
	readonly text: string;
	readonly isBad?: boolean;
	readonly children?: ReactNode;
}

function Note({ icon, text, isBad = false, children }: NoteProps): ReactNode {
	return (
		<li className={styles["followUp"]} data-source-note={isBad ? "failed" : ""}>
			<span aria-hidden="true" className={styles[isBad ? "bad" : "icon"]}>
				{icon}
			</span>
			<div className={styles["said"]}>
				<small>{text}</small>
			</div>
			{children}
		</li>
	);
}

const NOTHING = [] as const;

function AskAgain(): ReactNode {
	const { t } = useMessages(messages);
	const hold = useHeld(Pulls, {}, NOTHING);
	const asking = useAction();

	if (hold.kind !== "ready") {
		return null;
	}

	return (
		<Button
			density="compact"
			hierarchy="tertiary"
			iconStart={<RefreshIcon />}
			onClick={() => void asking.run(async (context) => hold.held.plain.refresh({}, context))}
			pending={asking.pending}
		>
			{t("tryAgain")}
		</Button>
	);
}
