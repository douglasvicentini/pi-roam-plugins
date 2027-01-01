// Tutor worker facet: registers the WaitingCheck and WaitingPlanReview tasks, TutorToolsKind switches, and the
// phase-gated LessonKind harness.

import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { defineExtension, type PromptSection } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	type CodeModeTool,
	HarnessPlugins,
	type HeldThing,
	type SessionObjects,
	switchedTools,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type LessonId, LessonKind, type LessonState, TOOL_SWITCHES, TutorToolsKind } from "./contract.ts";
import { tutorPlugin } from "./plugin.ts";
import {
	isMainConversation,
	phaseToolsFor,
	startLessonTool,
	TUTOR_LESSON_DESCRIPTION,
	TUTOR_TOOLS_DESCRIPTION,
} from "./src/lesson-tools.ts";
import { WaitingPlanReview } from "./src/plan-review.ts";
import { renderLessonState, renderTutorDoctrine } from "./src/prompts.ts";
import { WaitingCheck } from "./src/waiting.ts";

type HeldLesson = HeldThing<typeof LessonKind>;

function sessionLessonOf(lessons: readonly HeldLesson[], objects: SessionObjects): HeldLesson | undefined {
	const session = objects.here.info.value.workspace;
	return lessons.filter((l) => l.workspace === session && l.depth === 0).at(-1);
}

/** The lesson's two prompt sections, in the main conversation only: its doctrine, and where it is now. */
function tutorSections(lesson: HeldLesson, objects: SessionObjects): PromptSection[] {
	const section = (key: string, render: (state: LessonState) => string): PromptSection => ({
		key,
		render: ({ conversationId }) => {
			if (!isMainConversation(objects, conversationId)) return undefined;
			const state = withTicks(lesson.ref, "read")?.lesson.value;
			return state === undefined ? undefined : render(state);
		},
	});
	return [section("doug-tutor", renderTutorDoctrine), section("doug-tutor-state", renderLessonState)];
}

export default defineFacet((host, self) => {
	let currentHere: SessionObjects["here"] | undefined;
	let currentLesson: { readonly id: LessonId; readonly state: LessonState } | undefined;

	contribute(host, tutorPlugin.id("tasks"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({ name: tutorPlugin.id("agent"), tasks: [WaitingCheck, WaitingPlanReview] }),
		]);
	});

	// Session-scoped LessonKind: dynamically gates tools and prompt sections by phase, mechanic, and plan presence.
	thingHarness(self, LessonKind, (lessons, objects) => {
		currentHere = objects.here;
		const own = sessionLessonOf(lessons, objects);
		if (own === undefined) {
			currentLesson = undefined;
			return {};
		}

		const readable = withTicks(own.ref, "read");
		if (readable === undefined) {
			currentLesson = undefined;
			return {};
		}

		const state = readable.lesson.value;
		currentLesson = { id: own.thing, state };

		const canEdit = withTicks(own.ref, "edit") !== undefined;
		const tools = canEdit ? [...phaseToolsFor(own.thing, state)] : [];

		return {
			description: TUTOR_LESSON_DESCRIPTION,
			tools,
			prompt: tutorSections(own, objects),
			again: againWhen(
				[readable.lesson],
				(s) => `${s.phase}:${s.mechanic}:${s.plan !== undefined}:${s.activeCheck?.checkId ?? ""}`,
			),
		};
	});

	// Workstream/Global TutorToolsKind: provides lesson_start when enabled.
	switchedTools(self, TutorToolsKind, [
		// switchedTools is typed for Code Mode tools, but it keeps every field of a tool it gives: `direct` among them.
		startLessonTool(() => ({
			...(currentHere === undefined ? {} : { here: currentHere }),
			...(currentLesson === undefined ? {} : { lesson: currentLesson }),
		})) as unknown as CodeModeTool,
	]);
	switchesTools(self, TutorToolsKind, {
		description: TUTOR_TOOLS_DESCRIPTION,
		names: TOOL_SWITCHES,
		seed: "Tutor",
	});
});
