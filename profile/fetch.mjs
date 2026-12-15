// Reads public GitHub numbers for the profile cards and saves them to profile/data/github.json.
// Needs GITHUB_TOKEN (the workflow passes its built-in token). Without one it says so and exits
// cleanly, and render.mjs then draws the cards with sample data, labelled as such.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("No GITHUB_TOKEN set, so no data was fetched. The cards will use sample data.");
  process.exit(0);
}

const query = `query($login: String!) {
  user(login: $login) {
    createdAt
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, first: 100) {
      totalCount
      nodes { stargazerCount }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});
const body = await res.json();
if (!res.ok || body.errors || !body.data?.user) {
  console.error("GitHub did not return the data:", res.status, JSON.stringify(body.errors ?? body).slice(0, 300));
  process.exit(1);
}

const u = body.data.user;
const c = u.contributionsCollection;
const days = c.contributionCalendar.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount }));
const data = {
  fetchedAt: new Date().toISOString(),
  createdAt: u.createdAt,
  totals: {
    contributions: c.contributionCalendar.totalContributions,
    privateContributions: c.restrictedContributionsCount,
    commits: c.totalCommitContributions,
    pullRequests: c.totalPullRequestContributions,
    issues: c.totalIssueContributions,
    publicRepos: u.repositories.totalCount,
    stars: u.repositories.nodes.reduce((sum, r) => sum + r.stargazerCount, 0),
    followers: u.followers.totalCount,
  },
  days,
};
await mkdir(join(here, "data"), { recursive: true });
await writeFile(join(here, "data", "github.json"), JSON.stringify(data, null, 2) + "\n");
console.log(`Saved ${days.length} days, ${data.totals.contributions} contributions.`);
