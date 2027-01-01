// Mermaid dependency-DAG parser, validator, and status derivation for Tutor lesson plans.

export interface PlanNode {
	readonly id: string;
	readonly label: string;
}

export interface PlanEdge {
	readonly from: string;
	readonly to: string;
}

export interface PlanDag {
	readonly mermaid: string;
	readonly nodes: readonly PlanNode[];
	readonly edges: readonly PlanEdge[];
	readonly rationale?: string;
}

export interface PlanVisit {
	readonly nodeId: string;
	readonly checkId: string;
	readonly role: "predict" | "check";
}

export type PlanNodeStatus = "visited" | "current" | "known" | "not_needed" | "upcoming";

export interface DerivedPlanNode extends PlanNode {
	readonly status: PlanNodeStatus;
	readonly depth: number;
	readonly parents: readonly string[];
	readonly children: readonly string[];
	readonly isRoot: boolean;
	readonly isGoal: boolean;
	readonly checkCount: number;
	readonly hasOpenCheck: boolean;
}

export type ParsePlanResult =
	| { readonly ok: true; readonly plan: PlanDag }
	| { readonly ok: false; readonly problems: readonly string[] };

export const SLUG_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const MAX_SLUG_LEN = 64;
const MAX_NODES = 50;

const HEADER_RE = /^(?:graph|flowchart)\s+(?:TD|TB|BT|LR|RL)\s*;?$/i;
const FORBIDDEN_RE = /^(?:subgraph|end|style|classDef|class|click|linkStyle)\b/i;

/** Strips optional ```mermaid ... ``` fences and normalizes line endings. */
function unwrapMermaid(raw: string): string {
	const trimmed = raw.trim().replace(/\r\n?/g, "\n");
	const fence = trimmed.match(/^```(?:mermaid)?\s*\n([\s\S]*?)\n```\s*$/i);
	return (fence?.[1] ?? trimmed).trim();
}

/**
 * Parses one node token such as:
 *   `slug[Title text]`
 *   `slug["Title with (parens)"]`
 *   `slug(Title)` / `slug([Title])` / `slug{Title}`
 *   `slug` (bare reference)
 */
function parseNodeToken(token: string): { id: string; label?: string } | { error: string } {
	const s = token.trim().replace(/;$/, "").trim();
	if (s.length === 0) return { error: "Empty node token." };

	const match = s.match(/^([^\s[\](){}|]+)\s*(?:\(\[([\s\S]*?)\]\)|\[([\s\S]*?)\]|\(([\s\S]*?)\)|\{([\s\S]*?)\})?$/);
	if (!match) {
		return { error: `Could not parse node syntax: ${s}` };
	}

	const id = match[1] ?? "";
	const rawLabel = match[2] ?? match[3] ?? match[4] ?? match[5];

	if (!SLUG_RE.test(id) || id.length > MAX_SLUG_LEN) {
		return {
			error: `Invalid node slug "${id}": use lowercase a-z, 0-9, hyphens, or underscores (max ${MAX_SLUG_LEN} chars).`,
		};
	}

	if (rawLabel === undefined) {
		return { id };
	}

	let label = rawLabel.trim();
	if (
		(label.startsWith('"') && label.endsWith('"') && label.length >= 2) ||
		(label.startsWith("'") && label.endsWith("'") && label.length >= 2)
	) {
		label = label.slice(1, -1).trim();
	}
	if (label.length === 0) {
		return { error: `Node "${id}" has an empty label.` };
	}
	if (label.includes("\n")) {
		return { error: `Node "${id}" label must be a single line.` };
	}
	return { id, label };
}

/**
 * Splits a Mermaid edge chain line into node tokens, handling `-->`, `-->|label|`, and `-- label -->`.
 * Does not split inside brackets or quotes.
 */
