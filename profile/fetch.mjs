// Reads public GitHub data for the user in config.json and saves it to
// profile/data/github.json (plus the avatar, used when there is no photo).
// Needs GITHUB_TOKEN. Without one it prints a message and exits cleanly.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log("fetch: no GITHUB_TOKEN set, skipping. render.mjs will use sample data.");
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-cards",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL ${res.status}: ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data;
}

const login = config.username;

// 1. Profile, all-time PR / issue counts, calendar for the last year.
const base = await gql(
  `query($login: String!) {
    user(login: $login) {
      login name avatarUrl(size: 400)
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`,
  { login },
);
const user = base.user;
if (!user) throw new Error(`No GitHub user called ${login}`);

// 2. Commits, all years added up.
let commits = 0;
for (const year of user.contributionsCollection.contributionYears) {
  const d = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions restrictedContributionsCount
        }
      }
    }`,
    { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
  );
  commits += d.user.contributionsCollection.totalCommitContributions;
}

// 3. Owned, non-fork repos: stars and language sizes.
const repos = [];
let after = null;
do {
  const d = await gql(
    `query($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false,
                     orderBy: { field: PUSHED_AT, direction: DESC }) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            name url description stargazerCount
            primaryLanguage { name }
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name } }
            }
          }
        }
      }
    }`,
    { login, after },
  );
  const page = d.user.repositories;
  repos.push(...page.nodes);
  after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
} while (after);

const languages = {};
for (const r of repos) {
  for (const e of r.languages.edges) {
    languages[e.node.name] = (languages[e.node.name] ?? 0) + e.size;
  }
}

const days = user.contributionsCollection.contributionCalendar.weeks
  .flatMap((w) => w.contributionDays)
  .map((d) => ({ date: d.date, count: d.contributionCount, level: d.contributionLevel }));

const out = {
  fetchedAt: new Date().toISOString(),
  login: user.login,
  name: user.name,
  avatarUrl: user.avatarUrl,
  followers: user.followers.totalCount,
  stats: {
    commits,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    repos: repos.length,
  },
  languages,
  calendar: {
    total: user.contributionsCollection.contributionCalendar.totalContributions,
    days,
  },
  repos: repos.map((r) => ({
    name: r.name,
    url: r.url,
    description: r.description,
    stars: r.stargazerCount,
    language: r.primaryLanguage?.name ?? null,
  })),
};

const dataDir = join(here, "data");
await mkdir(dataDir, { recursive: true });
await writeFile(join(dataDir, "github.json"), JSON.stringify(out, null, 2));

// Avatar: only used by render.mjs when profile/photo.jpg is missing.
try {
  const img = await fetch(user.avatarUrl);
  if (img.ok) await writeFile(join(dataDir, "avatar.png"), Buffer.from(await img.arrayBuffer()));
} catch (err) {
  console.warn("fetch: could not save avatar:", err.message);
}

console.log(
  `fetch: saved data for ${user.login}: ${out.calendar.total} contributions this year, ` +
    `${commits} commits, ${repos.length} repos, ${Object.keys(languages).length} languages.`,
);
