# Gathered Type Insights

A self-hosted dashboard for Christian translation and publishing ministries. Track website readership, video and audio, book downloads and sales in one place. Start with an empty PostgreSQL database and connect the services your team uses.

[Choose a dashboard language](locales/README.md) or [customize your branding](#use-your-own-branding).

## Set up with an AI coding agent

Clone `https://github.com/Gathered-Type/gathered-type-insights.git` and open the checkout in your coding agent and paste this prompt.

> Set up Insights locally for our ministry. Read AGENTS.md and follow the local instructions below. Ask for our display name and first administrator email. Use an unused local database and a loopback web port. Generate a fresh authentication secret locally and let me enter my administrator password privately. Leave the collectors off and the dashboard empty. Verify database health, the sign-in page and the login redirect for a protected page. Give me the URL, the file containing local settings, the checks you ran, and the command to stop the services. Keep secrets out of chat and Git.

## Run it locally

1. Use Node 22 or later, pnpm (version in `package.json`), Docker Compose and a fresh checkout. Install dependencies with `pnpm install --frozen-lockfile`. From the repo root run `(umask 077; set -C; cat .env.example > .env)` once. If the file exists, preserve it and review the current local setup before proceeding.
2. In the ignored `.env`, set `INSIGHTS_ORGANIZATION` to your ministry name and `ADMIN_EMAIL` to the first administrator's address. Set `AUTH_SECRET` to 32 random bytes encoded as hex and `ADMIN_PASSWORD` to a unique password of 15–128 characters. Generate or enter these values locally. Keep `ADMIN_RESET=false`, set `COLLECT_SCHEDULE=off`, and leave provider credentials and `COLLECT_TOKEN` blank. See [branding settings](#use-your-own-branding) to add a logo.
3. Choose an unused Compose project name and available loopback ports. The defaults below use database port 55440 and web port 3000. If 55440 is busy, set `INSIGHTS_DB_PORT` and the port in `DATABASE_URL` to the same free port in `.env`. If 3000 is busy, change the dev port below and the origin in `APP_URL` (including its port).
4. Run the following from the same terminal. A new project name creates a separate database volume. Keep that project name for subsequent starts and stops.

```bash
export COMPOSE_PROJECT_NAME=ministry-insights
pnpm db:up
pnpm db:migrate
pnpm dev --hostname 127.0.0.1 --port 3000
```

5. Open the address in `APP_URL`. Before signing in, visiting `/sources` should redirect to `/login`. Visit `/api/health` to confirm it returns HTTP 200 and `{"ok":true}`. Sign in with the bootstrap credentials, confirm the ministry name and open **Sources**. With no credentials, the dashboard has no collected history. After first sign-in remove the bootstrap password from `.env` and restart the app. The account persists in the database.
6. To stop, press Ctrl+C and run `COMPOSE_PROJECT_NAME=ministry-insights pnpm db:down`, substituting your project name. Your local database volume persists. To connect a real source later, [configure that source](#connect-the-sources) and its property allowlist before enabling collection.

Other commands:

```bash
pnpm collect                       # collect now (first run backfills)
pnpm collect --days 365            # a specific number of days
pnpm collect --source ga4,youtube  # only some sources
pnpm test                          # collectors against recorded-shape responses
pnpm typecheck && pnpm lint
pnpm db:generate                   # after changing src/db/schema.ts
```

## Connect the sources

Each source switches on when its variables are set, and the **Sources** page shows the state of each
one, its last run and any warnings. All variables are described in `.env.example`.

### Choose what is collected

A credential often sees more than this dashboard should show: other websites in the same Google
account, other Facebook Pages, other YouTube channels. Left alone, a source collects everything its
credential can see, so name what to keep:

- `INSIGHTS_SITES`: the websites, as exact hosts separated by commas (`press.example.org,reader.example.org`).
  A leading `www.` is ignored; a subdomain is a separate site and must be listed. It applies to
  Google Analytics, Search Console and Cloudflare.
- `GA4_PROPERTY_IDS`: GA4 properties to keep that have no website address, by numeric ID.
- `META_PAGE_IDS`: Facebook Pages to keep, by Page ID.
- `YOUTUBE_CHANNEL_IDS`: YouTube channels to keep, by channel ID.

The stricter control is on the other side: give the Google service account access only to the
properties you want, rather than to the whole account. Then the others cannot be read at all.

### Google Analytics 4 and Search Console

1. In Google Cloud, create a project and enable **Google Analytics Data API**, **Google Analytics
   Admin API** and **Google Search Console API**.
2. Create a service account, then create a JSON key for it.
3. In GA4 Admin, add the service account's email as a **Viewer** on each property (or once on the
   account). In Search Console, add it as a user on each property.
4. Set `GOOGLE_SERVICE_ACCOUNT_JSON` to the key file's contents. Base64 is accepted, which is easier
   to paste into Coolify: `base64 -i key.json | tr -d '\n'`.

### YouTube

Service accounts cannot read a channel's analytics, so this needs the channel owner's consent once.

1. In the same Google Cloud project, enable **YouTube Data API v3** and **YouTube Analytics API**.
2. Configure the OAuth consent screen and **publish it to "In production"**. While it is "Testing",
   Google expires the refresh token after 7 days.
3. Create an OAuth client of type "Web application" with redirect URI
   `https://developers.google.com/oauthplayground`.
4. In the [OAuth Playground](https://developers.google.com/oauthplayground), open the gear menu, tick
   "Use your own OAuth credentials", enter the client ID and secret, authorize the scopes
   `https://www.googleapis.com/auth/youtube.readonly` and
   `https://www.googleapis.com/auth/yt-analytics.readonly` as the channel owner, and exchange the code.
5. Set `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN`.

Without that, `YOUTUBE_API_KEY` and `YOUTUBE_CHANNEL_IDS` collect the public subscriber, view and
video counts only.

### Facebook Pages

A system user is a robot account inside a Meta business portfolio. Its token does not expire and
it reads only the Pages assigned to it.

1. In Meta for Developers, create an app with the use case **Manage everything on your Page**.
   Under that use case's permissions, add `pages_read_engagement` and `read_insights`
   (`pages_show_list` is already there).
2. In the portfolio's Business settings, connect the app (**Apps → Add → Connect an app ID**),
   then add a system user with the **Employee** role.
3. Assign the system user the app and each Page, with **Content** and **Insights** on the Pages.
4. Generate a token for the system user with the app, expiration **Never**, and the permissions
   `pages_show_list`, `pages_read_engagement` and `read_insights`. Set `META_ACCESS_TOKEN`.
   The collector discovers the Pages the token can access; `META_PAGE_IDS` narrows them.
5. Optionally enable **Require App Secret** in the app settings and set `META_APP_SECRET`.
   The collector then computes proof for every Graph request using the token for that request.

Reactions, comments and shares per post come from post insights. Reading those counts off the
post itself needs `pages_read_user_content`, a broader permission this dashboard does not ask for.

Meta retires Page Insights metrics regularly. Each metric is requested on its own, so a retired one
shows as a warning on the Sources page instead of breaking the run. Replace it with
`META_PAGE_METRICS` without a code change: `ours=theirs` pairs, with `:week` or `:days_28` after a
metric that Meta counts over a rolling window. Setting it replaces the whole default list.

Two requests fail softly in their own way. If Meta refuses a post's views or reach, posts are read
again without them and keep their reactions, comments and shares. If content views come back
without the split between followers and everyone else, the Sources page says so and the Facebook
page leaves out "Who saw the content".

Metrics added to the collector start on the day they are first collected. To fill their history,
press **Backfill** on the Facebook Pages card on the Sources page.

### Cloudflare

Create an API token with **Analytics: Read** and **Zone: Read** for the zones, and set
`CLOUDFLARE_API_TOKEN`.

### Book and publishing sources

- **Shop.** Enable the read-only export with `INSIGHTS_EXPORT_KEY` on Gathered Type Shop. Set `SHOP_URL` and `SHOP_INSIGHTS_KEY` here. The collector reads `GET /analytics-api/insights`.
- **Marketing.** Set `LANDING_DOWNLOADS_URL` to your Marketing origin and `LANDING_DOWNLOADS_TOKEN` to its dedicated export token. The collector reads `GET /_gathered-type/analytics/ebook-downloads`.
- **Optional reader app.** For a compatible Strapi service, set `READER_APP_API_URL` and `READER_APP_INSIGHTS_TOKEN` to read `GET /api/analytics/insights`. The expected response contract lives in `src/collectors/reader-app.ts`.
- **Optional eBook library.** A compatible library can expose daily counts at `GET /api/analytics/ebook-downloads`. Set `LIBRARY_DOWNLOADS_URL` and `LIBRARY_DOWNLOADS_TOKEN` for that origin. Set `INSIGHTS_EBOOK_SOURCE_NAME` for its display name.

The `ebookDownloadHistory` field and both standalone export bodies use this format.

```json
{
  "timeZone": "Asia/Phnom_Penh",
  "days": [
    { "date": "2026-11-19", "books": [{ "id": "source-book-id", "title": "Book title", "count": 3 }] },
    { "date": "2026-11-20", "books": [] }
  ]
}
```

Once matching source exports are deployed, backfill their available dates with
`pnpm collect --source book_shop,reader_app,ccr_downloads --days 400`. The app backfill is
limited by its event retention. Backfill the landing pages with
`pnpm collect --source landing_downloads --days 400`.

The **Shop + App + eBook library** count appears when all three sources have complete data for a day.
The **Landing pages** column shows its own daily counts whenever available. A filtered book
needs a confirmed link for each source whose counts you want to see.

## Deploy on Coolify

1. New resource → **Docker Compose** → this repository, compose file `compose.yaml`.
2. Set `POSTGRES_PASSWORD`, `AUTH_SECRET` (generate with `openssl rand -hex 32`) and `APP_URL`
   (the public HTTPS origin). Set `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of 15 to 128 characters
   for the first deployment. Add source variables as you connect sources.
3. Give the `app` service a domain, port 3000. The health check is `/api/health`.
4. Deploy. Migrations run when the server starts. Set `COLLECT_SCHEDULE=on` and `COLLECT_HOUR_UTC` to enable daily collection at the preferred UTC hour.

An admin can press **Collect now** on the Sources page, which re-reads the recent days of every
source. **Backfill** on a source's card re-reads that source's last `COLLECT_BACKFILL_DAYS` (400), or as
far back as its API serves, in the background. Use it after the collector learns a new metric. It
won't start while another collection is running. For an external scheduler or backfill, set a random
`COLLECT_TOKEN` of at least 32 characters. A shorter or missing token leaves the endpoint off.

```bash
curl -X POST -H "Authorization: Bearer $COLLECT_TOKEN" "https://your-domain/api/collect?days=400"
```

Back up the `insights-db` volume. Cloudflare and app history exist nowhere else once those sources
age their own data out.

## Access and backups

Only invited accounts can sign in. Use HTTPS in production, a unique `AUTH_SECRET`, and read-only credentials for each source. Configure the trusted IP header for your actual reverse proxy. Back up PostgreSQL and test restoring it before relying on historical reports.

## Reading the numbers

- **Views across every channel** adds page views, video views, Facebook content views and app book
  views. It measures volume, not people: one person counts in every channel they use.
- **Visitors** uses GA4's own rolling 7- and 28-day unique counts, because daily visitors cannot be
  added up. Across several sites it is the sum of each site's count.
- **Facebook reach** uses Meta's own rolling 7- and 28-day counts of people for ranges up to a month,
  added up across Pages, so someone who sees two Pages counts twice. Longer ranges show a daily
  average. **Engagement rate** is engagements divided by content views.
- **Books** adds the downloads every channel reports: files GA4 sees people download (enhanced
  measurement's `file_download` event, so only sites with it turned on), download form requests,
  Shop download clicks and the app's book counters. Each is a count of downloads, not of people.
- A change is shown only when the whole previous period has data. Otherwise the tile says
  "Not enough history".
- **Missing data is never a zero.** On the Overview, a channel with nothing collected in the period
  shows "No data since …", and one whose collection stopped early shows "Through …". Neither is
  compared, and the views total isn't compared while any channel is incomplete. A notice under the
  headline links to Sources.
- **YouTube views** come from YouTube Analytics. With only an API key, they are the daily rise in the
  channel's public view count, and the Overview says so.
- **Book views in the app** come from Strapi's book counters, which count everyone using the app,
  less the connected website’s share, from the day both counters were read. Periods before that use the app's
  opt-in analytics and say so.

## Sharing an infographic

The **Infographic** page turns a period's numbers into an image for supporters, in English. Start
from Reach, Books, Community or Growth, or start empty, then build it up: pick the main figure (or
none, for a grid of equals), add, order and remove the other figures, and choose the panels. Pick a
look (Paper, Bento, Field guide, Riso or Night), light or dark, and a size (portrait 4:5, square, a
9:16 story, or wide 16:9 for email and slides). The **Custom** look lets you choose the typeface,
figure style (color tiles, cards or plain), one to three figures across, background tone, corners,
alignment, texture and chart styles. Each piece of text can be edited or hidden. The image downloads
as PNG or JPEG, copies to the clipboard, or opens the phone's share sheet.

**People reached on Facebook**, **website visitors** and **devices using the app** come from each
source's own count of unique people over 7 or 28 days, read at the period's end, when the period is a
month or shorter; longer periods show a daily average and say so. They are never added together into
one "people reached" figure, because one person can be reached on several channels.

The browser draws the image (`modern-screenshot`), so nothing leaves the dashboard to make it. The
figures come from the same queries as the other pages; downloads share the Books page's code, so the
two always agree. The fine print on the image says how figures are counted, the day running totals
such as followers were read, and what changes compare with; it can't be hidden, and when the dates
are hidden it names the period. Each size has room for a set number of figures and panels and shows
the first ones chosen. While demo data is loaded, every image carries a
"Demo data" band. Each person's look, size and wording are kept in their browser.

## Adding a source

Write a `Collector` (`src/collectors/types.ts`) that returns properties, daily metrics and
breakdowns, add it to `src/collectors/index.ts`, and add a test with a fake `fetch` beside the others
in `test/collectors.test.ts`. The runner, storage and Sources page pick it up from the registry.

## Use your own branding

Blank identity settings use the Gathered Type brand and leave reporting website and property groups empty. The identity is read when the app runs. Restart after changing environment variables.

For example, place your approved logo and icon at `public/branding/northstar.svg` and `public/branding/northstar-icon.png` before starting the app. For the standalone image, include the files in the image or mount the directory read-only at `/app/public/branding`. Only use trusted image assets. The icon defaults to the supplied logo, then to the bundled icon. Set:

```dotenv
INSIGHTS_ORGANIZATION="Northstar"
INSIGHTS_NAME="Northstar Metrics"
INSIGHTS_INITIALS=NM
INSIGHTS_APP_NAME="Northstar Reader"
INSIGHTS_SHOP_NAME="Northstar Store"
INSIGHTS_COMPANION_NAME="Northstar Campaigns"
INSIGHTS_EBOOK_SOURCE_NAME="Northstar Library"
INSIGHTS_WEBSITE=reading.example.org
INSIGHTS_LOGO_PATH=/branding/northstar.svg
INSIGHTS_ICON_PATH=/branding/northstar-icon.png
INSIGHTS_BRANDS='[{"id":"northstar","name":"Northstar","match":["northstar","reading.example.org"]}]'
INSIGHTS_SITES=reading.example.org
```

`INSIGHTS_WEBSITE` is the public site name shown in book reports and used as the infographic website default. `INSIGHTS_BRANDS` replaces the property groups and matches in list order against the property name or URL. Existing property group IDs stay in the database until their source is collected again. Reuse IDs to rename an existing group immediately.

Set `APP_URL` to the dashboard's own origin. For analytics use the website and property allowlists, YouTube channel IDs, Facebook page IDs and Cloudflare zone IDs documented above. Social links follow the collected account or content. The optional app, shop, library eBook and landing page integrations use their existing URL and credential settings. Those endpoints must implement the corresponding collector contract, including any legacy route or header names. Use a fresh database and your own credentials for a separate installation.

## License

Original code, documentation and theme previews are licensed by Nathan Wells under the [MIT License](LICENSE). The [Geist font](public/fonts/geist-OFL.txt) has its own SIL Open Font License. The components adapted from shadcn/ui include the [upstream MIT notice](src/components/ui/shadcn-LICENSE.md). Installed dependencies retain their own licenses.
