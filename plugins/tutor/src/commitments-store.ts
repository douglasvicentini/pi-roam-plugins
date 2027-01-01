// Server-private store for check answer commitments. Never exposed to web clients before submission.

import {
	arr,
	type FacetHost,
	int,
	json,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { LessonId, SettledCheck } from "../contract.ts";
import { tutorPlugin } from "../plugin.ts";

export const CommitmentRecord = obj({
	lesson: LessonId,
	checkId: str(),
	kind: str(),
	/** Original (unshuffled) correct index for MC; -1 for recall. */
	correctIndex: int(),
	explanation: str(),
	referenceAnswer: str(),
	/** Shuffled display index -> original option index; empty for recall. */
	order: arr(int()),
});
export type CommitmentRecord = Static<typeof CommitmentRecord>;

const CommitmentsTable = tutorPlugin.table("commitments", {
	version: 1,
	columns: {
		lesson: LessonId,
		checkId: str(),
		kind: str(),
		correctIndex: int(),
		explanation: str(),
		referenceAnswer: str(),
		order: json(arr(int()), { version: 1 }),
	},
	key: ["lesson", "checkId"],
});

/** Each settled check's full record, so a retried submit or withdraw answers what it answered the first time. */
const SettledTable = tutorPlugin.table("settled", {
	version: 1,
	columns: {
		lesson: LessonId,
		checkId: str(),
		settled: json(SettledCheck, { version: 1 }),
	},
	key: ["lesson", "checkId"],
});

export const CommitmentsStore = tutorPlugin.local("commitments", {
	version: 1,
	params: {},
	members: {
		save: method(CommitmentRecord, nul()),
		get: method(obj({ lesson: LessonId, checkId: str() }), obj({ record: opt(CommitmentRecord) })),
		remove: method(obj({ lesson: LessonId, checkId: str() }), nul()),
		keep: method(obj({ lesson: LessonId, settled: SettledCheck }), nul()),
		kept: method(obj({ lesson: LessonId, checkId: str() }), obj({ settled: opt(SettledCheck) })),
	},
});

export function serveCommitments(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CommitmentsStore, (_params, self) => {
		const table = self.table(CommitmentsTable);
		const settledRows = self.table(SettledTable);
		return {
			save: async (record, ctx) => {
				await self.tx((tx) => {
					tx.put(table, record);
				}, ctx);
				return null;
			},
			get: async ({ lesson, checkId }, ctx) => {
				const row = await self.tx(async (tx) => tx.get(table, { lesson, checkId }), ctx);
				return row === undefined ? {} : { record: row };
			},
			remove: async ({ lesson, checkId }, ctx) => {
				await self.tx((tx) => {
					tx.delete(table, { lesson, checkId });
				}, ctx);
				return null;
			},
			keep: async ({ lesson, settled }, ctx) => {
				await self.tx((tx) => {
					tx.put(settledRows, { lesson, checkId: settled.checkId, settled });
				}, ctx);
				return null;
			},
			kept: async ({ lesson, checkId }, ctx) => {
				const row = await self.tx(async (tx) => tx.get(settledRows, { lesson, checkId }), ctx);
				return row === undefined ? {} : { settled: row.settled };
			},
		};
	});
}
