# Changelog

All notable changes to the Mezcalómano marketing site project.

## [2026-12-30] Pinterest: ready for Standard access

### Fixed
- Connect Pinterest now also asks for `boards:write`, which Create Pin needs. Reconnect once after this is live.

### Added
- admin /pinterest-test: sends a planned image pin to Pinterest's sandbox (visible only to us), for the demo video
  Pinterest wants with the Standard access request. The live connection and the schedule are not touched.

## [2026-12-21] /schedule: stills instead of videos, media on R2

### Changed
- /schedule shows a small still for each file and loads a video only when it is opened. Before, every visit fetched
  dozens of full videos, which put the Supabase organization over its free cached egress quota.

### Added
- `scripts/social-schedule/media-to-r2.mjs`: moves scheduled posts' media from Supabase Storage to
  media.mezcalomano.com, makes the stills and repoints the rows. `--clean` lists or deletes unused Supabase files.

## [2026-12-14] Admin Social: Pinterest

### Added
- **Pinterest panel on admin /social**: followers, monthly views, Pins and boards; impressions, saves, Pin clicks and
  outbound clicks for the chosen period with daily charts; a tile per Pin (last 90 days) sorted by impressions.
- Nightly source `pinterest` in /api/cron/daily (`src/lib/metrics/pinterest.ts`), Pinterest API v5, Trial access.
  Account figures and per Pin figures are saved under `pinterest`; account totals per UTC day under `pinterest_daily`
  (the last 30 days are re-read each night because Pinterest settles figures late). Table `pinterest_pins` (migration
  20261214090000) holds Pin titles, dates and image links.
- `/api/pinterest/connect` and `/api/pinterest/callback`: one-time approval by the Mezcalómano Pinterest business account.
  The refresh token rotates on every refresh (60 day window), so the job saves the new one each night.
- Vercel env vars: `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET` (optional `PINTEREST_EXPECTED_USERNAME`).

## [2026-12-08] Social review: Send feedback button

### Changed
- The feedback email no longer goes out by itself on the last decision. It fired while Siona was still typing (round
  TikTok 2026-12-03 v02: 1 of her 5 comments on the last video made it in). Now a **Send feedback** button unlocks once
  every video is decided and sends the brief as it stands at that moment; Send again stays for later changes. API: action
  `send` is the first email (refused until every video is decided, and only once), `resend` is Send again.

## [2026-12-05] Social review (admin)

### Added
- **admin.mezcalomano.com/social-review**: Kimber and Siona review each round of social videos. Pick your name (cookie
  `mm_reviewer`, the admin login stays shared), watch the TikTok or clean version, comment at a timecode, beat, caption,
  hashtags or voiceover, edit and tick comments done, then Approve or Needs changes. Either approval is enough unless the
  other marks Needs changes. When every video is decided the feedback is emailed once to `SOCIAL_REVIEW_EMAIL_TO` as a
  brief to paste into Claude Code; Copy as Claude brief and Send again on the page.
- Tables `social_review_rounds`, `social_review_videos`, `social_review_comments` (migration `20261205112630_social_review.sql`).
- `npm run review:upload`: uploads a finals folder (videos, clean twins, beat stills) to R2 under media.mezcalomano.com and adds the round.
- Apps Script sender: Script property `ALLOWED_EXTRA_TO` allows recipients outside mezcalomano.com.

## [2026-11-11] - Giveaway reveal page (test mode)

### Added