function splitEdgeChain(line: string): { tokens: string[] } | { error: string } {
	const tokens: string[] = [];
	let current = "";
	let bracketDepth = 0;
	let parenDepth = 0;
	let braceDepth = 0;
	let quote: '"' | "'" | null = null;

	const pushCurrent = () => {
		const t = current.trim();
		if (t.length > 0) tokens.push(t);
		current = "";
	};

	let i = 0;
	while (i < line.length) {
		const ch = line[i] ?? "";

		if (quote !== null) {
			current += ch;
			if (ch === quote && line[i - 1] !== "\\") quote = null;
			i += 1;
			continue;
		}

		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			i += 1;
			continue;
		}

		if (ch === "[") bracketDepth += 1;
		else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
		else if (ch === "(") parenDepth += 1;
		else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
		else if (ch === "{") braceDepth += 1;
		else if (ch === "}" && braceDepth > 0) braceDepth -= 1;

		const atTop = bracketDepth === 0 && parenDepth === 0 && braceDepth === 0;

		if (atTop) {
			// Match `-->|optional label|` or `-->`
			if (line.startsWith("-->", i)) {
				pushCurrent();
				i += 3;
				while (i < line.length && line[i] === " ") i += 1;
				if (line[i] === "|") {
					const endPipe = line.indexOf("|", i + 1);
					if (endPipe === -1) return { error: `Unterminated edge label in: ${line}` };
					i = endPipe + 1;
				}
				continue;
			}
			// Match `-- label -->`
			if (line.startsWith("-- ", i)) {
				const arrowIdx = line.indexOf("-->", i + 3);
				if (arrowIdx !== -1) {
					pushCurrent();
					i = arrowIdx + 3;
					continue;
				}
			}
		}

		current += ch;
		i += 1;
	}

	if (quote !== null || bracketDepth !== 0 || parenDepth !== 0 || braceDepth !== 0) {
		return { error: `Unbalanced brackets or quotes in: ${line}` };
	}

	pushCurrent();
	return { tokens };
}

/**
 * Parses and validates a Mermaid dependency DAG.
 * Collects all structural problems so an agent can fix every issue in one retry.
 */
export function parseMermaidPlan(raw: string): ParsePlanResult {
	const mermaid = unwrapMermaid(raw);
	const problems: string[] = [];

	if (mermaid.length === 0) {
		return { ok: false, problems: ["Mermaid plan block is empty."] };
	}

	const rawLines = mermaid
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l.length > 0 && !l.startsWith("%%"));

	if (rawLines.length === 0) {
		return { ok: false, problems: ["Mermaid plan block has no graph statements."] };
	}

	let startIdx = 0;
	if (HEADER_RE.test(rawLines[0] ?? "")) {
		startIdx = 1;
	} else {
		problems.push('First line must be a Mermaid graph header such as "graph TD" or "flowchart TD".');
	}

	const labels = new Map<string, string>();
	const order: string[] = [];
	const edgeKeys = new Set<string>();
	const edges: PlanEdge[] = [];

	const registerNode = (id: string, label: string | undefined) => {
		if (!labels.has(id)) {
			order.push(id);
			labels.set(id, label ?? "");
			return;
		}
		if (label !== undefined) {
			const existing = labels.get(id);
			if (existing === "") {
				labels.set(id, label);
			} else if (existing !== label) {
				problems.push(`Conflicting labels for node "${id}": "${existing}" vs "${label}".`);
			}
		}
	};

	for (let idx = startIdx; idx < rawLines.length; idx += 1) {
		const line = rawLines[idx] ?? "";
		if (FORBIDDEN_RE.test(line)) {
			problems.push(`Unsupported Mermaid directive (keep the plan to nodes and --> edges): "${line}".`);
			continue;
		}

		const split = splitEdgeChain(line);
		if ("error" in split) {
			problems.push(split.error);
			continue;
		}

		if (split.tokens.length === 0) continue;

		const parsedIds: string[] = [];
		let lineOk = true;
		for (const token of split.tokens) {
			const parsed = parseNodeToken(token);
			if ("error" in parsed) {
				problems.push(parsed.error);
				lineOk = false;
				continue;
			}
			registerNode(parsed.id, parsed.label);
			parsedIds.push(parsed.id);
		}

		if (!lineOk) continue;

		for (let e = 0; e < parsedIds.length - 1; e += 1) {
			const from = parsedIds[e];
			const to = parsedIds[e + 1];
			if (from === undefined || to === undefined) continue;
			if (from === to) {
				problems.push(`Self-loop on node "${from}" is not allowed.`);
				continue;
			}
			const key = `${from}->${to}`;
			if (!edgeKeys.has(key)) {
				edgeKeys.add(key);
				edges.push({ from, to });
			}
		}
	}

	if (order.length === 0) {
		problems.push("Plan must contain at least one node.");
	}
	if (order.length > MAX_NODES) {
		problems.push(`Plan has ${order.length} nodes (maximum ${MAX_NODES}).`);
	}

	const nodes: PlanNode[] = order.map((id) => {
		const label = labels.get(id);
		return { id, label: label && label.length > 0 ? label : id };
	});

	// Cycle detection via Kahn's algorithm.
	if (nodes.length > 0) {
		const indegree = new Map<string, number>();
		const adj = new Map<string, string[]>();
		for (const n of nodes) {
			indegree.set(n.id, 0);
			adj.set(n.id, []);
		}
		for (const edge of edges) {
			adj.get(edge.from)?.push(edge.to);
			indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
		}
		const queue: string[] = [];
		for (const n of nodes) {
			if ((indegree.get(n.id) ?? 0) === 0) queue.push(n.id);
		}
		let visited = 0;
		while (queue.length > 0) {
			const id = queue.shift();
			if (id === undefined) break;
			visited += 1;
			for (const next of adj.get(id) ?? []) {
				const deg = (indegree.get(next) ?? 1) - 1;
				indegree.set(next, deg);
				if (deg === 0) queue.push(next);
			}
		}
		if (visited !== nodes.length) {
			const cyclic = nodes.filter((n) => (indegree.get(n.id) ?? 0) > 0).map((n) => n.id);
			problems.push(`Dependency cycle detected involving: ${cyclic.join(", ")}.`);
		}
	}

	if (problems.length > 0) {
		return { ok: false, problems };
	}

	return { ok: true, plan: { mermaid, nodes, edges } };
}

