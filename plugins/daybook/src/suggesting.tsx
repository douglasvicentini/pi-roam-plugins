// "Looks done": follows where today's open goals came from and marks a goal suggested once its source reached its end
// (a pull request merged, closed or reviewed by the person, an Inbox request answered, a Desk todo finished). It never
// marks one done: the person does, with one press. Held on every page, so it follows while Today is closed.
import { BACKGROUND_CONTEXT, type FacetSelf } from "@earendil-works/pi-roam/v1";
import { pageHold, useHeld, useHost } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { type Goal, type PullEnd, Pulls } from "../contract.ts";
import { Desk, type Kept } from "./adhd/contract.ts";
import { useToday } from "./day-here.ts";
import { useInboxGathered } from "./follow-ups.ts";

/** How often pull requests linked to open goals are asked how they ended. */
const PULLS_EVERY_MS = 5 * 60_000;
const KEPT = ["kept"] as const;
const NOTHING = [] as const;

export function suggestOnEveryPage(self: FacetSelf): void {
	pageHold(self, Suggesting);
}

function Suggesting(): null {
	const today = useToday();
	const host = useHost();
	const desk = useHeld(Desk, {}, KEPT);
	const inbox = useInboxGathered();
	const pulls = useHeld(Pulls, {}, NOTHING);
	const told = useRef(new Set<string>());
	const send = today.kind === "ready" ? today.held.plain : undefined;
	const open = today.kind === "ready" ? today.held.data.day.goals.filter(({ state }) => state.kind === "open") : [];
	const openRequests =
		inbox.read.kind === "ready"
			? new Set(inbox.items.flatMap(({ source }) => (source.kind === "request" ? [source.request] : [])))
			: undefined;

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

	for (const goal of open) {
		const because = endOf(goal, desk.kind === "ready" ? desk.held.data.kept : undefined, openRequests);

		if (because !== undefined) {
			suggest(goal, because);
		}
	}

	const urls = open.flatMap(({ source }) => (source?.kind === "pr" ? [source.url] : [])).slice(0, 20);
	const asked = urls.join("\n");
	const ends = pulls.kind === "ready" ? pulls.held.plain.ends : undefined;
	const canAsk = ends !== undefined;
	// The effect asks on its own clock: it reads what is newest when it does.
	const latest = useRef({ open, suggest, ends });
	latest.current = { open, suggest, ends };

	useEffect(() => {
		if (asked === "" || !canAsk) {
			return;
		}

		const ask = () =>
			void host
				.root(async (ctx) => latest.current.ends?.({ urls: asked.split("\n") }, ctx) ?? [], BACKGROUND_CONTEXT)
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
	}, [asked, canAsk, host]);

	return null;
}

/** Why `goal` looks done from what the page holds; `undefined` while it doesn't. */
function endOf(
	goal: Goal,
	kept: readonly Kept[] | undefined,
	openRequests: ReadonlySet<string> | undefined,
): string | undefined {
	const { source } = goal;

	if (source?.kind === "desk") {
		return kept?.some(({ id, doneAt }) => id === source.id && doneAt !== null) ? "Done on your Desk." : undefined;
	}

	if (source?.kind === "request") {
		return openRequests !== undefined && !openRequests.has(source.request)
			? "No longer waits for your answer."
			: undefined;
	}

	return undefined;
}

function pullEnded(goal: Goal, ends: readonly PullEnd[]): string | undefined {
	const { source } = goal;
	const end = source?.kind === "pr" ? ends.find(({ url }) => url === source.url)?.end : undefined;

	if (end === undefined || end === null) {
		return undefined;
	}

	const at = new Date(end.at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

	return { merged: `Merged ${at}.`, closed: `Closed ${at}.`, reviewed: `You reviewed it ${at}.` }[end.kind];
}