- **giveaway.mezcalomano.com** (host routed by `src/proxy.ts`, noindex; `/giveaway` 404s on the main site): type the entry email, a draw video plays from `media.mezcalomano.com` (R2 bucket `mezcalomano-giveaway`, 40 videos, 40 end stills, poster), the result shows below. Reduced motion skips straight to the still. Start over resets everything; nothing is stored.
- `POST /api/giveaway/lookup`: Turnstile plus a per-IP limit; returns only the asking address's own result. Test addresses in `GIVEAWAY_TEST_EMAILS` (`email:win,email:lose`) get that result at any date and never touch Shopify. Real addresses get "not yet" until `GIVEAWAY_RESULTS_AT` (default 2026-12-07 05:00 UTC), then Shopify customer tags decide: `giveaway-mezcal-culture` entered, `giveaway-winner` won.
- `src/lib/giveaway/agave-card-for-email.ts`: FNV-1a over the trimmed lowercased email, mod 40, FROZEN list. Do not reorder.
- All result lines are DRAFT placeholders, marked on the page, until Siona writes them.
- Also served at mezcalomano.com/giveaway (unlinked, noindex) so it can be tested before the subdomain exists. Kimber's test pair (Siona wins, Kimber does not) is built in as SHA-256 hashes and skips Turnstile; set `GIVEAWAY_TEST_EMAILS=off` to switch testing off before 2026-12-07.

## [2026-10-28] - Analytics, phases 4 to 6 (TikTok, admin site, weekly email)

### Added

- **Admin dashboard** at admin.mezcalomano.com (host routed by `src/proxy.ts`, noindex): headline tiles with change vs the previous period, visits chart, shop funnel, top pages, referrers, countries, products, clicks, Instagram and TikTok figures, data health. Public pages moved into a `(site)` route group so the admin has no public header or footer.
- **Login**: one account, scrypt password hash, signed 30 day cookie, Turnstile, lockout after 10 failures an hour. Migration `20261028233000_admin_login_and_tiktok.sql`.
- **Weekly email**: Monday 08:00 London to hola@, sent through an Apps Script web app; pg_cron schedule in migration `20261028233500_weekly_email_schedule.sql`.
- **TikTok**: `/api/tiktok/connect` and `/callback`, nightly source `tiktok` (followers, following, likes, videos, recent video views).
- List sizes and follower counts show a plain difference ("+14") instead of a percentage.

### Needs

- Vercel env vars: `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET`, `WEEKLY_EMAIL_URL`, `WEEKLY_EMAIL_TOKEN`, `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.
- Apps Script deployment as hola@; apply the weekly email schedule migration after the site is deployed.

## [2026-10-28] - Analytics, phase 3 (Instagram)

### Added

- **`/api/instagram/connect`** and **`/api/instagram/callback`**: one-time connection of @mezcalomano through "Instagram API with Instagram Login" (no Facebook Page needed). Only the expected account is saved; the 60 day token goes to Supabase `admin_tokens` and is never shown or logged.
- Nightly job source **`instagram`**: followers, following, posts, reach, views, profile views, accounts engaged, interactions, website clicks, link taps, new followers and unfollows (each metric fetched on its own; unavailable ones are noted in a `source_note` row), plus `token_days_left`. The token is refreshed once a week.
- Migration `20261028230000_create_admin_tokens.sql`.

### Needs

- Meta developer app with the Instagram product, redirect URL `https://mezcalomano.com/api/instagram/callback`, @mezcalomano added as an Instagram tester.
- Vercel env vars `INSTAGRAM_APP_ID` (config) and `INSTAGRAM_APP_SECRET` (Sensitive).

## [2026-10-28] - Analytics, phase 2 (nightly job)

### Added

- **`GET /api/cron/daily`**: collects yesterday (London time) from Cloudflare Web Analytics (both sites), Shopify (sales by SKU and country, session funnel, referrers), the Shopify email list, contact messages and outbound clicks, and saves it to Supabase `metrics_daily`. Each source runs separately and logs to `metrics_runs`. Protected by `CRON_SECRET`. Manual rerun: `?day=YYYY-MM-DD&sources=shop,email`.
- **`vercel.json`**: Vercel Cron runs the job daily at 00:30 UTC (after London midnight all year).
- `src/lib/metrics/` (time, store, cloudflare, shopify, local) and `shopifyAdminQuery` in `src/lib/shopify-subscribe.ts`.
- Migration `20261028210000_create_metrics_daily.sql` (applied 28 Oct 2026).

### Needs

