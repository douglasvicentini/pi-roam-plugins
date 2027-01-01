// Settled GradedCheckCard (entryRenderer for CheckResultEntry): renders verdict, learner's pick/answer,
// confidence, recorded thinking, and collapsible revealed explanation or committed reference answer.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Chip, Collapsible } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import { SettledCheck } from "../../contract.ts";
import { messages } from "../../messages.ts";
import styles from "./tutor.module.css";

type VerdictKey =
	| "verdictCorrect"
	| "verdictIncorrect"
	| "verdictDontKnow"
	| "verdictRecall"
	| "verdictDeclined"
	| "verdictExpired";

function verdictMeta(verdict: SettledCheck["verdict"]): {
	readonly key: VerdictKey;
	readonly semantic: "positive" | "negative" | "neutral";
} {
	switch (verdict) {
		case "correct":
			return { key: "verdictCorrect", semantic: "positive" };
		case "incorrect":
			return { key: "verdictIncorrect", semantic: "negative" };
		case "dont_know":
			return { key: "verdictDontKnow", semantic: "neutral" };
		case "recall":
			return { key: "verdictRecall", semantic: "neutral" };
		case "declined":
			return { key: "verdictDeclined", semantic: "neutral" };
		case "expired":
			return { key: "verdictExpired", semantic: "neutral" };
	}
}

export function GradedCheckCard({ entry }: EntryRendererProps<SettledCheck>): ReactNode {
	const { t } = useMessages(messages);

	if (checkValue(SettledCheck, entry.data) !== undefined) {
		return null;
	}

	const data = entry.data;
	const meta = verdictMeta(data.verdict);

	return (
		<div className={styles.card} data-tutor-graded={data.verdict}>
			<div className={styles.headerRow}>
				<div className={styles.badges}>
					<Chip.Root density="compact" semantic={meta.semantic} variant="soft">
						<Chip.Label>{t(meta.key)}</Chip.Label>
					</Chip.Root>
					{data.nodeLabel ? (
						<Chip.Root density="compact" semantic="neutral" variant="outline">
							<Chip.Label>{data.nodeLabel}</Chip.Label>
						</Chip.Root>
					) : null}
					{data.confidence !== undefined ? (
						<span className={styles.muted}>
							{t("confidenceLabel")} {t("confidencePct", data.confidence)}
						</span>
					) : null}
				</div>
				<span className={styles.muted}>
					{data.role === "probe" ? t("roleProbe") : data.role === "predict" ? t("rolePredict") : t("roleCheck")}
				</span>
			</div>

			<div className={`${styles.prompt} ${styles.selectableBody}`} data-selectable="">
				<Markdown text={data.question} />
			</div>

			{data.kind === "mc" && data.pickedText !== undefined ? (
				<div className={styles.option} data-state={data.verdict === "correct" ? "correct" : "wrong"}>
					<span aria-hidden="true">{data.verdict === "correct" ? "✓" : "✕"}</span>
					<div className={`${styles.optionBody} ${styles.selectableBody}`}>
						<span className={styles.muted}>{t("yourPick")}: </span>
						<Markdown text={data.pickedText} />
					</div>
				</div>
			) : null}

			{data.kind === "mc" && data.verdict !== "correct" && data.correctText !== undefined ? (
				<div className={styles.option} data-state="correct">
					<span aria-hidden="true">✓</span>
					<div className={`${styles.optionBody} ${styles.selectableBody}`}>
						<span className={styles.muted}>{t("correctAnswer")}: </span>
						<Markdown text={data.correctText} />
					</div>
				</div>
			) : null}

			{data.kind === "recall" && data.answerText !== undefined ? (
				<div className={`${styles.quote} ${styles.selectableBody}`} data-selectable="">
					<span className={styles.quoteLabel}>{t("recallLabel")}:</span>
					<Markdown text={data.answerText} />
				</div>
			) : null}

			{data.thinking ? (
				<div className={`${styles.quote} ${styles.selectableBody}`} data-selectable="">
					<span className={styles.quoteLabel}>{t("yourThinking")}:</span>
					{data.thinking}
				</div>
			) : null}

			{data.thinkingWhileReading ? (
				<div className={`${styles.quote} ${styles.selectableBody}`} data-selectable="">
					<span className={styles.quoteLabel}>{t("whileReadingLabel")}:</span>
					{data.thinkingWhileReading}
				</div>
			) : null}

			{data.explanation ? (
				<Collapsible.Root defaultOpen={data.verdict === "incorrect" || data.verdict === "dont_know"}>
					<Collapsible.Trigger data-tutor-why-trigger="">{t("whyTitle")}</Collapsible.Trigger>
					<Collapsible.Panel className={`${styles.collapsiblePanel} ${styles.selectableBody}`}>
						<Markdown text={data.explanation} />
					</Collapsible.Panel>
				</Collapsible.Root>
			) : null}

			{data.referenceAnswer ? (
				<Collapsible.Root defaultOpen={data.verdict === "dont_know"}>
					<Collapsible.Trigger data-tutor-reference-trigger="">{t("referenceTitle")}</Collapsible.Trigger>
					<Collapsible.Panel className={`${styles.collapsiblePanel} ${styles.selectableBody}`}>
						<Markdown text={data.referenceAnswer} />
					</Collapsible.Panel>
				</Collapsible.Root>
			) : null}
		</div>
	);
}
