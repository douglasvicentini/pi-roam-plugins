// Unit tests for Mermaid dependency-DAG parsing, validation, status derivation, and deterministic option shuffling.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { derivePlanView, parseMermaidPlan } from "../src/plan-dag.ts";
import { displayIndexOf, originalIndexOf, shuffleOptions } from "../src/shuffle.ts";

describe("parseMermaidPlan", () => {
	it("parses chains, branching DAGs, quoted labels, comments, and fenced blocks", () => {
		const input = [
			"```mermaid",
			"graph TD",
			"  %% foundations",
			'  local-slope["Sensitivity (local slope)"] --> chain[Chaining sensitivities]',
			"  matrix_shapes[Matrix shapes] --> chain",
			"  chain -->|multiplies| gating[Local gradients & gating] --> goal[Backprop weight updates]",
			"```",
		].join("\n");

		const parsed = parseMermaidPlan(input);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;

		assert.deepEqual(
			parsed.plan.nodes.map((n) => n.id),
			["local-slope", "chain", "matrix_shapes", "gating", "goal"],
		);
		assert.equal(parsed.plan.nodes[0]?.label, "Sensitivity (local slope)");
		assert.deepEqual(parsed.plan.edges, [
			{ from: "local-slope", to: "chain" },
			{ from: "matrix_shapes", to: "chain" },
			{ from: "chain", to: "gating" },
			{ from: "gating", to: "goal" },
		]);
	});

	it("rejects missing header, uppercase slugs, self-loops, conflicting labels, and directives", () => {
		const bad = ["BadSlug[Upper] --> BadSlug", "a[One] --> b[Two]", "a[Different] --> c[Three]", "subgraph sub"].join(
			"\n",
		);

		const parsed = parseMermaidPlan(bad);
		assert.equal(parsed.ok, false);
		if (parsed.ok) return;

		assert.ok(parsed.problems.some((p) => p.includes("header")));
		assert.ok(parsed.problems.some((p) => p.includes('Invalid node slug "BadSlug"')));
		assert.ok(parsed.problems.some((p) => p.includes('Conflicting labels for node "a"')));
		assert.ok(parsed.problems.some((p) => p.includes("Unsupported Mermaid directive")));
	});

	it("rejects dependency cycles and self-loops", () => {
		const cycle = parseMermaidPlan("graph TD\n  a[A] --> b[B] --> c[C] --> a");
		assert.equal(cycle.ok, false);
		if (!cycle.ok) {
			assert.ok(cycle.problems.some((p) => p.includes("Dependency cycle detected")));
		}

		const selfLoop = parseMermaidPlan("graph TD\n  a[A] --> a");
		assert.equal(selfLoop.ok, false);
		if (!selfLoop.ok) {
			assert.ok(selfLoop.problems.some((p) => p.includes('Self-loop on node "a"')));
		}
	});
});

describe("derivePlanView", () => {
	it("derives topological order, roots, goals, and visited/current/upcoming statuses from tagged checks", () => {
		const parsed = parseMermaidPlan(
			"graph TD\n  goal[Goal] \n  f1[Foundation 1] --> mid[Middle] --> goal\n  f2[Foundation 2] --> mid",
		);
		assert.equal(parsed.ok, true);
		if (!parsed.ok) return;

		// Before any visits: all upcoming, roots before middle before goal.
		const initial = derivePlanView(parsed.plan, []);
		assert.deepEqual(
			initial.map((n) => n.id),
			["f1", "f2", "mid", "goal"],
		);
		assert.equal(
			initial.every((n) => n.status === "upcoming"),
			true,
		);
		assert.equal(initial.find((n) => n.id === "f1")?.isRoot, true);
		assert.equal(initial.find((n) => n.id === "goal")?.isGoal, true);

		// After visits on f1 and mid: f1 is visited, mid is current, f2 and goal upcoming.
		const midLesson = derivePlanView(parsed.plan, [
			{ nodeId: "f1", checkId: "c1", role: "check" },
			{ nodeId: "mid", checkId: "c2", role: "predict" },
			{ nodeId: "mid", checkId: "c3", role: "check" },
		]);
		assert.equal(midLesson.find((n) => n.id === "f1")?.status, "visited");
		assert.equal(midLesson.find((n) => n.id === "mid")?.status, "current");
		assert.equal(midLesson.find((n) => n.id === "mid")?.checkCount, 2);
		assert.equal(midLesson.find((n) => n.id === "goal")?.status, "upcoming");

		// Open check on goal promotes goal to current and marks mid visited.
		const withOpen = derivePlanView(
			parsed.plan,
			[
				{ nodeId: "f1", checkId: "c1", role: "check" },
				{ nodeId: "mid", checkId: "c2", role: "check" },
			],
			"goal",
		);
		assert.equal(withOpen.find((n) => n.id === "goal")?.status, "current");
		assert.equal(withOpen.find((n) => n.id === "goal")?.hasOpenCheck, true);
		assert.equal(withOpen.find((n) => n.id === "mid")?.status, "visited");
	});
});

describe("derivePlanView with known marks", () => {
	const parsed = parseMermaidPlan(
		[
			"graph TD",
			"  signals[Signals] --> routing[Routing]",
			"  queues[Task queues] --> routing",
			"  signals --> xdc[XDC workflows]",
			"  queues --> xdc",
			"  routing --> cmk[CMK execution] --> trace[End-to-end trace]",
			"  xdc --> trace",
		].join("\n"),
	);
	assert.equal(parsed.ok, true);
	const plan = parsed.ok ? parsed.plan : { mermaid: "", nodes: [], edges: [] };
	const statusOf = (view: ReturnType<typeof derivePlanView>) => Object.fromEntries(view.map((n) => [n.id, n.status]));

	it("drops a prerequisite only the known node needs, keeping those another path still needs", () => {
		assert.deepEqual(statusOf(derivePlanView(plan, [], undefined, ["cmk"])), {
			signals: "upcoming",
			queues: "upcoming",
			routing: "not_needed",
			xdc: "upcoming",
			cmk: "known",
			trace: "upcoming",
		});
	});

	it("lets the node being taught and visited nodes win over known and not needed", () => {
		const view = derivePlanView(plan, [{ nodeId: "routing", checkId: "c1", role: "check" }], "cmk", ["cmk"]);
		assert.equal(statusOf(view).cmk, "current");
		assert.equal(statusOf(view).routing, "visited");
	});
});

describe("shuffleOptions", () => {
	it("is deterministic per checkId and preserves bijective index mapping", () => {
		const options = ["Alpha", "Beta", "Gamma", "Delta"];
		const first = shuffleOptions(options, "chk_abc123");
		const second = shuffleOptions(options, "chk_abc123");
		assert.deepEqual(first, second);
		assert.equal(first.shuffled.length, options.length);
		assert.deepEqual([...first.shuffled].sort(), [...options].sort());

		for (let orig = 0; orig < options.length; orig += 1) {
			const disp = displayIndexOf(first.order, orig);
			assert.equal(originalIndexOf(first.order, disp), orig);
			assert.equal(first.shuffled[disp], options[orig]);
		}
	});
});
