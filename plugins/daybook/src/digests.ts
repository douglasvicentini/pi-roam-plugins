// Serves `Digests`: what a person's sessions said on a Day, for its harvest. Only sessions the person may read, read as
// the server through `SessionControl.answer` (the agent's final answers, never tool output), each cut to its newest
// `DIGEST_MAX` characters.
import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { DIGEST_MAX, type Digest, Digests } from "../contract.ts";

/** How many of a session's newest entries are read for its answers. */
const ENTRIES = 100;

export function serveDigests(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Digests,
		(_params, _principal, { person }, self) => {
			const runtime = self.registry(ServerRuntime);
			const callerKey = callerKeyOf({ kind: "person", person });

			const digestOf = async (session: SessionId, since: number, upTo: number, ctx: Ctx): Promise<Digest[]> => {
				const access = await until((await ctx.get(SessionAccess, { session, callerKey })).answer, () => true, ctx);

				if (access === null || !access.ticks.includes("read")) {
					return [];
				}

				const { answers } = await (await ctx.get(SessionControl, { session })).answer({ entries: ENTRIES }, ctx);
				const lines = answers
					.filter(({ at, text }) => at >= since && at <= upTo && text.trim() !== "")
					.map(
						({ author, text }) =>
							`[${author?.kind === "person" ? author.name || "Person" : "Agent"}] ${text.trim()}`,
					);
				const text = lines.join("\n\n");

				return text === ""
					? []
					: [{ session, text: text.length > DIGEST_MAX ? `…${text.slice(-DIGEST_MAX)}` : text }];
			};

			return {
				of: async ({ sessions, since, until: upTo }, ctx) =>
					// `SessionControl` answers the server alone: read as it, once the person's own Read is checked.
					runtime.value.host.root(async (root) => {
						const digests = await Promise.all(
							sessions.map(async (session) => digestOf(session, since, upTo, root).catch(() => [])),
						);

						return digests.flat();
					}, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("for people only")),
		},
	);
}