/**
 * Derives the teaching (topological) order and live statuses purely from the plan structure, tagged check visits and
 * the learner's known marks. Precedence: current, visited, known, not needed, upcoming. A node is not needed when every
 * path from it to a goal passes a known node.
 */
export function derivePlanView(
	plan: PlanDag,
	visits: readonly PlanVisit[],
	activeCheckNodeId?: string,
	known: readonly string[] = [],
): readonly DerivedPlanNode[] {
	const parents = new Map<string, string[]>();
	const children = new Map<string, string[]>();
	const indegree = new Map<string, number>();

	for (const node of plan.nodes) {
		parents.set(node.id, []);
		children.set(node.id, []);
		indegree.set(node.id, 0);
	}
	for (const edge of plan.edges) {
		if (!parents.has(edge.to) || !children.has(edge.from)) continue;
		parents.get(edge.to)?.push(edge.from);
		children.get(edge.from)?.push(edge.to);
		indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
	}

	// Longest-path depth from roots + stable topological order.
	const depth = new Map<string, number>();
	const topo: PlanNode[] = [];
	const nodeById = new Map(plan.nodes.map((n) => [n.id, n]));
	const queue: string[] = [];

	for (const node of plan.nodes) {
		depth.set(node.id, 0);
		if ((indegree.get(node.id) ?? 0) === 0) queue.push(node.id);
	}

	while (queue.length > 0) {
		const id = queue.shift();
		if (id === undefined) break;
		const node = nodeById.get(id);
		if (node) topo.push(node);
		const d = depth.get(id) ?? 0;
		for (const next of children.get(id) ?? []) {
			depth.set(next, Math.max(depth.get(next) ?? 0, d + 1));
			const deg = (indegree.get(next) ?? 1) - 1;
			indegree.set(next, deg);
			if (deg === 0) queue.push(next);
		}
	}

	// Fallback if an unvalidated graph ever reached derivePlanView.
	const ordered = topo.length === plan.nodes.length ? topo : [...plan.nodes];

	const checkCount = new Map<string, number>();
	const visitedSet = new Set<string>();
	let lastVisitedId: string | undefined;

	for (const visit of visits) {
		if (!nodeById.has(visit.nodeId)) continue;
		visitedSet.add(visit.nodeId);
		checkCount.set(visit.nodeId, (checkCount.get(visit.nodeId) ?? 0) + 1);
		lastVisitedId = visit.nodeId;
	}

	const currentId =
		activeCheckNodeId !== undefined && nodeById.has(activeCheckNodeId) ? activeCheckNodeId : lastVisitedId;

	// Walk back from the goals, stopping at known nodes: whatever the walk never reaches only feeds what is held.
	const knownSet = new Set(known);
	const needed = new Set<string>();
	const walk = plan.nodes.filter((n) => (children.get(n.id) ?? []).length === 0).map((n) => n.id);
	for (const id of walk) needed.add(id);
	while (walk.length > 0) {
		const id = walk.pop();
		if (id === undefined || knownSet.has(id)) continue;
		for (const parent of parents.get(id) ?? []) {
			if (needed.has(parent)) continue;
			needed.add(parent);
			walk.push(parent);
		}
	}

	return ordered.map((node) => {
		const p = parents.get(node.id) ?? [];
		const c = children.get(node.id) ?? [];
		let status: PlanNodeStatus = "upcoming";
		if (node.id === currentId) status = "current";
		else if (visitedSet.has(node.id)) status = "visited";
		else if (knownSet.has(node.id)) status = "known";
		else if (!needed.has(node.id)) status = "not_needed";

		return {
			id: node.id,
			label: node.label,
			status,
			depth: depth.get(node.id) ?? 0,
			parents: p,
			children: c,
			isRoot: p.length === 0,
			isGoal: c.length === 0,
			checkCount: checkCount.get(node.id) ?? 0,
			hasOpenCheck: activeCheckNodeId === node.id,
		};
	});
}