- Vercel env vars `CRON_SECRET` (Sensitive) and `CLOUDFLARE_ANALYTICS_TOKEN` (Sensitive, Cloudflare API token with Account Analytics Read).
- Shopify app `Mezcalomano_website_mail_list`: add scopes `read_orders` and `read_reports`, and protected customer data access (Level 2), then approve the update in the store.

## [2026-10-28] - Analytics, phase 1 (admin dashboard)

### Added

- **`SiteAnalytics`** (`src/components/SiteAnalytics.tsx`, in the root layout): loads the Cloudflare Web Analytics beacon (cookieless page views) when `NEXT_PUBLIC_CF_BEACON_TOKEN` is set, and sends a beacon to `/api/track` for every click on a link that leaves the site.
- **`POST /api/track`**: saves outbound clicks to the Supabase `events` table (page, link, host, species, link group, country, phone or desktop; no IP, no cookies). Skips obvious bots. Always answers 204.
- Producer links on species cards carry `data-track-species` and `data-track-group` (`us` or `more`), so the dashboard can report clicks by species and shop.
- Migration `supabase/migrations/20261028200000_create_events.sql` (RLS on, no policies; service role only).

### Status

- Nothing is counted until the migration is applied and `NEXT_PUBLIC_CF_BEACON_TOKEN` is set in Vercel (Production only) and the site is redeployed. Until then the code is inert.
- Plan: Claude Docs "Mezcalómano Admin Dashboard Plan".

## [2026-10-28] - Mailing list moves from Klaviyo to Shopify

### Added

- **`MailingListForm`** on the About page with a consent line and a link to the store privacy policy; Turnstile protected.
- **`POST /api/subscribe`**: subscribes the email in Shopify (customer with email marketing consent) and writes a backup row to the shared Google Sheet `Mailing_List_Backup` via Apps Script (`docs/apps-script/mailing_list_backup.gs`).
- Env vars `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` (Dev Dashboard app, 24 hour tokens fetched and cached by the code), `SHOPIFY_API_VERSION` (optional), `MAILING_LIST_SHEET_URL`, `MAILING_LIST_SHEET_TOKEN` (see `.env.local.example`).

### Status

- Merged to `main` and live 28 Oct 2026 (88417e7). Tested end to end on production. Shopify sender email hola@mezcalomano.com is authenticated.
- To test on a Vercel preview, the preview hostname must be added to the Turnstile widget in Cloudflare (see `CONNECTIONS.md`).

### Removed

- Klaviyo: the `klaviyo.js` script in `layout.tsx`, the embed div on the About page and its CSS overrides. No subscribers had been collected.

---

## [2026-10-24] - Repo cleanup: remove legacy Cloudflare Pages files, new CI

### Removed

- `_redirects` and `public/_redirects` (Cloudflare Pages format; redirects live in `next.config.ts`).
- `config/wrangler.toml`, `scripts/build-cloudflare-like.sh`, `docs/deploy/cloudflare-pages.md` (old Astro/Cloudflare Pages deploy).
- `assets.zip` (unused 4 MB archive; the same files are in `assets/` and `public/assets/`).

### Changed

- `.github/workflows/ci.yml`: replaced the Astro check and `dist/` upload with Node 22 `npm ci`, `npm run lint`, `npm run build`. No secrets needed.

### Notes

- The site is hosted only on Vercel. Cloudflare holds the domain registration, DNS and Turnstile.

---

## [2026-07-26] - Contact form delivery (Turnstile, Supabase, Apps Script)

### Added

- **`public.contacts`** table (migration `20260726143813_create_contacts.sql`) — stores every submission; RLS on, service-role writes only.
- Contact API handoff to **Google Apps Script** (`APPS_SCRIPT_URL` + `APPS_SCRIPT_TOKEN`); sets `emailed=true` when the mailer returns `ok:true`.

### Changed

