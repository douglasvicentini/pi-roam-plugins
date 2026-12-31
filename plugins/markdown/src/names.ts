// Who wrote something, as the page names them: a person by the name they had then, an agent by its session's name
// where the reader is present in that session (else "Agent"), the server as Pi.

import type { Caller, SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages, useTargetNames } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";

/** Names for `callers` (their agents' sessions held while the caller is mounted): a caller and its name then. */
export function useCallerNames(callers: readonly Caller[]): (by: Caller, name: string) => string {
	const { t } = useMessages(messages);
	const sessions = [
		...new Set(callers.flatMap((by) => (by.kind === "agent" ? [by.session] : []))),
	].sort() as SessionId[];
	const named = useTargetNames({ workspaces: sessions }).workspaces;
	return (by, name) => {
		if (by.kind === "person") return name;
		if (by.kind === "server") return t("pi");
		const row = named.get(by.session);
		return row?.present === true ? row.name : t("agent");
	};
}
