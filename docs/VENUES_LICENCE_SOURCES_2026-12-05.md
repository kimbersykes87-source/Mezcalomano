# Venues licence sources, second pass (5 Dec 2026)

Follows `VENUES_LICENCE_SOURCES_2026-12-01` (Project doc) and the brief `VENUES_LICENCE_DATA_PROMPT_2026-12-01`. Since 3 Dec,
places in states with no licence list publish on their own website's evidence (tier `website_only`). This pass adds licence
evidence where it can (tier `licence`, which also gives the nightly run a licence-lapse signal). Nothing here writes to Supabase.

Counts only: this repository is public, so per-place results, licence numbers and licensee names stay in `.cache/venues`
and in the private notes. Acceptance rule as before: free, public, current within 6 months, premises address, reuse allowed,
no login, no CAPTCHA, no scraping a search form that forbids it.

## How it was run

1. Read-only export of the 298 live US places with no licence (`venues`, status published, `licence_number` null) to
   `.cache/venues/live/unlinked.json`. The brief counted 101 in licence states; the live table has 142 (CA 49, IL 17, CO 17,
   TX 15, NY 14, FL 10, MO 6, WI 4, OK 3, MD 3, WA 2, DC 1, OR 1) and 156 in states with no list.
2. `licences_ingest.mjs` refreshed all lists (`--raw` keeps the unfiltered rows for the reasons step);
   `geocode_licences.mjs --zips-from` geocoded only licences in the ZIP codes of unlinked places.
3. `match_live.mjs` links each place and gives a reason for every miss (rules in `lib/licence_link.mjs`, tests in
   `test/licence_link.test.mjs`). A link needs the website domain, the name within 100 m, or the same street address under a
   name that agrees. Changes from the first pass: names compared without apostrophes, spacing or plurals ("Don's Liquors" =
   "DONS LIQUORS"); one shared word is no longer enough at a shared address ("Beverage Shoppe" is not "Barrel Shoppe");
   grocery-looking stores the prefilter drops ("Wally's Market") can still link, since the place itself is verified.

## Part 1: states already covered

