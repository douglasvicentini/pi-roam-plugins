// Each person's Daybook session: a private session at Global (a Day spans every profile), made the first time a Day
// needs its model, and again if it was removed. Its model is the session's own: the person changes it there.
import {
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	method,
	nul,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	SessionId as SessionIdSchema,
	sessionOf,
	union,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DaybookSession } from "../contract.ts";
import { daybookPlugin } from "../plugin.ts";

const Rows = daybookPlugin.table("daybook-sessions", {
	version: 1,
	columns: { person: PersonId, session: SessionIdSchema },
	key: ["person"],
});

const Store = daybookPlugin.local("daybook-session-store", {
	version: 1,
	params: {},
	members: {
		of: method(obj({ person: PersonId }), union([SessionIdSchema, nul()])),
		keep: method(obj({ person: PersonId, session: SessionIdSchema })),
	},
});

const NAME = "Daybook";

/** The making under way for each person, so two pages opening at once make one session. */
const making = new Map<PersonId, Promise<SessionId>>();

export function serveDaybookSessions(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const rows = self.table(Rows);

		return {
			of: async ({ person }, ctx) => (await self.tx(async (tx) => tx.get(rows, { person }), ctx))?.session ?? null,
			keep: async (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, row);

					return null;
				}, ctx),
		};
	});

	host.serve(
		DaybookSession,
		(_params, _principal, { person }, self) => {
			const store = self.get(Store, {});

			const ensure = async (ctx: Ctx): Promise<SessionId> => {
				const things = await ctx.get(Things, {});
				const kept = await store.of({ person }, ctx);

				if (kept !== null && (await things.factsOf({ rows: [kept] }, ctx))[0] !== undefined) {
					return kept;
				}

				const order = {
					workspace: PI_WORKSPACE,
					name: NAME,
					input: { shared: false },
					by: { kind: "person", person } as const,
				};
				const session = sessionOf((await makeWorkspace(things, SessionWorkspace, order, ctx)).workspace);
				await store.keep({ person, session }, ctx);

				return session;
			};

			return {
				ensure: async (_args, ctx) => {
					const now = making.get(person) ?? ensure(ctx).finally(() => making.delete(person));
					making.set(person, now);

					return now;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("for people only")),
		},
	);
}
