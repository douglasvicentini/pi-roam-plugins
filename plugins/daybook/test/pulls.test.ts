// What GitHub says waits on the machine's owner, from `gh`: each host signed in to, asked at once, a failing one said
// so beside the others; nobody else sees the owner's pull requests.
import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { owner, type PagePerson, person, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Pulls, type PullsRead } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const ANSWER = {
	data: {
		mine: {
			nodes: [
				{
					url: "https://github.example.com/acme/billing/pull/925",
					title: "enforce container non-root security context",
					number: 925,
					isDraft: false,
					updatedAt: "2026-12-30T22:55:49Z",
					reviewDecision: "APPROVED",
					repository: { nameWithOwner: "acme/billing" },
					commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
				},
			],
		},
		asked: {
			nodes: [
				{
					url: "https://github.example.com/acme/checkout/pull/1490",
					title: "retry provisioning",
					number: 1490,
					isDraft: false,
					updatedAt: "2026-12-29T10:00:00Z",
					repository: { nameWithOwner: "acme/checkout" },
				},
			],
		},
	},
};

// A `gh` that is signed in to two hosts, one of which refuses its token.
const FAKE_GH = `#!/bin/sh
if [ "$1" = auth ]; then
	echo '{"hosts":{"github.example.com":[{"state":"success"}],"expired.example.com":[{"state":"success"}]}}'
elif [ "$GH_HOST" = expired.example.com ]; then
	echo 'HTTP 401: Bad credentials' >&2; exit 1
else
	echo '${JSON.stringify(ANSWER)}'
fi
`;

let t: TestServer;
let ana: PagePerson;

before(async () => {
	const bin = await mkdtemp(join(tmpdir(), "daybook-gh-"));
	await writeFile(join(bin, "gh"), FAKE_GH);
	await chmod(join(bin, "gh"), 0o755);
	process.env["PATH"] = `${bin}:${process.env["PATH"] ?? ""}`;
});

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT], bases: "installed" }, context);
	ana = await owner(t, context);
});

afterEach(async () => t.close(context));

it("shows each host as it answers, a failing one with what gh said", async () => {
	const read = await answered(ana);
	assert.equal(read.kind, "hosts");
	const hosts = read.kind === "hosts" ? read.hosts : [];
	const good = hosts.find(({ host }) => host === "github.example.com")?.read;
	const expired = hosts.find(({ host }) => host === "expired.example.com")?.read;

	assert.deepEqual(expired, { kind: "failed", error: "HTTP 401: Bad credentials" });
	assert.equal(good?.kind, "ready");
	assert.deepEqual(
		good?.kind === "ready" ? good.mine.map(({ number, checks, review }) => ({ number, checks, review })) : [],
		[{ number: 925, checks: "failing", review: "approved" }],
	);
	assert.deepEqual(good?.kind === "ready" ? good.asked.map(({ repo }) => repo) : [], ["acme/checkout"]);
});

it("shows nobody but the machine's owner what gh says", async () => {
	const ben = await person(t, { name: "Ben", in: [] }, context);

	assert.deepEqual(await answered(ben), { kind: "notOwner" });
});

/** What `Pulls` says once every host answered. */
async function answered(who: PagePerson): Promise<PullsRead> {
	return (await t.client(who, context)).root(
		async (ctx) =>
			until(
				(await ctx.get(Pulls, {})).pulls,
				(read) =>
					read.kind === "notOwner" ||
					(read.kind === "hosts" &&
						read.hosts.length > 0 &&
						read.hosts.every(({ read: host }) => host.kind !== "loading")),
				ctx,
			),
		context,
	);
}
