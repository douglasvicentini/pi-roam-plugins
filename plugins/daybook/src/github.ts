// What GitHub says waits on the person, asked of `gh` on the server's machine for every host it is signed in to: their
// open pull requests with their checks and reviews, and those asking for their review. Server code only.
import { execFile } from "node:child_process";
import type { Pull, PullEnd } from "../contract.ts";

const TIMEOUT_MS = 30_000;
const FIRST = 30;

/** Why `gh` couldn't answer, in its own words when it said any. */
export class GhFailed extends Error {}

/** Where `gh` is: on the PATH Pi started with, else where the login shell finds it (a Mac app's PATH is short). */
let command = "gh";

async function gh(args: readonly string[], host?: string): Promise<string> {
	const run = async (command: string) =>
		new Promise<string>((resolve, reject) => {
			const env = host === undefined ? process.env : { ...process.env, GH_HOST: host };
			execFile(command, args, { timeout: TIMEOUT_MS, maxBuffer: 20_000_000, env }, (error, out, stderr) => {
				if (error === null) {
					resolve(out);
				} else {
					reject(Object.assign(new GhFailed(stderr.trim() || error.message), { code: error.code }));
				}
			});
		});

	try {
		return await run(command);
	} catch (error) {
		if ((error as { code?: unknown }).code !== "ENOENT") {
			throw error;
		}

		command = await fromLoginShell();

		return run(command);
	}
}

async function fromLoginShell(): Promise<string> {
	const shell = process.env["SHELL"] ?? "/bin/zsh";

	return new Promise((resolve, reject) => {
		execFile(shell, ["-lc", "command -v gh"], { timeout: TIMEOUT_MS }, (error, out) => {
			const path = out.trim().split("\n").at(-1) ?? "";

			if (error === null && path.startsWith("/")) {
				resolve(path);
			} else {
				reject(new GhFailed("There is no gh on this machine. Install it, then sign in with gh auth login."));
			}
		});
	});
}

/** The hosts `gh` is signed in to. */
export async function signedInHosts(): Promise<string[]> {
	const { hosts } = JSON.parse(await gh(["auth", "status", "--json", "hosts"])) as {
		hosts: Record<string, readonly { state: string }[]>;
	};

	return Object.entries(hosts).flatMap(([host, accounts]) =>
		accounts.some(({ state }) => state === "success") ? [host] : [],
	);
}

const QUERY = `query {
	mine: search(query: "is:pr is:open author:@me archived:false", type: ISSUE, first: ${String(FIRST)}) {
		nodes { ... on PullRequest { url title number isDraft updatedAt reviewDecision repository { nameWithOwner }
			commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } }
	}
	asked: search(query: "is:pr is:open review-requested:@me archived:false", type: ISSUE, first: ${String(FIRST)}) {
		nodes { ... on PullRequest { url title number isDraft updatedAt repository { nameWithOwner } } }
	}
}`;

interface Node {
	readonly url: string;
	readonly title: string;
	readonly number: number;
	readonly isDraft: boolean;
	readonly updatedAt: string;
	readonly reviewDecision?: string | null;
	readonly repository: { readonly nameWithOwner: string };
	readonly commits?: {
		readonly nodes: readonly { readonly commit: { readonly statusCheckRollup: { readonly state: string } | null } }[];
	};
}

/** The person's open pull requests on `host`, and those that ask for their review. */
export async function pullsOn(host: string): Promise<{ mine: Pull[]; asked: Pull[] }> {
	const { data } = JSON.parse(await gh(["api", "graphql", "-f", `query=${QUERY}`], host)) as {
		data: { mine: { nodes: readonly Node[] }; asked: { nodes: readonly Node[] } };
	};

	return { mine: data.mine.nodes.map(pullOf(host)), asked: data.asked.nodes.map(pullOf(host)) };
}

const pullOf =
	(host: string) =>
	(node: Node): Pull => ({
		host,
		repo: node.repository.nameWithOwner,
		number: node.number,
		url: node.url,
		title: node.title,
		isDraft: node.isDraft,
		updatedAt: node.updatedAt,
		checks: checksOf(node.commits?.nodes[0]?.commit.statusCheckRollup?.state),
		review: reviewOf(node.reviewDecision),
	});

function checksOf(state: string | undefined): Pull["checks"] {
	switch (state) {
		case "FAILURE":
		case "ERROR":
			return "failing";
		case "PENDING":
		case "EXPECTED":
			return "running";
		case "SUCCESS":
			return "passing";
		default:
			return "none";
	}
}

function reviewOf(decision: string | null | undefined): Pull["review"] {
	switch (decision) {
		case "APPROVED":
			return "approved";
		case "CHANGES_REQUESTED":
			return "changes";
		case "REVIEW_REQUIRED":
			return "waiting";
		default:
			return "none";
	}
}

interface Ended {
	readonly state: string;
	readonly mergedAt: string | null;
	readonly closedAt: string | null;
	readonly viewerLatestReview: { readonly state: string; readonly submittedAt: string | null } | null;
}

/** How the pull requests `urls` on `host` ended. */
export async function endsOn(host: string, urls: readonly string[]): Promise<PullEnd[]> {
	const asked = urls
		.map(
			(url, index) =>
				`r${String(index)}: resource(url: ${JSON.stringify(url)}) { ... on PullRequest { state mergedAt closedAt viewerLatestReview { state submittedAt } } }`,
		)
		.join("\n");
	const { data } = JSON.parse(await gh(["api", "graphql", "-f", `query=query {\n${asked}\n}`], host)) as {
		data: Record<string, Ended | null>;
	};

	return urls.map((url, index) => ({ url, end: endOf(data[`r${String(index)}`] ?? null) }));
}

function endOf(pull: Ended | null): PullEnd["end"] {
	if (pull?.state === "MERGED" && pull.mergedAt !== null) {
		return { kind: "merged", at: pull.mergedAt };
	}

	if (pull?.state === "CLOSED" && pull.closedAt !== null) {
		return { kind: "closed", at: pull.closedAt };
	}

	const review = pull?.viewerLatestReview;

	return review !== null && review !== undefined && review.state !== "PENDING" && review.submittedAt !== null
		? { kind: "reviewed", at: review.submittedAt }
		: null;
}
