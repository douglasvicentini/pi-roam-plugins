// The evening harvest from the page: the sessions the person touched on a Day, read as digests by the server, given to
// the Daybook session's model with the Day's goals; it names the day and proposes what to keep where. Each learning
// for `memory` is tied to its session's nearest workstream memory, and one in no workstream goes to the journal. The
// Day keeps the harvest, so opening Close again, here or elsewhere, harvests nothing more.
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	epochOf,
	PI_WORKSPACE,
	RolePlaces,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useHost } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { type Day, DaybookSession, DEFAULT_SETTINGS, Digests, Drafter, type Learning } from "../contract.ts";
import { dayStart } from "./dates.ts";
import { MemoryKind } from "./places/contract.ts";
import type { Send } from "./today-page.tsx";

const DAY_MS = 24 * 3_600_000;
const SESSIONS_MAX = 40;

const SESSIONS = { under: PI_WORKSPACE, kind: SessionWorkspace.name, containers: false, makes: "", activity: true };
const LIST = ["list"] as const;

interface SessionRow {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly path: readonly { readonly workspace: WorkspaceId; readonly name: string }[];
	readonly activity?: { readonly touchedAt: number } | undefined;
}

/** Harvests the Day `day` once when Close opens on it; answers how to harvest it again. */
export function useHarvest(day: Day, send: Send): () => void {
	const host = useHost();
	const hold = useHeld(RolePlaces, SESSIONS, LIST);
	const rows = hold.kind === "ready" ? (hold.held.data.list.rows as readonly SessionRow[]) : undefined;
	const latest = useRef(rows);
	latest.current = rows;
	const started = useRef(false);

	const harvest = (again: boolean) => {
		const sessions = latest.current;

		if (sessions !== undefined) {
			void host.root(async (ctx) => harvestDay(day, again, sessions, send, ctx), BACKGROUND_CONTEXT);
		}
	};

	useEffect(() => {
		if (day.harvest === null && rows !== undefined && !started.current) {
			started.current = true;
			harvest(false);
		}
	});

	return () => {
		harvest(true);
	};
}

async function harvestDay(day: Day, again: boolean, rows: readonly SessionRow[], send: Send, ctx: Ctx): Promise<void> {
	if (!(await send.startHarvest({ again }, ctx))) {
		return;
	}

	try {
		const since = dayStart(day.date, DEFAULT_SETTINGS.dayStartsAt);
		const candidates = rows.filter(({ activity }) => activity !== undefined && activity.touchedAt >= since);

		if (candidates.length === 0) {
			await send.putHarvest({ title: "", items: [] }, ctx);

			return;
		}

		const daybook = await (await ctx.get(DaybookSession, {})).ensure({}, ctx);
		const touched = candidates
			.filter(({ workspace }) => workspace !== daybook)
			.sort((a, b) => (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0))
			.slice(0, SESSIONS_MAX);
		const sessions = touched.map(({ workspace }) => workspace as SessionId);
		const digests = await (await ctx.get(Digests, {})).of(
			{ sessions, since: epochOf(since), until: epochOf(since + DAY_MS) },
			ctx,
		);
		const read = digests.flatMap(({ session, text }) => {
			const row = touched.find(({ workspace }) => workspace === session);

			return row === undefined ? [] : [{ session, name: row.name, place: placeOf(row), digest: text, row }];
		});
		const goals = day.goals.map(({ text, state }) => ({ text, done: state.kind === "done" }));

		if (read.length === 0) {
			await send.putHarvest({ title: "", items: [] }, ctx);

			return;
		}

		const drafter = withTicks(await ctx.get(Drafter, { session: daybook }), "send");
		const written =
			drafter === undefined
				? { error: "The Daybook session can't be asked." }
				: await drafter.harvest(
						{ date: day.date, goals, sessions: read.map(({ row: _row, ...session }) => session) },
						ctx,
					);

		if ("error" in written) {
			await send.putHarvest(written, ctx);

			return;
		}

		const items = await Promise.all(
			written.items.map(async ({ session, text, target }): Promise<Learning> => {
				const row = read.find((each) => each.session === session)?.row;
				const memory = row === undefined ? null : await memoryOf(row, ctx);

				return {
					id: uuidv7(),
					text,
					target: target === "memory" && memory === null ? "journal" : target,
					session,
					sessionName: row?.name.slice(0, 1000) ?? "",
					memory,
				};
			}),
		);

		await send.putHarvest({ title: written.title, items }, ctx);
	} catch (error) {
		await send.putHarvest({ error: String(error).slice(0, 1000) || "The harvest failed." }, ctx);
	}
}

/** Where a session is, as its path's names under Pi: "Payments › Checkout". */
function placeOf(row: SessionRow): string {
	return row.path
		.slice(1, -1)
		.map(({ name }) => name)
		.join(" › ")
		.slice(0, 400);
}

/** The nearest workstream memory of the session `row`, as the places plugin gives it to that session's agents. */
async function memoryOf(row: SessionRow, ctx: Ctx): Promise<Learning["memory"]> {
	const list = await ctx.get(ThingsList, { workspace: row.workspace, kind: MemoryKind.name, from: "" });
	const nearest = (await until(list.list, () => true, ctx)).rows.filter(({ available }) => available).at(-1);

	if (nearest?.from === null || nearest === undefined) {
		return null;
	}

	const name = row.path.find(({ workspace }) => workspace === nearest.from)?.name ?? nearest.name;

	return { thing: nearest.thing, workstream: nearest.from, name: name.slice(0, 200) };
}
