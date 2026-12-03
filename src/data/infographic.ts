import { msg, uiLocale } from "@/i18n";
import { readIdentity } from "@/config/identity";
import "server-only";
import { CHANNELS } from "@/config/channels";
import { loadDownloads } from "@/data/books";
import { channelPeriod, combineViews, loadChannelHistory, type ChannelPeriod } from "@/data/channel-history";
import { loadCatalog, loadMetrics, top, type Loaded } from "@/data/load";
import { firstBreakdownDay, latestBreakdown, snapshots, type TopRow } from "@/data/queries";
import { formatDay, type Range } from "@/data/range";
import { daysBetween, fromDay } from "@/lib/dates";
import type { Fact, InfographicData, ViewChannel } from "./infographic-types";

const monthName = new Intl.DateTimeFormat(uiLocale, { month: "long", timeZone: "UTC" });
const monthAndYear = new Intl.DateTimeFormat(uiLocale, { month: "long", year: "numeric", timeZone: "UTC" });
const ungrouped = new Intl.NumberFormat(uiLocale, { useGrouping: false });

/** A title a supporter reads first: "2026 so far", "October 2026", "The last 28 days". */
export function infographicTitle(range: Pick<Range, "id" | "label" | "from" | "to" | "periodText">) {
  const end = fromDay(range.to);
  const month = monthName.format(end);
  const year = ungrouped.format(end.getUTCFullYear());
  switch (range.id) {
    case "7d":
    case "28d":
    case "90d":
    case "12m":
      return msg("The last {period}", { period: range.label });
    case "mtd":
      return msg("{month} so far", { month });
    case "lm":
      return monthAndYear.format(end);
    case "ytd":
      return msg("{year} so far", { year });
    case "ly":
      return msg("{year} in review", { year });
    case "all":
      return msg("Since {year}", { year: ungrouped.format(Number(range.from.slice(0, 4))) });
    default:
      return range.periodText;
  }
}

const orNull = (value: number | undefined) => (value === undefined ? null : value);

/**
 * The rolling window of unique people that fits the period: the sources keep 7- and 28-day counts,
 * and unique people can't be added up across days. Longer periods have none and use a daily average.
 */
export function peopleWindow(days: number): 7 | 28 | null {
  if (days <= 7) return 7;
  if (days <= 31) return 28;
  return null;
}

/** A sum over the period, with the period before only when every part has one. */
function summed(loaded: Loaded, metrics: string[], scale = 1) {
  const value = metrics.reduce((sum, metric) => sum + (loaded.current[metric] ?? 0), 0) / scale;
  const complete = metrics.every((metric) => loaded.previous[metric] !== undefined);
  const previous = complete ? metrics.reduce((sum, metric) => sum + loaded.previous[metric], 0) / scale : null;
  return { value, previous };
}

const regions = new Intl.DisplayNames([uiLocale], { type: "region" });

