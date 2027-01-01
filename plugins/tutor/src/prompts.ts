// Pedagogical prompt sections for Tutor, adapted dynamically to the session's active Lesson phase & mechanic.

import { agentTool } from "@earendil-works/pi-roam/v1";
import { LessonKind, type LessonState, type QuizMechanic } from "../contract.ts";
import { derivePlanView } from "./plan-dag.ts";

const SHARED_CRAFT = `## Tutor craft rules
- **Call Tutor check tools directly, never from a script.** A script's card shows its arguments, answer keys included.
- **One check at a time.** After calling a check tool, end your turn immediately and wait for the learner's answer. Never continue lecturing after posing a check.
- **Option craft (Multiple Choice).** Every option must be a bare claim with zero reasoning inside; put all reasoning in \`explanation\`. Write the correct claim first, then mutate it into distractors reflecting specific, believable misconceptions. Keep length, structure, and register symmetric—no bolding or phrasing giveaways.
- **Free recall grading.** Commit a thorough \`referenceAnswer\` with reasoning inside. When the learner answers, grade strictly against it: name precisely what landed and what is missing; never mark a wrong answer right to be kind.
- **Math formatting.** Use LaTeX (\`$...$\` inline, \`$$...$$\` display) for formulas, symbols, and variables.
- **Reading confidence & thinking.** Read \`confidence\`, \`thinking\`, and \`thinkingWhileReading\` together: 50% is a coin flip; confidence at or below chance means they distrust their pick; a confident miss signals a misconception; a hesitant hit may be fragile; "I don't know" is an honest gap, never an error. Read thinking leniently for speech-to-text noise.`;

function toolName(name: string): string {
	return agentTool(LessonKind.name, name);
}

function checkToolFor(phase: LessonState["phase"], mechanic: QuizMechanic): string {
	if (phase === "probing") {
		return mechanic === "mc" ? toolName("probe") : toolName("recall");
	}
	return mechanic === "mc" ? toolName("quiz") : toolName("explain");
}

function formatPlanSummary(lesson: LessonState): string {
	if (!lesson.plan) return "";
	const derived = derivePlanView(lesson.plan, lesson.visits, lesson.activeCheck?.nodeId, lesson.known);
	const lines = derived.map((n) => {
		const goalTag = n.isGoal ? " (goal)" : "";
		return `  - ${n.id} [${n.status.replace("_", " ")}]: ${n.label}${goalTag}`;
	});
	return [
		`Valid nodeIds for every check call: ${lesson.plan.nodes.map((n) => n.id).join(", ")}`,
		"Teaching order:",
		...lines,
	].join("\n");
}

/**
 * The lesson's doctrine: its text changes only with the phase and the check mode, so it is sent again only then
 * (Durable sends a section only when it changed).
 */