- **`src/app/api/contact/route.ts`** — full delivery path: fail-fast env check → Turnstile `siteverify` (no `remoteip`) → validate → insert → email; returns `{ ok: true }` / `{ ok: false, error }`.
- **`src/components/ContactForm.tsx`** — Turnstile callback token, sending state, success copy, preserve fields + `turnstile.reset()` on error.
- **`src/app/contact/page.tsx`** — final copy (“Get in touch” + support lines); centered mobile/desktop layout.
- **Env names** — `TURNSTILE_SECRET` (replaces `TURNSTILE_SECRET_KEY`); document Apps Script + service-role requirements for Vercel.

### Notes

- Redeploy after changing Vercel Turnstile / contact secrets. Site key and secret must be a matching pair from the same widget.

---

## [2026-04-05] - Map page: toolbar layout, centered state detail, spacing

### Changed

- **`src/app/map/page.tsx`** — Filter toolbar uses the same **1fr | center | 1fr** grid idea as the header (`.map-toolbar-content` / `.map-toolbar-center` in **`components.css`**) with a fixed middle track so directory-width comboboxes do not collapse; **below `sm`**, mezcal + state filters are **side by side**; **`gap-2.5`** on the page column between toolbar and **`<main>`** so space is not painted over by the **absolute** map container.
- **State detail UI** — Replaced MapLibre **anchored popup** with a **fixed, centered dialog** (backdrop dims the map); Escape, backdrop click, and close button; body scroll locked while open; **`sm+`** still **easeTo** state centroid for context.
- **`src/styles/global.css`** — **`.map-state-detail-*`** dialog styles; removed unused MapLibre popup chrome rules; kept **`.mezcal-map-popup-*`** for inner HTML frame (title, list, links).

### Notes

- Docs: **README**, **CONNECTIONS**, **QUICK_REFERENCE** — in-app map URL is **`/map`** on mezcalomano.com (not only an external subdomain).

---

## [2026-04-05] - Directory matrix cards on Supabase (WebP)

### Added

- **`supabase/migrations/009_species_cards_storage_bucket.sql`** — public storage bucket **`species-cards`** for species card images; public read policy on **`storage.objects`**.
- **`npm run upload:species-cards-webp`** — `scripts/upload-species-cards-webp.mjs`: PNG → WebP (alpha preserved), upload, **`species.image_url`** update, **`index.json`** rewritten with public object URLs.

### Changed

- **`public/assets/matrix/cards/index.json`** — **`image_800` / `image_400`** now point at Supabase Storage **`.webp`** objects (directory + server OG resolution).

### Notes

- Re-run **`sync:agave-matrix`** when PNGs change, then **`upload:species-cards-webp`** to refresh Storage and **`index.json`**.

---

## [2026-04-05] - Site-wide SEO, agents, dynamic sitemap, UI polish

### Added

- **`npm run build:hero-webp`** — `scripts/build-hero-webp.mjs` writes `.webp` next to home/about hero PNGs; **`Hero.tsx`** uses `<picture>` with **`image/webp`** sources and PNG fallbacks. Dev dependency **`sharp`**.
- **`src/lib/site-seo.ts`** — Shared canonical URL, meta descriptions, Discovery Deck / shop product URL, OG paths for metadata and structured data.
- **`src/app/sitemap.ts`** — Next.js App Router sitemap: static routes (`/`, `/about`, `/contact`, `/directory`, `/map`) plus every **`/directory/[slug]`** from Supabase (`slug` + `common_name` → **`speciesDirectorySlug`**), aligned with in-app links.
- **`src/lib/species-list-server.ts`** — Server-only species slug list for the sitemap; degrades to static routes if env or query fails.
- **`src/components/JsonLd.tsx`** — Injects `application/ld+json` scripts.
- **Root JSON-LD** (`@graph`): **Organization**, **WebSite**, **Product** (Discovery Deck → Shopify product URL; no `offers` until price is maintained in code).
- **Species detail** — **BreadcrumbList** JSON-LD (Home → Directory → species).
- **`public/llms.txt`** — Short factual summary for AI tools: site purpose, shop vs marketing domain, key URLs, data-source caveat.

### Changed

