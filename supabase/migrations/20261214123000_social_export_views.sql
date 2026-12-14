-- Two read-only views for "download a CSV of all social platforms" (Claude runs select * via the Supabase connector).
-- security_invoker: they obey the tables' RLS (service role only), and anon/authenticated get no access.

create or replace view public.social_posts_export with (security_invoker = true) as
with p as (
  select day, source, dimension as post_id, metric, value
  from public.metrics_daily
  where source in ('instagram', 'tiktok', 'pinterest') and dimension <> '' and metric like 'post\_%'
)
select
  p.day as figures_for_day,
  p.source as platform,
  p.post_id,
  coalesce(ig.posted_on, tt.posted_on, pin.posted_on) as posted_on,
  coalesce(ig.title, tt.title, pin.title) as title,
  case p.source
    when 'instagram' then 'https://www.instagram.com/p/' || p.post_id || '/'
    when 'tiktok' then coalesce(tt.share_url, 'https://www.tiktok.com/@mezcalomano/video/' || p.post_id)
    else 'https://www.pinterest.com/pin/' || p.post_id || '/'
  end as link,
  max(value) filter (where metric = 'post_views') as views_or_impressions,
  max(value) filter (where metric = 'post_reach') as reached,
  max(value) filter (where metric = 'post_likes') as likes_or_saves,
  max(value) filter (where metric = 'post_comments') as comments_or_pin_clicks,
  max(value) filter (where metric = 'post_shares') as shares_or_outbound_clicks,
  max(value) filter (where metric = 'post_saves') as tiktok_saves,
  max(value) filter (where metric = 'post_avg_watch') as avg_watch_seconds,
  max(value) filter (where metric = 'post_full_watch_rate') as watched_to_end,
  max(value) filter (where metric = 'post_duration') as duration_seconds,
  max(value) filter (where metric = 'post_new_followers') as new_followers,
  max(value) filter (where metric = 'post_profile_views') as profile_visits,
  max(value) filter (where metric = 'post_website_clicks') as website_clicks
from p
left join public.instagram_posts ig on p.source = 'instagram' and ig.shortcode = p.post_id
left join public.tiktok_videos tt on p.source = 'tiktok' and tt.id = p.post_id
left join public.pinterest_pins pin on p.source = 'pinterest' and pin.id = p.post_id
group by 1, 2, 3, 4, 5, 6;

create or replace view public.social_accounts_export with (security_invoker = true) as
select day as figures_for_day, source as platform, metric, value
from public.metrics_daily
where source in ('instagram', 'tiktok', 'pinterest', 'pinterest_daily')
  and dimension = ''
  and metric not in ('token_days_left', 'daily_days_saved', 'source_note');

revoke all on public.social_posts_export, public.social_accounts_export from anon, authenticated;