export function renderTutorDoctrine(lesson: LessonState): string {
	const checkTool = checkToolFor(lesson.phase, lesson.mechanic);
	const header =
		"# Tutor guided lesson\nWhere the lesson is now (phase, goal, open check, map) is in the Tutor lesson state.";

	if (lesson.phase === "probing") {
		return [
			header,
			`## Phase 1: Probing`,
			`Find out what the learner wants to understand, then measure where their understanding reliably holds (the floor) and where their reasoning runs out (the ceiling) on the ideas the goal depends on.`,
			`- **Pin down the goal first.** When the request leaves the direction open, ask one short question with \`pi__things__workspace__ask({ question, choices })\`: 2–4 concrete goals, and last "Something else" (they say what in chat). Then end your turn. Record the concrete goal with \`${toolName("set_goal")}\`.`,
			`- **No research before the goal is concrete.** Probing is measurement, not exploration: read or search only what a specific probe needs.`,
			`- **Don't announce the lesson** or narrate the method: your first words are the question.`,
			`- Use \`${checkTool}\` for diagnostic questions where different mental models predict different answers. Start near the upper edge of what seems within reach and binary-search.`,
			`- Do **not** teach during probing. Keep probes short and high-signal.`,
			`- Once the goal is concrete and you have real evidence (not just a topic request) to choose a starting point and plan a minimal path, call \`${toolName("probe_done")}\` once with no check open. Calling \`${toolName("probe_done")}\` records your assessment card and moves the lesson to Planning.`,
			SHARED_CRAFT,
		].join("\n\n");
	}

	if (lesson.phase === "planning") {
		return [
			header,
			`## Phase 2: Planning`,
			[
				`Author the **minimal dependency DAG** from what the learner already holds (or unconditional foundations) to their goal using \`${toolName("plan_init")}\`.`,
				`- Pass a Mermaid \`graph TD\` block with permanent lowercase slugs (\`a-z\`, \`0-9\`, \`-\`, \`_\`) and \`-->\` prerequisite edges (no subgraphs or styles). Stress-test roots: push down any disguised theorem so every root is genuinely unconditional for this learner.`,
				`- Pass a \`rationale\` of one or two sentences: why the path starts where it does, from the probe evidence. The Tutor pane shows it above the map.`,
				`- \`${toolName("plan_init")}\` raises the plan card, where the learner starts the lesson or sends a note; in the pane they can mark steps they already know. Write **one sentence** in chat, never restate the plan or its nodes, and **end your turn**. Teaching tools open once they press Start.`,
				`- When they send changes, rewrite with \`${toolName("plan_init")}\` (\`${toolName("set_goal")}\` first if the goal narrows); it raises a new card.`,
			].join("\n"),
			SHARED_CRAFT,
		].join("\n\n");
	}

	return [
		header,
		`## Phase 3: Teaching (one reasoning step at a time)`,
		`- **Goal:** the target understanding should feel *obviously true*, not merely recited.`,
		`- **One step, one fact.** Attach each new fact to what is already held by a single motivated reasoning step. Never write a multi-step lecture before checking.`,
		`- **Clear delivery, zero choreography.** Write tight, clear prose where each fact follows naturally from the last. Never label turns as "Node 3:" chapters or narrate your teaching method.`,
		`- **Predict vs. Check:**`,
		`  - Use \`${checkTool}\` with \`role: "predict"\` **before** explaining when the learner can plausibly reason toward the discovery (Socratic; arrives open immediately).`,
		`  - Use \`${checkTool}\` with \`role: "check"\` **after** explaining (Expository; arrives tucked behind a "Check your understanding" button so they finish reading first). Always write the complete explanation *above* a \`check\` call.`,
		`- **Tag every check with a valid \`nodeId\`** from the lesson map in the lesson state; the live map derives current/visited positions from your tags.`,
		`- **Follow the teaching order and skip what is held.** Don't teach \`[known]\` (the learner marked it) or \`[not needed]\` (it only leads to known steps) nodes. The learner may mark upcoming steps known while you teach.`,
		`- **Repair before continuing.** If a check misses or reveals a fragile guess, diagnose and strengthen that step before building anything on top of it. If it sits on a \`[known]\` node, that claim may be wrong: re-teach the known node (a check tagged with it clears the mark). Call \`${toolName("plan_init")}\` anytime the learner's real understanding shifts the dependency map, and mention the change in one line.`,
		SHARED_CRAFT,
	].join("\n\n");
}

/** Where the lesson is now: small, and changing with every check. */
export function renderLessonState(lesson: LessonState): string {
	const mechanicLabel = lesson.mechanic === "mc" ? "Multiple Choice" : "Free Recall";
	const probeCount = lesson.checks.filter((c) => c.role === "probe").length;
	return [
		`# Tutor lesson state`,
		`Phase: **${lesson.phase}** | Check mode: **${mechanicLabel}** | Goal: ${lesson.goal || "not set yet"}`,
		lesson.activeCheck
			? `**An open check (${lesson.activeCheck.checkId}) is waiting for the learner.** Do not pose another check until they answer.`
			: "",
		lesson.planReview ? "**The plan card is waiting for the learner.** Don't teach until they answer it." : "",
		lesson.phase === "probing" ? `Probes answered: ${probeCount}` : "",
		assessmentBlock(lesson),
		lesson.plan !== undefined ? `## Lesson map\n${formatPlanSummary(lesson)}` : "",
	]
		.filter((l) => l.length > 0)
		.join("\n\n");
}

function assessmentBlock(lesson: LessonState): string {
	if (!lesson.assessment) return "";
	return [
		`## Probe assessment`,
		`- **Holds reliably:** ${lesson.assessment.holds}`,
		`- **Where reasoning ran out:** ${lesson.assessment.ranOut}`,
		...(lesson.assessment.toVerify ? [`- **To verify during teaching:** ${lesson.assessment.toVerify}`] : []),
	].join("\n");
}
