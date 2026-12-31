// Serves `Drafter` in a session: the Daybook session's model writes a Day's draft in its main chat's background.
import { type Context, type FacetHost, invalid, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Drafter } from "../contract.ts";
import { draftIn } from "./drafting.ts";

export function serveDrafter(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Drafter,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);

			const opened = async (ctx: Context) => {
				const open = await until(harness, (now) => now !== undefined, ctx);
				const known = await until(settings, (now) => now?.known === true, ctx);

				if (open === undefined || known?.known !== true) {
					throw invalid("args", "the session is closed");
				}

				await open.ready(ctx);
				const main = await open.durable.conversation(conversationId(known.main), ctx);

				if (main === undefined) {
					throw invalid("args", "the session has no main chat");
				}

				return { open, main };
			};

			return {
				draft: async (asked, ctx) => {
					const { open, main } = await opened(ctx);
					const written = await draftIn(open, main, asked, ctx);

					return "error" in written
						? { error: written.error.slice(0, 1000) || "The model failed." }
						: { goals: [...written.goals] };
				},
			};
		},
		{ admit: admitBySessionAccess(Drafter) },
	);
}
