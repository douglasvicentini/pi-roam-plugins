// The test process's half of the request cards' page tests: a session of the page's person, and a Tutor check or plan
// card its agent asks there, as WaitingCheck and WaitingPlanReview raise them.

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
import { CheckRequest, type CheckRequestInput, type PlanReviewInput, PlanReviewRequest } from "../contract.ts";

/** A session in `workspace` made by `person`, and a check of `input` its agent asks there. */
export async function askedCheck(
	person: PersonId,
	workspace: WorkspaceId,
	input: Omit<CheckRequestInput, "conversation">,
): Promise<{ readonly session: SessionId; readonly request: RequestId }> {
	return asked(person, workspace, (session, conversation) =>
		agentAsks(caseServer().host, session, CheckRequest, { input: { ...input, conversation }, why: "" }, context),
	);
}

/** A session in `workspace` made by `person`, and a plan card of `input` its agent asks there. */
export async function askedPlanReview(
	person: PersonId,
	workspace: WorkspaceId,
	input: Omit<PlanReviewInput, "conversation">,
): Promise<{ readonly session: SessionId; readonly request: RequestId }> {
	return asked(person, workspace, (session, conversation) =>
		agentAsks(caseServer().host, session, PlanReviewRequest, { input: { ...input, conversation }, why: "" }, context),
	);
}

async function asked(
	person: PersonId,
	workspace: WorkspaceId,
	ask: (session: SessionId, conversation: typeof ROOT_CONVERSATION) => Promise<RequestId>,
): Promise<{ readonly session: SessionId; readonly request: RequestId }> {
	const session = await caseServer().host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace, name: "Lesson", input: { model: null, location: null }, by: { kind: "person", person } },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
	return { session, request: await ask(session, ROOT_CONVERSATION) };
}