/** "KH" as "Cambodia". */
export function countryName(code: string) {
  try {
    return regions.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** Visits whose source is Facebook or YouTube, however Google Analytics names the site: m.facebook.com, l.facebook.com. */
export const FACEBOOK_SOURCES = /(^|\.)facebook\.com$|^(fb|facebook|fb\.com)$/i;
export const YOUTUBE_SOURCES = /(^|\.)youtube\.com$|^(youtube|youtu\.be)$/i;

/**
 * The breakdowns beside the daily figures: who watched and what, where visits came from, where
 * followers live and how often reels were played. A breakdown compares with the period before only
 * once its history covers all of that period.
 */
async function loadSplits(ids: Record<"web" | "youtube" | "facebook", string[]>, range: Range) {
  const before = range.previous;
  const both = (scope: string[], dimension: string, metric: string) => Promise.all([
    top(scope, dimension, metric, range.from, range.to, 400),
    before ? top(scope, dimension, metric, before.from, before.to, 400) : Promise.resolve([] as TopRow[]),
    firstBreakdownDay(scope, dimension, metric),
  ]);
  const [subscribed, contentTypes, sources, youtubeCountries, followerCountries, reels] = await Promise.all([
    both(ids.youtube, "subscribed_status", "views"),
    both(ids.youtube, "content_type", "views"),
    both(ids.web, "source", "sessions"),
    top(ids.youtube, "country", "views", range.from, range.to, 400),
    latestBreakdown(ids.facebook, "follower_country", "followers", range.to),
    top(ids.facebook, "reel", "plays", range.from, range.to, 1000),
  ]);
  const firsts = { subscribed: subscribed[2], contentTypes: contentTypes[2], sources: sources[2] };
  return {
    current: { subscribed: subscribed[0], contentTypes: contentTypes[0], sources: sources[0], youtubeCountries },
    previous: { subscribed: subscribed[1], contentTypes: contentTypes[1], sources: sources[1] },
    counted: (key: keyof typeof firsts) => Boolean(before && firsts[key] && firsts[key]! <= before.from),
    followerCountries,
    reelPlays: reels.reduce((sum, row) => sum + row.value, 0),
  };
}

export async function loadInfographicData(range: Range): Promise<InfographicData> {
  const { website } = readIdentity(process.env);
  const catalog = await loadCatalog();
  const ids = {
    web: catalog.ids("ga4"),
    search: catalog.ids("search_console"),
    youtube: catalog.ids("youtube"),
    facebook: catalog.ids("facebook"),
    app: catalog.ids("reader_app"),
    shop: catalog.ids("book_shop"),
  };
  const before = range.previous?.to ?? null;
  const window = peopleWindow(range.days);
  const rolling = window === 7 ? "_7d" : "_28d";
  const counts = { facebook: `reach${rolling}`, web: `users${rolling}`, app: `active_installs${rolling}` };
  const historyFrom = range.previous && range.previous.from < range.from ? range.previous.from : range.from;
  const [splits, web, search, youtube, facebook, app, shop, countryRows, now, then, downloads, peopleNow, peopleBefore, histories] = await Promise.all([
    loadSplits(ids, range),
    loadMetrics(ids.web, ["pageviews", "sessions", "users"], range),
    loadMetrics(ids.search, ["search_clicks"], range),
    loadMetrics(ids.youtube, ["views", "watch_minutes", "likes", "comments", "shares", "engaged_views"], range),
    loadMetrics(ids.facebook, ["views", "engagements", "reach", "video_views", "video_view_ms", "video_views_30s"], range),
    loadMetrics(ids.app, ["book_views", "listening_seconds", "active_installs"], range),
    loadMetrics(ids.shop, ["units"], range),
    top(ids.web, "country", "sessions", range.from, range.to, 400),
    Promise.all([
      snapshots(ids.youtube, ["subscribers_total"], range.to),
      snapshots(ids.facebook, ["followers_total"], range.to),
      snapshots(ids.app, ["published_books"], range.to),
    ]),
    Promise.all([
      snapshots(ids.youtube, ["subscribers_total"], before),
      snapshots(ids.facebook, ["followers_total"], before),
      snapshots(ids.app, ["published_books"], before),
    ]),
    loadDownloads(catalog, range),
    window ? Promise.all([snapshots(ids.facebook, [counts.facebook], range.to), snapshots(ids.web, [counts.web], range.to), snapshots(ids.app, [counts.app], range.to)]) : null,
    window ? Promise.all([snapshots(ids.facebook, [counts.facebook], before), snapshots(ids.web, [counts.web], before), snapshots(ids.app, [counts.app], before)]) : null,
    // Views per channel come from the same history as the Overview, so the two always agree.
    Promise.all((["web", "youtube", "facebook", "app"] as const).map((key) => loadChannelHistory(catalog, key, historyFrom, range.to))),
  ]);
  const asOf = formatDay(range.to, true);

  /**
   * People reached, visitors and devices: the source's own rolling count at the period's end when
   * one fits, otherwise the average day. Either way each source counts its own people, so a figure
   * added up across Pages or sites counts someone who saw two of them twice, and the fine print says so.
   */
  const previousDays = range.previous ? daysBetween(range.previous.from, range.previous.to) + 1 : 1;
  const withDetail = (period: string, detail: string | null) => detail ? msg("{period}, {detail}", { period, detail }) : period;
  const people = (index: number, metric: string, daily: Loaded, dailyMetric: string, what: { label: string; addedUp: string | null }) => {
    /** "Website visitors cover the 28 days to Oct 31, 2026, added up across sites." */
    const note = (days: string | null) => {
      if (days && what.addedUp) return msg("{label} cover {period}, {detail}.", { label: what.label, period: days, detail: what.addedUp });
      if (days) return msg("{label} cover {period}.", { label: what.label, period: days });
      return what.addedUp ? msg("{label} are {detail}.", { label: what.label, detail: what.addedUp }) : "";
    };
    const latest = window ? peopleNow?.[index][metric] : undefined;
    if (window && latest !== undefined) {
      return {
        label: what.label,
        value: latest,
        previous: orNull(peopleBefore?.[index][metric]),
        footnote: note(window !== range.days ? msg("the {count} days to {date}", { count: ungrouped.format(window), date: asOf }) : null),
        note: withDetail(msg("last {count} days", { count: ungrouped.format(window) }), what.addedUp),
      };
    }
    const total = daily.current[dailyMetric] ?? 0;
    const earlier = daily.previous[dailyMetric];
    return {
      label: msg("{label} each day, on average", { label: what.label }),
      value: Math.round(total / range.days),
      previous: earlier === undefined ? null : Math.round(earlier / previousDays),
      footnote: note(null),
      note: withDetail(msg("daily average"), what.addedUp),
    };
  };
  const facebookReach = people(0, counts.facebook, facebook, "reach", { label: msg("People reached on Facebook"), addedUp: ids.facebook.length > 1 ? msg("added up across Pages") : null });
  const webVisitors = people(1, counts.web, web, "users", { label: msg("Website visitors"), addedUp: ids.web.length > 1 ? msg("added up across sites") : null });
  const appDevices = people(2, counts.app, app, "active_installs", { label: msg("Devices using the app"), addedUp: null });

  // Views across channels: the same four the Overview adds up, counted the same way.
  const viewKeys: ViewChannel[] = ["web", "youtube", "facebook", "app"];
  const periods = Object.fromEntries(viewKeys.map((key, index) => [key, channelPeriod(histories[index], range)])) as Record<ViewChannel, ChannelPeriod>;
  const viewChannels = viewKeys.map((id) => ({ id, label: CHANNELS[id].label, value: periods[id].value, series: periods[id].series }));
  const { value: totalViews, previous: previousViews } = combineViews(viewKeys.map((key) => periods[key]));
  /** A channel's views, with the way they were counted in the fine print when it isn't the usual one. */
  const viewFact = (key: ViewChannel, footnote: string) => ({
    value: periods[key].value,
    previous: periods[key].previous,
    footnote: periods[key].note ? footnote : "",
    note: periods[key].since ? msg("since {date}", { date: periods[key].since }) : null,
  });

  // "(not set)" is a visit GA4 couldn't place.
  const placed = countryRows.filter((row) => row.key && row.key !== "(not set)");
  const countryTotal = placed.reduce((sum, row) => sum + row.value, 0);
  const countries = countryTotal ? placed.slice(0, 5).map((row) => ({ name: row.label ?? row.key, share: row.value / countryTotal })) : [];

  const watched = summed(youtube, ["watch_minutes"], 60);
  const engaged = summed(youtube, ["engaged_views"]);
  const plays30 = summed(facebook, ["video_views_30s"]);
  const counted = splits.counted;

  // Countries: YouTube's are ISO codes and the websites' are names, so both are compared as English names.
  const youtubeCountries = splits.current.youtubeCountries.filter((row) => row.value > 0);
  const reached = new Set([
    ...placed.map((row) => (row.label ?? row.key).toLowerCase()),
    ...youtubeCountries.map((row) => countryName(row.key).toLowerCase()),
  ]);
  const followerCountries = [...splits.followerCountries.values()].filter((value) => value > 0).length;

  const share = (rows: TopRow[], key: string) => {
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    return total ? (rows.find((row) => row.key === key)?.value ?? 0) / total : null;
  };
  const views = (rows: TopRow[], key: string) => rows.find((row) => row.key === key)?.value ?? 0;
  const newViewers = share(splits.current.subscribed, "UNSUBSCRIBED");
  const earlierNewViewers = counted("subscribed") ? share(splits.previous.subscribed, "UNSUBSCRIBED") : null;
  const visits = (rows: TopRow[], from: RegExp) => rows.filter((row) => from.test(row.key)).reduce((sum, row) => sum + row.value, 0);
  const visitsFrom = (pattern: RegExp) => ({
    value: visits(splits.current.sources, pattern),
    previous: counted("sources") ? visits(splits.previous.sources, pattern) : null,
  });
  const fromFacebook = visitsFrom(FACEBOOK_SOURCES);
  const fromYouTube = visitsFrom(YOUTUBE_SOURCES);
  const youtubeMinutes = summed(youtube, ["watch_minutes"]);
  const facebookMinutes = summed(facebook, ["video_view_ms"], 60_000);
  const facebookPlays = summed(facebook, ["video_views"]);
  // Minutes add up across platforms; view counts don't, since each counts a view by its own rule.
  const bothWatched = youtubeMinutes.value > 0 && facebookMinutes.value > 0;
  const videoMinutes = {
    value: Math.round(youtubeMinutes.value + facebookMinutes.value),
    previous: youtubeMinutes.previous !== null && facebookMinutes.previous !== null ? Math.round(youtubeMinutes.previous + facebookMinutes.previous) : null,
  };
  const listened = summed(app, ["listening_seconds"], 3600);
  const interactions = summed(youtube, ["likes", "comments", "shares"]);
  const snapshot = (index: number, metric: string) => ({ value: now[index][metric] ?? 0, previous: orNull(then[index][metric]) });

  const facts: Fact[] = [
    { id: "facebook_reach", group: "people", ...facebookReach, format: "number", channel: "facebook" },
    ...(youtubeCountries.length && placed.length ? [{
      id: "countries_reached" as const, group: "people" as const, label: msg("Countries our websites and videos reached"), value: reached.size, format: "number" as const,
      previous: null, channel: null, footnote: msg("Countries reached count website visits and YouTube views."), note: msg("website visits and YouTube views"),
    }] : []),
    { id: "youtube_countries", group: "people", label: msg("Countries YouTube viewers watched from"), value: youtubeCountries.length, format: "number", previous: null, channel: "youtube", footnote: "", note: msg("from YouTube views") },
    ...(newViewers !== null && newViewers > 0 ? [{
      id: "youtube_new_viewers" as const, group: "people" as const, label: msg("YouTube views from people who don't subscribe"), value: newViewers, format: "percent" as const,
      previous: earlierNewViewers, channel: "youtube" as const, footnote: "", note: msg("share of views"),
    }] : []),
    { id: "web_visitors", group: "people", ...webVisitors, format: "number", channel: "web" },
    { id: "app_devices", group: "people", ...appDevices, format: "number", channel: "app" },
    { id: "views", group: "reach", label: msg("Views across our channels"), value: totalViews, format: "number", previous: previousViews, channel: null, footnote: msg("Views add up website page views, YouTube views, Facebook content views and app book views.") },
    { id: "web_pageviews", group: "reach", label: msg("Website page views"), ...viewFact("web", ""), format: "number", channel: "web" },
    { id: "web_sessions", group: "reach", label: msg("Website visits"), value: web.current.sessions ?? 0, format: "number", previous: orNull(web.previous.sessions), channel: "web", footnote: "" },
    { id: "search_clicks", group: "reach", label: msg("Visits from Google Search"), value: search.current.search_clicks ?? 0, format: "number", previous: orNull(search.previous.search_clicks), channel: "search", footnote: "" },
    { id: "countries", group: "reach", label: countries.length === 1 ? msg("Country our websites were visited from") : msg("Countries our websites were visited from"), value: placed.length, format: "number", previous: null, channel: "web", footnote: "", note: msg("from website visits") },
    ...(countries[0] ? [{ id: "top_country" as const, group: "reach" as const, label: msg("Website visits from {country}", { country: countries[0].name }), value: countries[0].share, format: "percent" as const, previous: null, channel: "web" as const, footnote: "" }] : []),
    ...(bothWatched ? [{
      id: "video_minutes" as const, group: "video" as const, label: msg("Minutes of video watched"), ...videoMinutes, format: "number" as const, channel: null,
      footnote: msg("Minutes of video watched add up YouTube and Facebook."), note: msg("YouTube and Facebook"),
    }] : []),
    { id: "youtube_views", group: "video", label: msg("YouTube views"), ...viewFact("youtube", msg("YouTube views are the rise in the channel's public view count.")), format: "number", channel: "youtube" },
    { id: "youtube_minutes", group: "video", label: msg("Minutes watched on YouTube"), value: Math.round(youtubeMinutes.value), format: "number", previous: youtubeMinutes.previous === null ? null : Math.round(youtubeMinutes.previous), channel: "youtube", footnote: "" },
    { id: "youtube_hours", group: "video", label: msg("Hours watched on YouTube"), value: Math.round(watched.value), format: "number", previous: watched.previous, channel: "youtube", footnote: "" },
    {
      id: "youtube_engaged_views", group: "video", label: msg("Engaged YouTube views"), ...engaged, format: "number", channel: "youtube",
      footnote: msg("Engaged views are YouTube's count of views that played past the first frame or were started with a tap."), note: msg("played past the start"),
    },
    { id: "youtube_shorts_views", group: "video", label: msg("YouTube Shorts views"), value: views(splits.current.contentTypes, "SHORTS"), format: "number", previous: counted("contentTypes") ? views(splits.previous.contentTypes, "SHORTS") : null, channel: "youtube", footnote: "" },
    { id: "youtube_long_views", group: "video", label: msg("Views of longer YouTube videos"), value: views(splits.current.contentTypes, "VIDEO_ON_DEMAND"), format: "number", previous: counted("contentTypes") ? views(splits.previous.contentTypes, "VIDEO_ON_DEMAND") : null, channel: "youtube", footnote: "", note: msg("not Shorts or live") },
    {
      id: "facebook_video_views", group: "video", label: msg("Facebook video views"), ...facebookPlays, format: "number", channel: "facebook",
      footnote: msg("Facebook counts a video view once it has played for 3 seconds."), note: msg("played 3 seconds or more"),
    },
    { id: "facebook_video_views_30s", group: "video", label: msg("Facebook video views of 30 seconds or more"), ...plays30, format: "number", channel: "facebook", footnote: "", note: msg("30 seconds or more") },
    {
      id: "facebook_reel_plays", group: "video", label: msg("Plays of Facebook reels posted in this period"), value: splits.reelPlays, format: "number", previous: null, channel: "facebook",
      footnote: msg("Reel plays are each reel's plays so far, for reels posted in this period."), note: msg("reels posted in this period"),
    },
    { id: "facebook_video_minutes", group: "video", label: msg("Minutes of Facebook video watched"), value: Math.round(facebookMinutes.value), format: "number", previous: facebookMinutes.previous === null ? null : Math.round(facebookMinutes.previous), channel: "facebook", footnote: "" },
    { id: "facebook_views", group: "reach", label: msg("Facebook content views"), ...viewFact("facebook", ""), format: "number", channel: "facebook" },
    { id: "app_book_views", group: "books", label: msg("Book views in the app"), ...viewFact("app", msg("Book views in the app count only people who opted in to app analytics.")), format: "number", channel: "app" },
    {
      id: "downloads", group: "books", label: msg("Books and audio downloaded"), value: downloads.all.value, format: "number", previous: orNull(downloads.all.previous), channel: null,
      footnote: downloads.undatedDownloads > 0
        ? msg("Downloads count eBooks, PDFs and audio from the websites, the app and the Shop, including those counted before daily counts began.")
        : msg("Downloads count eBooks, PDFs and audio from the websites, the app and the Shop."),
      note: msg("websites, app and Shop"),
    },
    { id: "ebook_downloads", group: "books", label: msg("eBook downloads"), value: downloads.ebooks.value, format: "number", previous: orNull(downloads.ebooks.previous), channel: null, footnote: msg("eBook downloads count PDFs and eBooks from the websites and the Shop.") },
    { id: "audio_plays", group: "books", label: msg("Audiobook plays"), value: downloads.audioPlays.value, format: "number", previous: orNull(downloads.audioPlays.previous), channel: "app", footnote: msg("Audiobook plays count the app and {website}.", { website }), note: msg("app and {website}", { website }) },
    { id: "listening_hours", group: "books", label: msg("Hours of listening in the app"), value: Math.round(listened.value), format: "number", previous: listened.previous, channel: "app", footnote: "" },
    { id: "ebook_opens", group: "books", label: msg("eBooks opened in the app"), value: downloads.ebookOpens.value, format: "number", previous: orNull(downloads.ebookOpens.previous), channel: "app", footnote: "" },
    { id: "published_books", group: "books", label: msg("Books in the app"), ...snapshot(2, "published_books"), format: "number", channel: "app", footnote: "", totalOf: msg("books in the app"), note: msg("total on {date}", { date: formatDay(range.to) }) },
    { id: "shop_units", group: "books", label: msg("Books sold"), value: shop.current.units ?? 0, format: "number", previous: orNull(shop.previous.units), channel: "shop", footnote: "" },
    {
      id: "social_visits", group: "community", label: msg("Website visits from Facebook and YouTube"), value: fromFacebook.value + fromYouTube.value, format: "number",
      previous: fromFacebook.previous === null || fromYouTube.previous === null ? null : fromFacebook.previous + fromYouTube.previous, channel: null, footnote: "", note: msg("from Google Analytics"),
    },
    { id: "facebook_visits", group: "community", label: msg("Website visits from Facebook"), ...fromFacebook, format: "number", channel: "facebook", footnote: "" },
    { id: "youtube_visits", group: "community", label: msg("Website visits from YouTube"), ...fromYouTube, format: "number", channel: "youtube", footnote: "" },
    {
      id: "facebook_follower_countries", group: "community", label: msg("Countries our Facebook followers live in"), value: followerCountries, format: "number", previous: null, channel: "facebook",
      footnote: msg("Follower countries are counted on {date}.", { date: asOf }), note: msg("on {date}", { date: formatDay(range.to) }),
    },
    { id: "facebook_followers", group: "community", label: msg("Facebook followers"), ...snapshot(1, "followers_total"), format: "number", channel: "facebook", footnote: "", totalOf: msg("Facebook followers"), note: msg("total on {date}", { date: formatDay(range.to) }) },
    { id: "youtube_subscribers", group: "community", label: msg("YouTube subscribers"), ...snapshot(0, "subscribers_total"), format: "number", channel: "youtube", footnote: "", totalOf: msg("YouTube subscribers"), note: msg("total on {date}", { date: formatDay(range.to) }) },
    { id: "facebook_engagements", group: "community", label: msg("Reactions, comments and shares on Facebook"), value: facebook.current.engagements ?? 0, format: "number", previous: orNull(facebook.previous.engagements), channel: "facebook", footnote: "" },
    { id: "youtube_interactions", group: "community", label: msg("Likes, comments and shares on YouTube"), value: interactions.value, format: "number", previous: interactions.previous, channel: "youtube", footnote: "" },
  ];

  return {
    range: {
      id: range.id,
      label: range.label,
      periodText: range.periodText,
      previousText: range.previousText ?? "",
      granularity: range.granularity,
      title: infographicTitle(range),
      asOf,
    },
    facts: facts.filter((fact) => fact.value > 0),
    views: { labels: web.labels, days: web.days, channels: viewChannels.map(({ id, label, value, series }) => ({ id, label, value, series })) },
    countries,
    demo: catalog.demo,
  };
}
