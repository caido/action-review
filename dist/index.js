import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getInput, info, setFailed } from "@actions/core";
import { parse } from "yaml";

// src/domain.ts
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
function isLogin(input) {
	return LOGIN_PATTERN.test(input);
}
function sameLogin(left, right) {
	return left.toLowerCase() === right.toLowerCase();
}
function isReviewState(input) {
	switch (input) {
		case "APPROVED":
		case "CHANGES_REQUESTED":
		case "COMMENTED":
		case "DISMISSED":
		case "PENDING": return true;
		default: return false;
	}
}
const CHECK_NAME = "action-review";
const FAILURE_SUMMARY = "No code owner has approved.";
const SUCCESS_SUMMARY = "A code owner has approved.";

// src/github.ts
const PAGE_SIZE = 100;
const MAX_REVIEW_PAGES = 20;
function isRecord$2(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function joinUrl(apiUrl, path) {
	const base = apiUrl.endsWith("/") ? apiUrl : `${apiUrl}/`;
	const relative = path.startsWith("/") ? path.slice(1) : path;
	return new URL(relative, base).href;
}
function readLogin(value, label) {
	if (typeof value !== "string" || !isLogin(value)) throw new Error(`${label} is not a GitHub username.`);
	return value;
}
function readReviews(value) {
	if (!Array.isArray(value)) throw new Error("The reviews response was not a list.");
	const reviews = [];
	for (const entry of value) {
		if (!isRecord$2(entry)) throw new Error("A review was not an object.");
		if (entry.user === null) continue;
		if (!isRecord$2(entry.user)) throw new Error("A review user was not an object.");
		const state = entry.state;
		const submittedAt = entry.submitted_at;
		if (typeof state !== "string" || !isReviewState(state)) continue;
		if (typeof submittedAt !== "string" || submittedAt.length === 0) throw new Error("A review is missing submitted_at.");
		reviews.push({
			login: readLogin(entry.user.login, "A review login"),
			state,
			submittedAt
		});
	}
	return reviews;
}
function readPullRequest(value, reviews) {
	if (!isRecord$2(value)) throw new Error("The pull request response was not an object.");
	const number = value.number;
	if (typeof number !== "number" || !Number.isInteger(number) || number < 1) throw new Error("The pull request number is missing.");
	if (typeof value.draft !== "boolean") throw new Error("The pull request draft flag is missing.");
	if (!isRecord$2(value.user)) throw new Error("The pull request author is missing.");
	if (!isRecord$2(value.head) || typeof value.head.sha !== "string") throw new Error("The pull request head SHA is missing.");
	if (value.head.sha.length === 0) throw new Error("The pull request head SHA is missing.");
	if (!Array.isArray(value.requested_reviewers)) throw new Error("The requested reviewers list is missing.");
	const requestedReviewers = value.requested_reviewers.map((reviewer) => {
		if (!isRecord$2(reviewer)) throw new Error("A requested reviewer was not an object.");
		return readLogin(reviewer.login, "A requested reviewer");
	});
	return {
		number,
		draft: value.draft,
		authorLogin: readLogin(value.user.login, "The pull request author"),
		headSha: value.head.sha,
		requestedReviewers,
		reviews
	};
}
function createGitHub(input) {
	const fetchImpl = input.fetchImpl ?? fetch;
	const root = `repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
	async function request(method, path, body) {
		const headers = new Headers({
			Accept: "application/vnd.github+json",
			Authorization: `Bearer ${input.token}`,
			"User-Agent": "caido-action-review",
			"X-GitHub-Api-Version": "2022-11-28"
		});
		let payload;
		if (body !== void 0) {
			headers.set("Content-Type", "application/json");
			payload = JSON.stringify(body);
		}
		const response = await fetchImpl(joinUrl(input.apiUrl, path), payload === void 0 ? {
			method,
			headers
		} : {
			method,
			headers,
			body: payload
		});
		const text = await response.text();
		if (!response.ok) throw new Error(`GitHub responded ${response.status} for ${method} ${path}.`);
		if (text.length === 0) return void 0;
		try {
			return JSON.parse(text);
		} catch {
			throw new Error(`GitHub returned invalid JSON for ${method} ${path}.`);
		}
	}
	async function getReviews() {
		const reviews = [];
		for (let page = 1; page <= MAX_REVIEW_PAGES; page += 1) {
			const body = await request("GET", `${root}/pulls/${input.number}/reviews?per_page=${PAGE_SIZE}&page=${page}`);
			if (!Array.isArray(body)) throw new Error("The reviews response was not a list.");
			reviews.push(...readReviews(body));
			if (body.length < PAGE_SIZE) return reviews;
		}
		throw new Error("The pull request has too many reviews to read.");
	}
	return {
		async getPullRequest() {
			return readPullRequest(await request("GET", `${root}/pulls/${input.number}`), await getReviews());
		},
		async requestReviewers(query) {
			if (query.reviewers.length === 0) throw new Error("requestReviewers requires a username.");
			await request("POST", `${root}/pulls/${input.number}/requested_reviewers`, { reviewers: query.reviewers });
		},
		async publishCheck(check) {
			await request("POST", `${root}/check-runs`, {
				name: check.name,
				head_sha: check.headSha,
				status: "completed",
				conclusion: check.conclusion,
				output: {
					title: check.title,
					summary: check.summary
				}
			});
		}
	};
}

// src/config.ts
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function unexpectedKey(value, allowed) {
	return Object.keys(value).find((key) => !allowed.includes(key));
}
function error(message) {
	return {
		kind: "error",
		message
	};
}
function parseReviewer(value, path) {
	if (!isRecord$1(value)) return error(`${path} must be an object with login and approve.`);
	const extra = unexpectedKey(value, ["login", "approve"]);
	if (extra !== void 0) return error(`${path} has unknown field ${extra}.`);
	if (typeof value.login !== "string" || !isLogin(value.login)) return error(`${path}.login must be a GitHub username, not a team.`);
	if (typeof value.approve !== "boolean") return error(`${path}.approve must be true or false.`);
	return {
		login: value.login,
		approve: value.approve
	};
}
function parseGroup(value, path) {
	if (!isRecord$1(value)) return error(`${path} must be an object with reviewers.`);
	const extra = unexpectedKey(value, ["reviewers"]);
	if (extra !== void 0) return error(`${path} has unknown field ${extra}.`);
	if (!Array.isArray(value.reviewers) || value.reviewers.length === 0) return error(`${path}.reviewers must be a non-empty list.`);
	const reviewers = [];
	for (let index = 0; index < value.reviewers.length; index += 1) {
		const parsed = parseReviewer(value.reviewers[index], `${path}.reviewers[${index}]`);
		if ("kind" in parsed) return parsed;
		reviewers.push(parsed);
	}
	const seen = /* @__PURE__ */ new Set();
	for (const reviewer of reviewers) {
		const key = reviewer.login.toLowerCase();
		if (seen.has(key)) return error(`${path} lists ${reviewer.login} more than once.`);
		seen.add(key);
	}
	if (!reviewers.some((reviewer) => reviewer.approve)) return error(`${path} needs a reviewer with approve set to true.`);
	return { reviewers };
}
function isGroup(value) {
	return !("kind" in value);
}
function parseConfig(text) {
	let document;
	try {
		document = parse(text);
	} catch (caught) {
		return error(`The configuration is not valid YAML. ${caught instanceof Error ? caught.message : "invalid YAML"}`);
	}
	if (!isRecord$1(document)) return error("The configuration must be a YAML object.");
	const extra = unexpectedKey(document, ["groups"]);
	if (extra !== void 0) return error(`The configuration has unknown field ${extra}.`);
	if (!Array.isArray(document.groups) || document.groups.length === 0) return error("groups must be a non-empty list of stages.");
	const groups = [];
	const seen = /* @__PURE__ */ new Set();
	for (let index = 0; index < document.groups.length; index += 1) {
		const parsed = parseGroup(document.groups[index], `groups[${index}]`);
		if (!isGroup(parsed)) return parsed;
		for (const reviewer of parsed.reviewers) {
			const key = reviewer.login.toLowerCase();
			if (seen.has(key)) return error(`${reviewer.login} appears in more than one group.`);
			seen.add(key);
		}
		groups.push(parsed);
	}
	const [first, ...rest] = groups;
	if (first === void 0) return error("groups must be a non-empty list of stages.");
	return {
		kind: "config",
		config: { groups: [first, ...rest] }
	};
}

// src/run.ts
function lastGroup(groups) {
	const group = groups[groups.length - 1];
	if (group === void 0) throw new Error("The configuration has no groups.");
	return group;
}
function latestReview(reviews, login) {
	let latest;
	let latestIndex = -1;
	for (let index = 0; index < reviews.length; index += 1) {
		const review = reviews[index];
		if (review === void 0 || !sameLogin(review.login, login)) continue;
		if (latest === void 0 || review.submittedAt > latest.submittedAt || review.submittedAt === latest.submittedAt && index > latestIndex) {
			latest = review;
			latestIndex = index;
		}
	}
	return latest;
}
function isApproved(review) {
	return review?.state === "APPROVED";
}
function reviewerForStage(group, pullRequestNumber, authorLogin) {
	const count = group.reviewers.length;
	if (count === 0) return void 0;
	const start = (pullRequestNumber - 1) % count;
	for (let offset = 0; offset < count; offset += 1) {
		const reviewer = group.reviewers[(start + offset) % count];
		if (reviewer !== void 0 && !sameLogin(reviewer.login, authorLogin)) return reviewer;
	}
}
function isStageFinished(group, pullRequest) {
	const reviewer = reviewerForStage(group, pullRequest.number, pullRequest.authorLogin);
	if (reviewer === void 0 || !reviewer.approve) return false;
	return isApproved(latestReview(pullRequest.reviews, reviewer.login));
}
function isCodeOwnerApproved(config, pullRequest) {
	return lastGroup(config.groups).reviewers.some((reviewer) => {
		if (!reviewer.approve) return false;
		if (sameLogin(reviewer.login, pullRequest.authorLogin)) return false;
		return isApproved(latestReview(pullRequest.reviews, reviewer.login));
	});
}
function buildReviewerRequests(config, pullRequest) {
	if (pullRequest.draft) return {
		kind: "request",
		reviewers: []
	};
	for (let index = 0; index < config.groups.length; index += 1) {
		const group = config.groups[index];
		if (group === void 0) continue;
		if (!config.groups.slice(0, index).every((stage) => isStageFinished(stage, pullRequest))) break;
		if (isStageFinished(group, pullRequest)) continue;
		const reviewer = reviewerForStage(group, pullRequest.number, pullRequest.authorLogin);
		if (reviewer === void 0) return {
			kind: "error",
			message: `Stage ${index + 1} has no reviewer who is not the pull request author.`
		};
		const latest = latestReview(pullRequest.reviews, reviewer.login);
		if (pullRequest.requestedReviewers.some((login) => sameLogin(login, reviewer.login)) || isApproved(latest)) return {
			kind: "request",
			reviewers: []
		};
		return {
			kind: "request",
			reviewers: [reviewer.login]
		};
	}
	return {
		kind: "request",
		reviewers: []
	};
}
function conclusionFor(config, pullRequest) {
	if (isCodeOwnerApproved(config, pullRequest)) return {
		conclusion: "success",
		summary: SUCCESS_SUMMARY
	};
	return {
		conclusion: "failure",
		summary: FAILURE_SUMMARY
	};
}
async function run(input) {
	if (!Number.isInteger(input.pullRequest.number) || input.pullRequest.number < 1) return {
		kind: "error",
		message: "The pull request number must be a positive integer."
	};
	if (input.pullRequest.headSha.length === 0) return {
		kind: "error",
		message: "The pull request head SHA is missing."
	};
	const parsed = parseConfig(input.configurationText);
	if (parsed.kind === "error") return parsed;
	const planned = buildReviewerRequests(parsed.config, input.pullRequest);
	if (planned.kind === "error") {
		await input.github.publishCheck({
			name: CHECK_NAME,
			headSha: input.pullRequest.headSha,
			conclusion: "failure",
			title: CHECK_NAME,
			summary: planned.message
		});
		return planned;
	}
	if (planned.reviewers.length > 0) await input.github.requestReviewers({ reviewers: planned.reviewers });
	const outcome = conclusionFor(parsed.config, input.pullRequest);
	await input.github.publishCheck({
		name: CHECK_NAME,
		headSha: input.pullRequest.headSha,
		conclusion: outcome.conclusion,
		title: CHECK_NAME,
		summary: outcome.summary
	});
	return {
		kind: "completed",
		conclusion: outcome.conclusion,
		summary: outcome.summary,
		requested: planned.reviewers
	};
}
function reportRun(result, report) {
	if (result.kind === "error") {
		report.fail(result.message);
		return;
	}
	report.note(result.summary);
	for (const login of result.requested) report.note(`Requested ${login}.`);
	if (result.conclusion === "failure") report.fail(result.summary);
}

// src/main.ts
const DEFAULT_CONFIGURATION_PATH = ".github/action-review.yml";
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readEnv(name) {
	const value = process.env[name];
	if (value === void 0 || value.length === 0) throw new Error(`Missing ${name}.`);
	return value;
}
function readRepository(value) {
	const slash = value.indexOf("/");
	if (slash <= 0 || slash !== value.lastIndexOf("/") || slash === value.length - 1) throw new Error("GITHUB_REPOSITORY must be owner/repo.");
	const owner = value.slice(0, slash);
	const repo = value.slice(slash + 1);
	if (!isLogin(owner)) throw new Error("The repository owner is not a GitHub username.");
	if (!/^[A-Za-z0-9._-]+$/.test(repo)) throw new Error("The repository name is invalid.");
	return {
		owner,
		repo
	};
}
function readPullRequestNumber(payload) {
	if (!isRecord(payload) || !isRecord(payload.pull_request)) throw new Error("The event payload has no pull request.");
	const number = payload.pull_request.number;
	if (typeof number !== "number" || !Number.isInteger(number) || number < 1) throw new Error("The pull request number is missing.");
	return number;
}
function readConfiguration(workspace, relativePath) {
	const path = isAbsolute(relativePath) ? relativePath : resolve(workspace, relativePath);
	try {
		return readFileSync(path, "utf8");
	} catch (caught) {
		if (isRecord(caught) && caught.code === "ENOENT") throw new Error(`Configuration file not found at ${relativePath}.`, { cause: caught });
		throw new Error(`Could not read the configuration file at ${relativePath}.`, { cause: caught });
	}
}
async function main() {
	try {
		const token = readEnv("GITHUB_TOKEN");
		const repository = readRepository(readEnv("GITHUB_REPOSITORY"));
		const eventName = readEnv("GITHUB_EVENT_NAME");
		if (eventName !== "pull_request" && eventName !== "pull_request_review") throw new Error("The action runs on pull_request and pull_request_review events.");
		const eventText = readFileSync(readEnv("GITHUB_EVENT_PATH"), "utf8");
		const number = readPullRequestNumber(JSON.parse(eventText));
		const configured = getInput("configuration-path");
		const configurationPath = configured.length > 0 ? configured : DEFAULT_CONFIGURATION_PATH;
		const configurationText = readConfiguration(process.env.GITHUB_WORKSPACE ?? process.cwd(), configurationPath);
		const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
		const github = createGitHub({
			apiUrl,
			token,
			owner: repository.owner,
			repo: repository.repo,
			number
		});
		const pullRequest = await github.getPullRequest();
		const result = await run({
			configurationText,
			pullRequest,
			github
		});
		reportRun(result, {
			fail: setFailed,
			note: info
		});
	} catch (caught) {
		const message = caught instanceof Error ? caught.message : "The action failed.";
		setFailed(message);
	}
}
const entry = process.argv[1];
if (entry !== void 0 && import.meta.url === pathToFileURL(entry).href) await main();

export { DEFAULT_CONFIGURATION_PATH, main };