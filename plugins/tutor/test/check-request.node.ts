// The test process's half of the check request card's page test: a session of the page's person, and a Tutor check its
// agent asks there, as WaitingCheck raises it.

import {
	BACKGROUND_CONTEXT as context,
	type PersonId,
	type RequestId,
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { agentAsks, caseServer, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { CheckRequest, type CheckRequestInput } from "../contract.ts";

/** A session in `workspace` made by `person`, and a check of `input` its agent asks there. */
export async function askedCheck(
	person: PersonId,
	workspace: WorkspaceId,
	input: Omit<CheckRequestInput, "conversation">,
): Promise<{ readonly session: SessionId; readonly request: RequestId }> {
	const server = caseServer();
	const session = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace, name: "Lesson", input: { model: null, location: null }, by: { kind: "person", person } },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
	const request = await agentAsks(
		server.host,
		session,
		CheckRequest,
		{ input: { ...input, conversation: ROOT_CONVERSATION }, why: "" },
		context,
	);
	return { session, request };
}
