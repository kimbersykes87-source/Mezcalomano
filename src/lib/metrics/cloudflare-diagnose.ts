import { CF_SITES } from "./cloudflare";

/**
 * Diagnostics for the Cloudflare Web Analytics numbers (admin page /admin/diagnostics).
 * Asks Cloudflare the same question several ways for one day and reports what each
 * answer was, so a headline that disagrees with its breakdown can be explained
 * (sampling, a time-window effect, the bot filter or a Cloudflare-side fault).
 * Read only. The token is used server-side and never returned or shown.
 */

const ACCOUNT_ID = process.env.CF_ACCOUNT_ID?.trim() || "503a8a2ff4270cb830d68d08e3705e92";
const TIMEOUT_MS = 15_000;

export type Probe = {
  id: string;
  label: string;
  ok: boolean;
  visits: number | null;
  views: number | null;
  detail: string;
  ms: number;
};

type Filter = { AND: Record<string, unknown>[] };

function filterFor(siteTag: string, start: Date, end: Date, bots: "human" | "all"): Filter {
  const and: Record<string, unknown>[] = [{ datetime_geq: start.toISOString(), datetime_lt: end.toISOString() }, { siteTag }];
  if (bots === "human") and.push({ bot: 0 });
  return { AND: and };
}

/**
 * selection is "<arguments> { <fields> }", for example "limit: 1, filter: $filter { count }".
 * The arguments go inside the brackets and the fields after them.
 */
async function gql(token: string, selection: string, filter: Filter): Promise<unknown[]> {
  const cut = selection.indexOf(" {");
  const args = cut > -1 ? selection.slice(0, cut) : selection;
  const fields = cut > -1 ? selection.slice(cut) : " { count }";
  const query = `query Q($account: String!, $filter: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
    viewer { accounts(filter: { accountTag: $account }) { rows: rumPageloadEventsAdaptiveGroups(${args})${fields} } }
  }`;
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables: { account: ACCOUNT_ID, filter } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { viewer: { accounts: { rows: unknown[] }[] } }; errors?: { message: string }[] | null };
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join("; "));
  const acct = json.data?.viewer.accounts[0];
  if (!acct) throw new Error("account not found for this token");
  return acct.rows;
}

type Row = { count?: number; sum?: { visits?: number } };
const sumVisits = (rows: unknown[]) => (rows as Row[]).reduce((a, r) => a + (r.sum?.visits ?? 0), 0);
const sumViews = (rows: unknown[]) => (rows as Row[]).reduce((a, r) => a + (r.count ?? 0), 0);

async function probe(
  token: string,
  id: string,
  label: string,
  run: () => Promise<{ rows: unknown[]; note?: string }>,
): Promise<Probe> {
  const t0 = Date.now();
  try {
    const { rows, note } = await run();
    return { id, label, ok: true, visits: sumVisits(rows), views: sumViews(rows), detail: note ?? `${rows.length} rows`, ms: Date.now() - t0 };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split(token).join("[token]").slice(0, 300);
    return { id, label, ok: false, visits: null, views: null, detail: msg, ms: Date.now() - t0 };
  }
}

export type Diagnosis = { probes: Probe[]; verdict: string[]; tokenSet: boolean };

export async function diagnoseCloudflare(site: "main" | "shop", start: Date, end: Date): Promise<Diagnosis> {
  const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  if (!token) return { probes: [], verdict: ["CLOUDFLARE_ANALYTICS_TOKEN is not set in this environment."], tokenSet: false };
  const tag = site === "main" ? CF_SITES.web_main : CF_SITES.web_shop;
  const human = filterFor(tag, start, end, "human");
  const all = filterFor(tag, start, end, "all");
  const mid = new Date((start.getTime() + end.getTime()) / 2);

  const TOTAL = "limit: 1, filter: $filter { count sum { visits } }";
  const total = (f: Filter) => async () => ({ rows: await gql(token, TOTAL, f) });

  // The headline asked three times in a row: if the answers differ, Cloudflare is sampling.
  const repeats: Probe[] = [];
  for (let i = 1; i <= 3; i++) repeats.push(await probe(token, `headline${i}`, `Headline, humans only (run ${i})`, total(human)));

  const rest = await Promise.all([
    probe(token, "headlineAll", "Headline, bots included", total(all)),
    probe(token, "paths", "Sum of the by-path breakdown (top 50)", async () => ({
      rows: await gql(token, "limit: 50, filter: $filter, orderBy: [count_DESC] { count sum { visits } dimensions { requestPath } }", human),
    })),
    probe(token, "referrers", "Sum of the by-referrer breakdown (top 30)", async () => ({
      rows: await gql(token, "limit: 30, filter: $filter, orderBy: [sum_visits_DESC] { sum { visits } dimensions { refererHost } }", human),
    })),
    probe(token, "hours", "Sum of 24 hourly answers", async () => ({
      rows: await gql(token, "limit: 100, filter: $filter, orderBy: [datetimeHour_ASC] { count sum { visits } dimensions { datetimeHour } }", human),
    })),
    probe(token, "halves", "Sum of two half-day answers", async () => {
      const a = await gql(token, TOTAL, filterFor(tag, start, mid, "human"));
      const b = await gql(token, TOTAL, filterFor(tag, mid, end, "human"));
      return { rows: [...a, ...b], note: "morning + afternoon" };
    }),
  ]);

  const probes = [...repeats, ...rest];
  const by = Object.fromEntries(probes.map((p) => [p.id, p]));
  const verdict: string[] = [];
  const failed = probes.filter((p) => !p.ok);
  if (failed.length) verdict.push(`${failed.length} of ${probes.length} questions failed, so the picture is partial (see the detail column).`);

  const heads = repeats.filter((p) => p.ok).map((p) => p.visits as number);
  if (heads.length >= 2 && new Set(heads).size > 1) {
    verdict.push(`Asking for the same headline three times gave ${heads.join(", ")}: Cloudflare is sampling, so a single answer is an estimate.`);
  } else if (heads.length >= 2) {
    verdict.push(`The headline was the same on every repeat (${heads[0]}), so sampling between repeats is not the cause.`);
  }
  const head = heads[0];
  const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) <= Math.max(2, b * 0.1);
  if (head !== undefined) {
    for (const [id, name] of [["paths", "by-path"], ["hours", "hourly"], ["halves", "half-day"]] as const) {
      const p = by[id];
      if (p?.ok && !near(p.visits, head)) verdict.push(`The ${name} answers add up to ${p.visits} against a headline of ${head}: the breakdown and the headline disagree inside Cloudflare itself.`);
    }
    const a = by.headlineAll;
    if (a?.ok && a.visits !== null && a.visits > head * 1.5 + 2) verdict.push(`Counting bots too gives ${a.visits}; the dashboard rightly excludes them (${head}).`);
  }
  if (!verdict.length) verdict.push("All answers agree within 10 percent for this day.");
  return { probes, verdict, tokenSet: true };
}