- **Global and page metadata** — Root layout, home, directory layout, about, and contact descriptions/titles emphasize the **Discovery Deck** (gift / self), **mezcal-curious** audience, and **agave directory** as education (see `layout.tsx`, `page.tsx`, `directory/layout.tsx`, `about/page.tsx`, `contact/page.tsx`).
- **Home and About heroes** — Visible **subtitle** copy and non-empty hero **alt** text for accessibility and crawlers.
- **Directory / map / cards** — Ongoing UI and interaction tweaks (`DirectoryClient`, `SpeciesDetailClient`, `SpeciesCard`, `KeyCard`, `SwipeableCardStack`, `map/page.tsx`, `components.css`, `global.css`).

### Removed

- **`public/sitemap.xml`** — Replaced by dynamic **`src/app/sitemap.ts`** so species URLs stay in sync with the database.

### Notes

- **Vercel / production:** `sitemap.xml` is generated at request time; **Supabase env vars** must remain set so species URLs appear in the sitemap on the live site.
- After deploy: submit **`https://mezcalomano.com/sitemap.xml`** in Google Search Console; validate structured data with [Rich Results Test](https://search.google.com/test/rich-results).
- **Sitemap resilience:** `species-list-server` and `sitemap.ts` wrap Supabase / aggregation in try/catch and skip empty slug segments so `/sitemap.xml` falls back to static URLs instead of erroring if the query throws.
- **Hero WebP:** When hero PNGs change, run **`npm run build:hero-webp`** and commit the new **`.webp`** files so production serves the smaller format.

---

## [2026-04-01] - Directory SEO, slug links, docs, data hygiene

### Added

- **`docs/AGENT_HANDOFF.md`** — Handbook for agents/maintainers: where secrets live (never in Git), CSV vs migrations vs images, verification, file map.
- Server **`generateMetadata`** and Open Graph / Twitter on **`/directory/[slug]`** (`page.tsx` + `species-detail-server` + `matrix-card-urls-server`).
- **`SpeciesDetailClient.tsx`** — client-only detail UI; map popups use **`speciesDirectorySlug`** for directory URLs.

### Changed

- **`COMMON_NAME_ALIASES`** trimmed in **`matrix-card-urls.ts`** (legacy spellings only); **`common_name`** lookups use **`.trim()`**.
- **`SpeciesCard`** permalinks prefer DB **`slug`** via **`speciesDirectorySlug`** (`src/lib/slug.ts`).
- **CSV**: producer/link alignment fixes; **La Medida** restored on **Mexicano** in Website + Directory CSVs.
- **Documentation:** README, CONNECTIONS, QUICK_REFERENCE, PROJECT_OVERVIEW, **vercel.md**, **SETUP_CHECKLIST** updated for Supabase env on Vercel and agent workflow.

### Notes

- Hosted DB content updates require **`npm run seed:species`** (or manual SQL); git push only updates the Next.js app on Vercel.

---

## [2026-02-17] - Directory and map integration, cleanup

### Added

- Directory: Supabase client, Species types, slug and map-utils; swipeable cards (SwipeableCardStack, SpeciesCard, KeyCard, SearchOverlay)
- Directory route: `/directory` (Supabase + search) and `/directory/[slug]` (species detail)
- Map: Full MapLibre Mexico state map with species/state filters and popups linking to directory
- Tailwind v4 for directory and map pages only
- Nav: DIRECTORY and MAP in Header and MobileNav
- Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (see README and .env.example)
- GeoJSON: `public/geo/mexico-states.geojson` for map

### Removed

- Old directory grid: `DirectoryContent.tsx`, `MatrixCard.tsx`, `MatrixDrawer.tsx` (replaced by Supabase + swipeable directory)

### Changed

- Directory page now fetches from Supabase and renders swipeable cards; no matrix.json in app
- Map page replaced placeholder with full MapLibre map
- Docs: PROJECT_OVERVIEW, MATRIX_CARDS_PIPELINE, README updated (directory uses Supabase; matrix pipeline for assets only)

---

## [2026-02-17] - Migration to Next.js

### Added

- Next.js 16 (App Router) with TypeScript
- Vercel deployment; docs for setup, domain, and Cloudflare DNS
- React components: Header, Footer, MobileNav, Hero, ContactForm, MatrixCard, MatrixDrawer, DirectoryContent
- App Router pages: Home, About, Directory, Contact, Map
- API route: `src/app/api/contact/route.ts` (Turnstile verification, validation)
- Redirects in `next.config.ts`: `/buy`, `/shop` → Shopify; `/matrix` → `/directory`
- ESLint config (eslint.config.mjs) and Next.js-compatible lint script
- Documentation: CONNECTIONS.md, QUICK_REFERENCE.md, PROJECT_OVERVIEW.md, deploy guides (Vercel, domain + Cloudflare), SETUP_CHECKLIST.md, DOMAIN_CLOUDFLARE_VERCEL.md

### Changed

- **Framework**: Astro → Next.js 16 (App Router)
- **Hosting**: Cloudflare Pages → Vercel
- **Domain/DNS**: Domain still on Cloudflare; DNS records point to Vercel
- **Env vars**: `PUBLIC_TURNSTILE_SITE_KEY` → `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; use `process.env` instead of `import.meta.env`
- **Redirects**: From `public/_redirects` to `next.config.ts`
- **Matrix page**: Route renamed to Directory (`/directory`); `/matrix` redirects to `/directory`
- README, CONNECTIONS, QUICK_REFERENCE, PROJECT_OVERVIEW updated for Next.js and Vercel
- Cloudflare Pages deploy doc marked as legacy; Vercel set as current deployment target

### Removed

- Astro: astro.config.mjs, all .astro pages and components, Astro dependencies
- Cloudflare Pages adapter and wrangler-based deployment
- `public/_routes.json` (Cloudflare-specific)
- `src/pages/` (Astro) and `src/layouts/`

### Fixed

- CSS: Replaced Astro `:global(.btn)` with `.page-hero__content .btn` for Next.js compatibility

---

## [2026-01-26] - Production Launch (Astro)

### Added

- Full-bleed hero images with gradient overlay on all pages
- Social media links (Instagram, TikTok) in footer
- Shop button with border styling in header and mobile nav
- External shop links (shop.mezcalomano.com) for all buy CTAs
- Comprehensive project documentation
- Node.js version pinning (22.16.0)
- GitHub Actions CI workflow
- Local Cloudflare-like build simulation script

### Changed

- Updated logo to use `mezcalomano_lockup_stacked_dark.svg`
- Fixed all icon import paths (burger, close, social icons)
- Updated favicon priority to use `app_icon_512.png`
- Hero sections now use full-screen background images
- Shop button styled with solid border for emphasis
- All "Buy Now" buttons link to shop.mezcalomano.com

### Fixed

- Resolved null byte error in Vite path resolution (removed incorrect `client:load` directives)
- Fixed "Unexpected default" esbuild error
- Corrected all asset import paths
- Fixed mobile navigation close icon
- Fixed matrix drawer close icon

### Documentation

- Created docs/PROJECT_OVERVIEW.md
- Updated README.md, CONNECTIONS.md, QUICK_REFERENCE.md
- Updated docs/deploy/cloudflare-pages.md
- Updated docs/troubleshooting/astro-client-directives.md

---

## [2026-01-15] - Initial Setup (Astro)

### Added

- Astro project with Cloudflare Pages adapter
- Base layout with header and footer
- 5 pages: Home, About, Matrix, Map, Contact
- Matrix species browser with search and filtering
- Contact form with Turnstile placeholder
- Mobile navigation overlay
- Matrix card drawer for species details
- Global CSS with brand colors and typography
- Component-specific styles
- Matrix card image pipeline script

### Configuration

- Cloudflare Pages deployment setup
- Shopify redirects (`/buy`, `/shop`)
- TypeScript configuration
- Build scripts and dependencies

---

For current technical details, see:

- [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md)
- [CONNECTIONS.md](../CONNECTIONS.md)
- [README.md](../README.md)
