// Serves `Pulls`: what `gh` on this machine says, for the machine's owner, and `PullEnds`, how pull requests ended.
// Every host is asked at once and shows as it answers, so one slow or failing host holds up none of the others.
import {
	allow,
	type Ctx,
	constant,
	deny,
	type EpochMs,
	epochNow,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { People } from "@earendil-works/pi-roam/v1/server";
import { type HostPulls, type PullEnd, PullEnds, Pulls, type PullsRead } from "../contract.ts";
import { endsOn, pullsOn, signedInHosts } from "./github.ts";

/** How long what a host said is shown again without asking it. */
const FRESH_MS = 2 * 60_000;

/** What the hosts said last, for the Days that open soon after: one machine, one `gh`, so one for everyone here. */
let last: { readonly at: EpochMs; readonly read: PullsRead } | undefined;

export function servePulls(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Pulls,
		(_params, _principal, { person }, self) => {
			const pulls = self.writable<PullsRead>({ kind: "loading" });

			const ask = async (ctx: Ctx, again: boolean): Promise<null> => {
				const owner = await (await ctx.get(People, {})).owner({}, ctx);

				if (owner.person !== person) {
					pulls.set({ kind: "notOwner" });

					return null;
				}

				if (!again && last !== undefined && epochNow() - last.at < FRESH_MS) {
					pulls.set(last.read);

					return null;
				}

				await askAll((read) => {
					try {
						pulls.set(read);
					} catch {
						// Nobody follows it any more: the next one to open it asks again.
					}
				});

				return null;
			};

			self.onLive(async (ctx) => {
				await ask(ctx, false);
			});

			return {
				pulls: self.derive([pulls], ([read]) => read),
				refresh: async (_args, ctx) => ask(ctx, true),
			};
		},
		{ admit },
	);

	host.serve(
		PullEnds,
		(_params, _principal, { person }, _self) => ({
			of: async ({ urls }, ctx) => {
				const owner = await (await ctx.get(People, {})).owner({}, ctx);

				return owner.person === person ? endsOf(urls) : urls.map((url) => ({ url, end: null }));
			},
		}),
		{ admit },
	);
}

const admit = (_params: unknown, principal: PiRoamPrincipal) =>
	constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("for people only"));

async function askAll(show: (read: PullsRead) => void): Promise<void> {
	let hosts: HostPulls[];

	try {
		hosts = (await signedInHosts()).map((name) => ({ host: name, read: { kind: "loading" } }));
	} catch (error) {
		show({ kind: "failed", error: (error as Error).message });

		return;
	}

	const answered = (name: string, read: HostPulls["read"]) => {
		hosts = hosts.map((each) => (each.host === name ? { host: name, read } : each));
		show({ kind: "hosts", hosts });
	};

	show({ kind: "hosts", hosts });
	await Promise.all(
		hosts.map(async ({ host: name }) => {
			try {
				answered(name, { kind: "ready", at: epochNow(), ...(await pullsOn(name)) });
			} catch (error) {
				answered(name, { kind: "failed", error: (error as Error).message });
			}
		}),
	);
	last = { at: epochNow(), read: { kind: "hosts", hosts } };
}

/** How `urls` ended, each host asked at once; a host that fails says nothing of its own. */
async function endsOf(urls: readonly string[]): Promise<PullEnd[]> {
	const byHost = Map.groupBy(urls, (url) => URL.parse(url)?.hostname ?? "");
	const ended = await Promise.all(
		[...byHost].map(async ([name, on]) =>
			name === "" ? [] : endsOn(name, on).catch(() => on.map((url) => ({ url, end: null }))),
		),
	);
	const found = new Map(ended.flat().map((each) => [each.url, each]));

	return urls.map((url) => found.get(url) ?? { url, end: null });
}