| State | Unlinked live | Now link | Reasons for the rest |
|---|---|---|---|
| CA | 49 | 10 | name or address mismatch 24, not on list 12, other licence type 1 (importer), venue type mismatch 1, beer and wine only 1 |
| CO | 17 | 1 | name or address mismatch 9, lapsed or pending 5 (see risk 1), not on list 2 |
| DC | 1 | 0 | not on list 1 |
| FL | 10 | 0 | source blocked (DBPR file now behind a Cloudflare bot challenge, see risk 2) |
| IL | 17 | 0 | outside coverage 13 (suburbs; the list is Chicago only), not on list 2, mismatch 2 |
| MD | 3 | 0 | outside coverage 3 (Anne Arundel, Prince George's) |
| MO | 6 | 1 | venue type mismatch 2 (shop holds a by-the-drink licence), not on list 2, other type 1 |
| NY | 14 | 2 | name or address mismatch 10, other licence type 1 (wholesale), not on list 1 |
| OK | 3 | 2 | not on list 1 |
| OR | 1 | 0 | mismatch 1 (a different bar's licence at the address) |
| TX | 15 | 3 | not on list 7, mismatch 5 |
| WA | 2 | 0 | not on list 1, mismatch 1 |
| WI | 4 | 0 | outside coverage 4 (the list is Milwaukee only) |
| **Total** | **142** | **19** | |

Reason meanings: name or address mismatch = a licence at or near the place under another name (often a new business at an
old licence, or a shared building), or the name listed at another address; not on list = nothing under that name or address,
type filters aside; other licence type, beer and wine only, lapsed = found in the raw list under a type or state we drop;
venue type mismatch = the place's own name and address, but an off-sale licence for a bar or a by-the-drink one for a shop.

Hand checks (name, address, website): every link was read, CA 10, NY 2, TX 3, OK 2, CO 1, MO 1. All agree. Two CA stores link
where the licence still carries an older trading name on the same name stem (a store called "...Liquor" on a "...Market"
licence); both are the only type 21 licence at the address and look like renamed shops.

## Part 2: new sources for the states with none

| State | Source | URL | Format | Update | Terms | Types kept | Licences | Venues linked | Status |
|---|---|---|---|---|---|---|---|---|---|
| GA | DOR Active Alcohol Licenses | dor.georgia.gov/active-alcohol-licenses | XLSX | quarterly (Nov 2026) | public report, no restrictions stated | Retail with liquor (store), Consumption on Premises with liquor | 9,698 | 2 of 26 (+19 address only) | done |
| NE | LCC Active License Roster | lcc.nebraska.gov/licensing-sdl/active-license-roster | XLSX | weekly (4 Dec) | public, none stated | D (store), C, I | 4,167 | 1 of 1 | done |
| KY | Louisville Metro ABC State Licenses (state ABC data, Jefferson County) | services1.arcgis.com/79kfd2K6fskCAkyg/.../ABC_State_ActiveLicenses | ArcGIS | weekly | Louisville custom terms page (script rendered, wording not read) | Quota retail package (store), quota and NQ1 to NQ3 retail drink | 1,350 | 1 of 2 | partial (Louisville) |
| MA | Boston Licensing Board Liquor Licenses | data.boston.gov/dataset/liquor-licenses | CSV | weekly (2 Dec) | PDDL | Retail All Alc. (store), all-alcohol common victualler, innholder, general on-premises | 990 | 2 of 35 | partial (Boston) |
| MN | Minneapolis On and Off Sale Liquor | services.arcgis.com/afSMGVsC7QlRK1kZ/... | ArcGIS | monthly (28 Nov) | copyright waived | BLLiqOff (store), BLLiquor | 384 | 2 of 5 | partial (Minneapolis) |
| NV | City of Las Vegas business licences (LIVE_CLV_BUS) | services1.arcgis.com/F1v0ufATbBQScMtY/.../LIVE_CLV_BUS/FeatureServer/3 | ArcGIS | daily | public, no-warranty disclaimer | L15 package (store), L16 full on-premises | 529 | 0 of 5 | partial (Las Vegas city) |
| NJ | ABC Retail License Report | njoag.gov (monthly RETAIL-LICENSE-REPORT xlsx) | XLSX | monthly (Nov 2026) | public record, none stated | Plenary distribution (store), plenary consumption, hotel | not loaded | not run | adapter ready, manual download |
| PA | PLCB+ License Search Data Export | plcbplus.pa.gov/pub/LicenseExport.aspx | CSV | live | none stated; robots.txt disallows scripts | Restaurant, hotel, airport, public venue liquor (control state) | not loaded | not run | adapter ready, manual download |
| MI | MLCC Master License List | michigan.gov/lara (Master-License-List.xlsx) | XLSX | weekly (4 Dec) | none seen | SDD (store), Class C, B-Hotel | not loaded | not run | adapter ready, manual download |
| AZ | none | DLLC site behind a Cloudflare challenge; Tucson layer stale (Oct 2024) | | | | | | | no source |
| TN | none | TABC: records request only; Nashville list is beer permits only | | | | | | | no source |
| LA | none | ATC behind Cloudflare; New Orleans data last updated Aug 2025 | | | | | | | no source |
| IN | none | ATC Tableau export (Cloudflare blocked); paid bulk file ($150 plus $10 per 1,000) | | | | | | | no source |
| RI | none | licences are municipal; Providence data from 2021; DBR reporting form on request | | | | | | | no source |
| HI | Honolulu Liquor Commission list | honolulu.gov/liq/dashboard | CSV | monthly | public posting | cannot tell spirits from beer and wine (no class column) | | | no source |
| KY (rest) | none | KY ABC portal export returns a server error | | | | | | | |
| AL | none | ABC Board: no list; records request | | | | | | | no source (control state, private licensees exist) |
| NC | none | NC ABC permit search behind Cloudflare; records request | | | | | | | no source (control state: ABC board stores only) |
| UT | none | DABS site behind Cloudflare | | | | | | | no source (control state) |
| ID | none | ISP ABC reporting app refused connections; records request | | | | | | | no source (control state) |
| NM | none | RLD lookup only (Salesforce search); Albuquerque file has no liquor field | | | | | | | no source |
| AR | none | DFA lookup behind a firewall; monthly change PDFs only | | | | | | | no source |
| KS | none | KDOR active licensee lookup refused connections | | | | | | | no source |
| DE | none | OABCC: full list "upon request"; paid master list behind a login | | | | | | | no source |

Places in the new partial states that stay unlinked: MA 32 outside Boston plus 1 mismatch; MN 3 outside Minneapolis;
NV 3 outside the city (Reno, North Las Vegas) and 2 in unincorporated Clark County (the Strip, N Nellis Blvd), which the
city list does not cover; KY 1 listed at another address; GA 2 mismatch and 3 not on list.

Control states: PA, UT, NC, ID and AL sell packaged spirits in state or board stores, which are not licensees; only bars and
restaurants (and in AL, private package stores) can link. MI is a wholesale control state; SDD holders are private shops.

Manual downloads (NJ, PA, MI): the files are free and public, but the hosts refuse scripts (bot filter, or robots.txt for PA),
so the ingest never fetches them. Download them in a browser into `.cache/venues/licences/manual/` as `NJ.xlsx`, `PA.csv`
and `MI.xlsx`, then run `node scripts/venues/licences_ingest.mjs NJ PA MI`. NJ 26 and PA 7 and MI 4 places are waiting.

## Read-only count: live places that would move to the licence tier

| State | Now link | Also if Kimber accepts |
|---|---|---|
| CA | 10 | 1 venue type mismatch |
| NY | 2 | 5 places stored as NJ that are in Manhattan (region fix) |
| TX | 3 | |
| OK | 2 | |
| CO | 1 | |
| MO | 1 | 2 venue type mismatch |
| GA | 2 | 19 address only (one liquor licence at the exact address; the list has legal names only) |
| KY | 1 | |
| MA | 2 | |
| MN | 2 | |
| NE | 1 | |
| **Total** | **27** | **27 more** |

After the NJ, PA and MI downloads there will be more; those states are not counted yet.

## Risks found on the way

1. Colorado: 4,639 of the 20,539 rows on the "active" list (22%) carry an expiry date already passed, almost all Jul to Dec
   2026: renewals in progress. The adapter drops them (5 unlinked places are among them). For linked places the nightly hides
   on `licence_expires_on < today`, and nothing refreshes that date from the lists. 13 live places expire within 60 days
   (CO 5, the first on 13 Dec; TX 3, CT 2, IL, NY, OK 1 each). Needs a refresh step and a renewal grace rule before then.
2. Florida: the DBPR extract now returns a Cloudflare bot challenge, so FL cannot refresh and its lapse signal goes stale.
3. Seven live places stored with region NJ are in Manhattan; their region needs correcting (5 then link to NY licences).

## Gap states (second look, 5 Dec 2026)

Research on the states where live places were still unlinked, read only, one request a second, MezcalomanoBot.

| State | Source | Verdict |
|---|---|---|
| WI | Department of Revenue retail licence search (JSON behind revenue.wi.gov search page), statewide | added (Milwaukee stays on the city list) |
| AZ | City of Phoenix liquor map service (maps.phoenix.gov LIQUOR_RACMap, hourly), Phoenix only | added; looks incomplete (Dahlia, Upstairs at Flint absent) |
| FL | DBPR retail extract, Cloudflare check for scripts | a copy saved by hand as manual/FL.csv now wins |
| IN | ATC permit database (Tableau crosstab download) | browser only; added in part 3 from a hand download |
| MA | ABCC ePLACE portal "Download Results" | browser only; added in part 3 from a hand download |
| TN | TABC RLPS search by county and type | browser search only |
| LA | New Orleans Alcohol Beverage Outlets (data.nola.gov) | stale since Aug 2025, no spirits split: not added |
| RI | Providence Active Business Licenses | frozen since Dec 2021: not added |
| IL (suburbs), MN, NV (outside Las Vegas), NC, UT, AL, NM, AR, KS, DE, ID, HI | none, lookups one at a time, paid, or records requests | none |

Read-only match on 5 Dec: WI 1 of 4 (Badger Liquor, 402 State St, Madison), AZ 2 of 13 (BARCOA Agaveria, Vecina).
The other 3 WI places (Green Bay, Fond du Lac, Eau Claire) are Badger Liquor wholesale warehouses, not shops open to the public.
8 AZ places are outside Phoenix; Dahlia Tapas Tequila & Wine, Upstairs at Flint and The Mission (Scottsdale) are not on the list.

## Part 3: hand-downloaded lists (third pass, 5 Dec 2026)

Kimber downloaded these in a browser (the hosts refuse scripts, or publish PDFs only). Files go in
`.cache/venues/licences/manual/`; `scripts/venues/manual_convert.py` turns the .xls, UTF-16 and PDF ones into CSV, then
`licences_ingest.mjs` reads them like any other source. Spirits licences only, as before.

| State | Source | Format | Kept | Notes |
|---|---|---|---|---|
| FL | DBPR retail licensee extract bd4006lic.csv | CSV, daily | 16,914 | same file as before, now a manual download (bot challenge) |
| VA | ABC Find a License export | XLSX | 6,113 | control state: active mixed beverage restaurants and hotels only |
| ME | BABLO licence data | XLSX, monthly | 2,321 | agency liquor stores plus on-premises beer, wine and spirits |
| MA | ABCC Retail Active License Report (all towns) | XLS | 8,383 with Boston | Boston stays on the Boston list; statewide adds every other town |
| IN | ATC permit database (Tableau crosstab) | UTF-16 text | 5,019 | beer, wine and liquor package stores, restaurants, hotels |
| KS | KDOR active licensees: retailers, drinking establishments | CSV | 3,224 | clubs and caterers alone dropped |
| ND | Attorney General licence list, type A | PDF | 1,493 | one state retail licence: cannot tell bar from store |
| HI | Maui County list of licensees FY 2026 to 2027 | PDF | 267 | Maui only; general classes (spirits) only |
| VT | 802Spirits store locator | web page | 70 | agency stores (private agents selling state spirits) |
| MT | Agency liquor store list | web page | 95 | agency stores; listed by town, no trading names |

Not used: Utah (the PDF is dated July 2023, past the 6-month rule), Alaska (renewal list of Oct 2025, past the rule),
West Virginia (the FY2025 annual report has no outlet list, only a chart of top stores), Honolulu (no licence class
column, so spirits cannot be told from beer and wine).

Read-only match of the 49 live unlinked places in these states (`match_live.mjs`): 27 link (MA 25, IN 1, KS 1), all
read by hand (name, address, website). The rest: FL 10 (name or address mismatch 3, venue type mismatch 3, not on list
2, beer and wine only 1, other type 1), MA 8, IN 3, HI 1 (Oahu, outside the Maui list). Kimber approved; the 27 links were written to Supabase on 5 Dec.
