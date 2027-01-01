// The agents' tools (`doug__daybook__tools__<switch>`), each while its switch is on: read today's goals of this
// machine's owner, and say one looks done, which the owner confirms on Today. Nothing of the Day reaches a prompt.
import { agentTool, arr, bool, described, nul, obj, oneOf, str, union } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { AgentDay, type Day, ToolsKind } from "../contract.ts";

/** The description of the tools' namespace. */
export const TOOLS_DESCRIPTION =
	"Daybook: the goals the person set for today (at most three) and where each came from (a pull request, a session, " +
	"an Inbox request, a Desk todo). Read them when work may be one of them; never steer unrelated work toward them.";

const Told = obj({
	date: str(),
	goals: arr(
		obj({
			id: str(),
			text: str(),
			why: str(),
			state: oneOf("open", "suggested", "done"),
			from: union([str(), nul()]),
		}),
	),
});

export function daybookTools(): readonly CodeModeTool[] {
	return [today(), suggest()];
}

function today(): CodeModeTool {
	return defineTool({
		name: agentTool(ToolsKind.name, "today"),
		description:
			"Reads today's goals of this machine's owner, each with its state and where it came from (a pull request's " +
			"URL, a session's id, an Inbox request's id, a Desk todo's id). Answers `{ date, goals }`; `goals` is empty in a " +
			"session the owner isn't in or on a day without goals.",
		parameters: obj({}),
		structuredOutputSchema: Told,
		replay: "safe",
		execute: async (_args, _api, context) => {
			const day = await chord(async (ctx) => (await ctx.get(AgentDay, {})).read({}, ctx), context);

			return answered(told(day));
		},
	});
}

function suggest(): CodeModeTool {
	return defineTool({
		name: agentTool(ToolsKind.name, "suggest"),
		description:
			"Tells the owner that one of today's open goals looks done (by its `id` from today), with `because`: what " +
			"happened, in one short sentence. It never marks it done: the owner confirms on Today. Use it only when the " +
			"work of this conversation finished that goal. Answers `{ told }`: false in a session the owner isn't in.",
		parameters: obj({
			id: described(str({ min: 1, max: 100 }), "The goal's id, from today."),
			because: described(str({ min: 1, max: 300 }), "What happened, such as 'Merged #925 after CI went green.'"),
		}),
		structuredOutputSchema: obj({ told: bool() }),
		execute: async ({ id, because }, _api, context) =>
			answered({
				told: await chord(async (ctx) => (await ctx.get(AgentDay, {})).suggest({ id, because }, ctx), context),
			}),
	});
}

function told(day: Day | null) {
	return {
		date: day?.date ?? "",
		goals: (day?.goals ?? []).map(({ id, text, why, state, source }) => ({
			id,
			text,
			why,
			state: state.kind,
			from: source === null ? null : sourceLine(source),
		})),
	};
}

function sourceLine(source: NonNullable<Day["goals"][number]["source"]>): string {
	switch (source.kind) {
		case "pr":
			return source.url;
		case "session":
			return `session ${source.session}`;
		case "request":
			return `request ${source.request}`;
		case "desk":
			return `desk todo ${source.id}`;
	}
}
