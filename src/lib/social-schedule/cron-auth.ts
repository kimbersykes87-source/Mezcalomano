import { serviceClient } from "@/lib/metrics/store";

/** True for the Bearer token pg_cron sends (admin_tokens "weekly_trigger") or CRON_SECRET. */
export async function cronAuthorised(header: string | null): Promise<boolean> {
  const given = header?.replace(/^Bearer\s+/i, "").trim();
  if (!given) return false;
  const cron = process.env.CRON_SECRET?.trim();
  if (cron && given === cron) return true;
  const { data } = await serviceClient().from("admin_tokens").select("token").eq("provider", "weekly_trigger").maybeSingle();
  return Boolean(data?.token) && data!.token === given;
}
