// Inline CheckCard (requestForm for CheckRequest): supports Multiple Choice and Free Recall,
// 0-100% confidence slider, "I don't know", think-out-loud, collapsible while-reading note,
// collapsed "Check your understanding" reveal on teaching check steps, and pageSlot draft survival.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Collapsible, Field, Notice, Radio, Stack, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, plugin, type RequestFormProps, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type CheckAnswer, type CheckRequestInput, checkAnswerProblem } from "../../contract.ts";
import { messages } from "../../messages.ts";
import { tutorPlugin } from "../../plugin.ts";
import styles from "./tutor.module.css";

const tutorWeb = plugin(tutorPlugin.name);

type CheckDraft = {
	readonly revealed: boolean;
	readonly pickedIndex: number; // -1 means none selected
	readonly answerText: string;
	readonly confidence: number;
	readonly thinking: string;
	readonly thinkingWhileReading: string;
};

const INITIAL_DRAFT: CheckDraft = {
	revealed: false,
	pickedIndex: -1,
	answerText: "",
	confidence: 50,
	thinking: "",
	thinkingWhileReading: "",
};

export const CheckDraftSlot = tutorWeb.pageSlot<CheckDraft>("check-draft", {
	initial: INITIAL_DRAFT,
});

export function CheckCard(props: RequestFormProps<CheckRequestInput, CheckAnswer>): ReactNode {
	const { request, input, canAnswer, refreshing, pending, failed } = props;
	const { t } = useMessages(messages);
	const [draft, setDraftSlot] = usePageSlot(CheckDraftSlot, request);
	const [validationError, setValidationError] = useState<string | null>(null);
	const cardRef = useRef<HTMLDivElement>(null);
	const isOpen = input.role !== "check" || draft.revealed;

	// On arrival and on reveal the answer takes the focus, unless the person is typing elsewhere.
	useEffect(() => {
		if (!isOpen || !canAnswer || typingIn(document.activeElement)) return;
		const card = cardRef.current;
		const target =
			card?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
			card?.querySelector<HTMLElement>('[role="radio"]') ??
			card?.querySelector<HTMLElement>("textarea");
		target?.focus();
	}, [isOpen, canAnswer]);

	// Settled forms show in the CheckResultEntry card right below in the transcript.
	if (!canAnswer && !refreshing) {
		return null;
	}

	const updateDraft = (patch: Partial<CheckDraft>) => {
		const next: CheckDraft = { ...draft, ...patch };
		setDraftSlot(next);
		setValidationError(null);
		const candidate: CheckAnswer = {
			dontKnow: false,
			...(next.pickedIndex >= 0 ? { pickedIndex: next.pickedIndex } : {}),
			...(next.answerText.length > 0 ? { answerText: next.answerText } : {}),
			confidence: next.confidence,
			...(next.thinking.length > 0 ? { thinking: next.thinking } : {}),
			...(next.thinkingWhileReading.length > 0 ? { thinkingWhileReading: next.thinkingWhileReading } : {}),
		};
		props.setDraft(candidate);
	};

	const submit = (dontKnow: boolean) => {
		const thinking = draft.thinking.trim();
		const thinkingWhileReading = draft.thinkingWhileReading.trim();

		const answer: CheckAnswer = dontKnow
			? {
					dontKnow: true,
					...(thinking ? { thinking } : {}),
					...(thinkingWhileReading ? { thinkingWhileReading } : {}),
				}
			: input.kind === "mc"
				? {
						dontKnow: false,
						...(draft.pickedIndex >= 0 ? { pickedIndex: draft.pickedIndex } : {}),
						confidence: draft.confidence,
						...(thinking ? { thinking } : {}),
						...(thinkingWhileReading ? { thinkingWhileReading } : {}),
					}
				: {
						dontKnow: false,
						answerText: draft.answerText.trim(),
						...(thinking ? { thinking } : {}),
						...(thinkingWhileReading ? { thinkingWhileReading } : {}),
					};

		const problem = checkAnswerProblem(input, answer);
		if (problem !== undefined) {
			setValidationError(input.kind === "mc" ? t("pickOptionError") : t("writeAnswerError"));
			return;
		}
		setValidationError(null);
		void props.answer(answer);
	};

	if (!isOpen) {
		return (
			<div className={styles.form} data-tutor-check-collapsed="">
				{/* Before the question shows: what the reading raised, not yet what the question does. */}
				<Collapsible.Root>
					<Collapsible.Trigger>{t("whileReadingTrigger")}</Collapsible.Trigger>
					<Collapsible.Panel className={styles.collapsiblePanel}>
						<TextArea
							data-tutor-while-reading=""
							disabled={pending}
							onChange={(event) => updateDraft({ thinkingWhileReading: event.currentTarget.value })}
							placeholder={t("whileReadingPlaceholder")}
							value={draft.thinkingWhileReading}
						/>
					</Collapsible.Panel>
				</Collapsible.Root>
				<div className={styles.revealBox}>
					<span className={styles.muted}>{t("revealHint")}</span>
					<Button
						data-tutor-reveal=""
						disabled={pending}
						hierarchy="primary"
						onClick={() => updateDraft({ revealed: true })}
					>
						{t("revealButton")}
					</Button>
				</div>
			</div>
		);
	}

	const options = input.options ?? [];

	return (
		<Stack
			align="stretch"
			className={styles.form}
			data-tutor-check-card={input.kind}
			gap="medium"
			onKeyDown={(event) => {
				if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || !canAnswer || pending) return;
				event.preventDefault();
				submit(false);
			}}
			ref={cardRef}
		>
			<div className={`${styles.prompt} ${styles.selectableBody}`} data-selectable="">
				<Markdown text={input.question} />
			</div>

			{input.kind === "mc" ? (
				<>
					<Radio.Group
						className={styles.options}
						disabled={pending}
						onValueChange={(value) => {
							const idx = Number(value);
							if (Number.isInteger(idx) && idx >= 0) updateDraft({ pickedIndex: idx });
						}}
						value={draft.pickedIndex >= 0 ? String(draft.pickedIndex) : ""}
					>
						{options.map((opt, idx) => {
							const selected = draft.pickedIndex === idx;
							const optionId = `tutor-opt-${request}-${idx}`;
							return (
								<label
									className={styles.option}
									data-tutor-option={idx}
									data-selected={selected ? "true" : "false"}
									htmlFor={optionId}
									key={`${input.checkId}-${idx}`}
								>
									<Radio.Root id={optionId} value={String(idx)}>
										<Radio.Indicator />
									</Radio.Root>
									<span className={`${styles.optionBody} ${styles.selectableBody}`}>
										<Markdown text={opt} />
									</span>
								</label>
							);
						})}
					</Radio.Group>

					<div className={styles.confidenceRow}>
						<div className={styles.sliderWrap}>
							<label className={styles.muted} htmlFor={`tutor-conf-${request}`}>
								{t("confidenceLabel")}
							</label>
							<input
								aria-label={t("confidenceLabel")}
								className={styles.slider}
								data-tutor-confidence=""
								disabled={pending}
								id={`tutor-conf-${request}`}
								max={100}
								min={0}
								onChange={(event) => updateDraft({ confidence: Number(event.currentTarget.value) })}
								step={5}
								type="range"
								value={draft.confidence}
							/>
							<span className={styles.confidenceValue}>{t("confidencePct", draft.confidence)}</span>
						</div>
						<Button
							data-tutor-dont-know=""
							density="compact"
							disabled={!canAnswer || pending}
							hierarchy="tertiary"
							onClick={() => submit(true)}
						>
							{t("dontKnow")}
						</Button>
					</div>

					<Field.Root>
						<Field.Label>{t("thinkOutLoudLabel")}</Field.Label>
						<TextArea
							data-tutor-thinking=""
							disabled={pending}
							onChange={(event) => updateDraft({ thinking: event.currentTarget.value })}
							placeholder={t("thinkOutLoudPlaceholder")}
							value={draft.thinking}
						/>
					</Field.Root>
				</>
			) : (
				<Field.Root>
					<Field.Label>{t("recallLabel")}</Field.Label>
					<TextArea
						data-tutor-recall=""
						disabled={pending}
						onChange={(event) => updateDraft({ answerText: event.currentTarget.value })}
						placeholder={t("recallPlaceholder")}
						value={draft.answerText}
					/>
				</Field.Root>
			)}

			{validationError ? <ErrorLine text={validationError} /> : null}

			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("submitFailed")}</Notice.Title>
				</Notice.Root>
			) : null}

			<div className={styles.actions}>
				<span className={styles.muted}>
					{input.kind === "mc" ? t("explanationRevealsAfter") : t("gradedAgainstReference")}
				</span>
				<div className={styles.actionGroup}>
					{input.kind === "recall" ? (
						<Button
							data-tutor-dont-know=""
							density="compact"
							disabled={!canAnswer || pending}
							hierarchy="tertiary"
							onClick={() => submit(true)}
						>
							{t("dontKnow")}
						</Button>
					) : null}
					<Button
						data-tutor-submit=""
						disabled={!canAnswer || pending}
						hierarchy="primary"
						onClick={() => submit(false)}
						pending={pending}
					>
						{input.kind === "mc" ? t("submitAnswer") : t("submitExplanation")}
					</Button>
				</div>
			</div>
		</Stack>
	);
}

/** Whether `element` is a field holding text the person is writing (the composer's included). */
function typingIn(element: Element | null): boolean {
	if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) return element.value !== "";
	return element instanceof HTMLElement && element.isContentEditable && (element.textContent ?? "").trim() !== "";
}
