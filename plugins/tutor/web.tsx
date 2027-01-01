// Tutor web facet: inline CheckCard and PlanReviewCard request forms, their transcript entries,
// Tutor Plan side pane + Lesson Thing view, clean tool cards (never leaking hidden answer keys),
// command palette shortcut, and Workstream tool switches.

import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, command, MenuBookIcon, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	composerPart,
	entryRenderer,
	SessionParts,
	sidePart,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	CheckRequest,
	CheckResultEntry,
	LessonKind,
	LessonView,
	PlanReviewEntry,
	PlanReviewRequest,
	TOOL_SWITCHES,
	TutorToolsKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { tutorPlugin } from "./plugin.ts";
import { CheckCard } from "./src/ui/check-card.tsx";
import { TutorLessonLine, TutorSlashSource } from "./src/ui/composer-parts.tsx";
import { GradedCheckCard } from "./src/ui/graded-card.tsx";
import {
	LESSON_READ,
	LessonThingView,
	OpenTutorCommand,
	TutorCommands,
	TutorPane,
	TutorSidePane,
} from "./src/ui/plan-pane.tsx";
import { PlanReviewCard, PlanReviewResult } from "./src/ui/plan-review-card.tsx";

export default defineFacet((_host, self) => {
	command(self, OpenTutorCommand);
	requestForm(self, CheckRequest, CheckCard, { icon: MenuBookIcon, keepDraft: true });
	entryRenderer(self, CheckResultEntry, GradedCheckCard);
	requestForm(self, PlanReviewRequest, PlanReviewCard, { icon: MenuBookIcon, keepDraft: true });
	entryRenderer(self, PlanReviewEntry, PlanReviewResult);

	thingPage(self, LessonKind, {
		title: messages.message("kindTitle"),
		icon: MenuBookIcon,
		views: [
			{
				id: LessonView,
				title: messages.message("paneTitle"),
				area: "main",
				component: LessonThingView,
				read: LESSON_READ,
			},
		],
	});

	self.contribute(SessionParts, [
		sidePart({
			token: TutorPane,
			title: messages.message("paneTitle"),
			icon: MenuBookIcon,
			component: TutorSidePane,
			commands: TutorCommands,
		}),
	]);

	composerPart(self, {
		slot: "suggestions",
		part: tutorPlugin.id("slash"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("slashTitle"), source: TutorSlashSource },
	});

	composerPart(self, {
		slot: "below",
		part: tutorPlugin.id("lesson-line"),
		component: TutorLessonLine,
	});

	// Clean tool cards: suppress raw arguments/details on check poses so answer keys never leak in tool cards.
	toolCard(self, agentTool(TutorToolsKind.name, "lesson_start"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolStarted") }),
		running: () => ({ kind: "tool", verb: messages.message("toolStarting") }),
	});
	toolCard(self, agentTool(LessonKind.name, "probe"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolProbed") }),
		running: () => ({ kind: "tool", verb: messages.message("toolProbing") }),
		input: () => null,
		detail: () => null,
		callDetail: () => null,
	});
	toolCard(self, agentTool(LessonKind.name, "recall"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolProbed") }),
		running: () => ({ kind: "tool", verb: messages.message("toolProbing") }),
		input: () => null,
		detail: () => null,
		callDetail: () => null,
	});
	toolCard(self, agentTool(LessonKind.name, "probe_done"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolProbeDone") }),
		running: () => ({ kind: "tool", verb: messages.message("toolProbeFinishing") }),
	});
	toolCard(self, agentTool(LessonKind.name, "plan_init"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolPlanned") }),
		running: () => ({ kind: "tool", verb: messages.message("toolPlanning") }),
		input: () => null,
		detail: () => null,
		callDetail: () => null,
	});
	toolCard(self, agentTool(LessonKind.name, "quiz"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolQuizzed") }),
		running: () => ({ kind: "tool", verb: messages.message("toolQuizzing") }),
		input: () => null,
		detail: () => null,
		callDetail: () => null,
	});
	toolCard(self, agentTool(LessonKind.name, "explain"), {
		describe: () => ({ kind: "tool", verb: messages.message("toolExplained") }),
		running: () => ({ kind: "tool", verb: messages.message("toolExplaining") }),
		input: () => null,
		detail: () => null,
		callDetail: () => null,
	});

	switchesPage(self, TutorToolsKind, {
		makeRow: CheckRow,
		title: messages.message("tools"),
		icon: MenuBookIcon,
		switches: TOOL_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { lesson_start: { label: messages.message("toolLesson") } },
	});

	self.contribute(Translations, messages.translations);
});
