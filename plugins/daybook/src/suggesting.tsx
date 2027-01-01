// "Looks done": follows where today's open goals came from and marks a goal suggested once its source reached its end
// (a pull request merged, closed or reviewed by the person, an Inbox request answered, a Desk todo finished). It never
// marks one done: the person does, with one press. Held on every page, so it follows while Today is closed.
import { BACKGROUND_CONTEXT, type FacetSelf } from "@earendil-works/pi-roam/v1";
import { pageHold, useHeld, useHost } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef } from "react";
import { type Goal, type PullEnd, PullEnds, type Source } from "../contract.ts";
import { Desk } from "./adhd/contract.ts";
import { useToday } from "./day-here.ts";
import { useInboxGathered } from "./follow-ups.ts";

/** How often pull requests linked to open goals are asked how they ended. */
const PULLS_EVERY_MS = 5 * 60_000;
const KEPT = ["kept"] as const;

export function suggestOnEveryPage(self: FacetSelf): void {
	pageHold(self, Suggesting);
}

interface Following {
	/** Today's open goals of one kind of source. */
	readonly open: readonly Goal[];
	readonly suggest: (goal: Goal, because: string) => void;
}

/** Follows each kind of source only while an open goal came from one. */
function Suggesting(): ReactNode {
	const today = useToday();
	const host = useHost();
	const told = useRef(new Set<string>());
	const send = today.kind === "ready" ? today.held.plain : undefined;
	const open = today.kind === "ready" ? today.held.data.day.goals.filter(({ state }) => state.kind === "open") : [];
	const of = (kind: Source["kind"]) => open.filter(({ source }) => source?.kind === kind);

	const suggest = (goal: Goal, because: string) => {
		const key = `${goal.id}:${because}`;

		if (
			send === undefined ||
			told.current.has(key) ||
			(goal.state.kind === "open" && goal.state.dismissed === because)
		) {
			return;
		}

		told.current.add(key);
		void host.root(async (ctx) => send.suggest({ id: goal.id, because }, ctx), BACKGROUND_CONTEXT);
	};

	return (
		<>
			{of("desk").length > 0 ? <DeskEnds open={of("desk")} suggest={suggest} /> : null}
			{of("request").length > 0 ? <InboxEnds open={of("request")} suggest={suggest} /> : null}
			{of("pr").length > 0 ? <PullsEnd open={of("pr")} suggest={suggest} /> : null}
		</>
	);
}

function DeskEnds({ open, suggest }: Following): null {
	const desk = useHeld(Desk, {}, KEPT);
	const kept = desk.kind === "ready" ? desk.held.data.kept : [];

	for (const goal of open) {
		const { source } = goal;

		if (source?.kind === "desk" && kept.some(({ id, doneAt }) => id === source.id && doneAt !== null)) {
			suggest(goal, "Done on your Desk.");
		}
	}

	return null;
}

function InboxEnds({ open, suggest }: Following): null {
	const inbox = useInboxGathered();

	if (inbox.read.kind !== "ready") {
		return null;
	}

	const waiting = new Set(inbox.items.flatMap(({ source }) => (source.kind === "request" ? [source.request] : [])));

	for (const goal of open) {
		const { source } = goal;

		if (source?.kind === "request" && !waiting.has(source.request)) {
			suggest(goal, "No longer waits for your answer.");
		}
	}

	return null;
}

/** Asks how the goals' pull requests ended now and then, without holding what GitHub says waits. */
function PullsEnd({ open, suggest }: Following): null {
	const host = useHost();
	const urls = open.flatMap(({ source }) => (source?.kind === "pr" ? [source.url] : [])).slice(0, 20);
	const asked = urls.join("\n");
	// The effect asks on its own clock: it reads what is newest when it does.
	const latest = useRef({ open, suggest });
	latest.current = { open, suggest };

	useEffect(() => {
		const ask = () =>
			void host
				.root(async (ctx) => (await ctx.get(PullEnds, {})).of({ urls: asked.split("\n") }, ctx), BACKGROUND_CONTEXT)
				.then(
					(ended) => {
						for (const goal of latest.current.open) {
							const because = pullEnded(goal, ended);

							if (because !== undefined) {
								latest.current.suggest(goal, because);
							}
						}
					},
					() => undefined,
				);

		ask();
		const timer = setInterval(ask, PULLS_EVERY_MS);

		return () => {
			clearInterval(timer);
		};
	}, [asked, host]);

	return null;
}

/** Why `goal` looks done from how its pull request ended; `undefined` while it doesn't. */
export function pullEnded(goal: Goal, ends: readonly PullEnd[]): string | undefined {
	const { source } = goal;
	const end = source?.kind === "pr" ? ends.find(({ url }) => url === source.url)?.end : undefined;

	// A review given before the goal was set (asked again since) isn't its end.
	if (end === undefined || end === null || Date.parse(end.at) < (goal.addedAt ?? 0)) {
		return undefined;
	}

	const at = new Date(end.at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

	return { merged: `Merged ${at}.`, closed: `Closed ${at}.`, reviewed: `You reviewed it ${at}.` }[end.kind];
}
