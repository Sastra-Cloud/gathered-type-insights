import { msg } from "@/i18n";
/** Each channel keeps one color everywhere, in this fixed order, so a hue always means the same thing. */
export const CHANNELS = {
  web: { label: msg("Websites"), color: "var(--chart-1)" },
  youtube: { label: msg("YouTube"), color: "var(--chart-2)" },
  facebook: { label: msg("Facebook"), color: "var(--chart-3)" },
  app: { label: msg("Gathered Type app"), color: "var(--chart-4)" },
  shop: { label: msg("Shop"), color: "var(--chart-5)" },
} as const;

export type ChannelId = keyof typeof CHANNELS;

/**
 * The same hues as fixed values, for pages that carry their own light or dark look whatever the
 * dashboard theme is, like the Overview prototypes and the infographic. Search has a hue of its own.
 */
export const CHANNEL_INKS = {
  web: { light: "#2a78d6", dark: "#3987e5" },
  search: { light: "#6250d6", dark: "#9085e9" },
  youtube: { light: "#eb6834", dark: "#d95926" },
  facebook: { light: "#1baf7a", dark: "#199e70" },
  app: { light: "#eda100", dark: "#c98500" },
  shop: { light: "#e87ba4", dark: "#d55181" },
} as const;

export type InkChannel = keyof typeof CHANNEL_INKS;

const TRAFFIC_SOURCES: Record<string, string> = {
  YT_SEARCH: "YouTube search",
  RELATED_VIDEO: "Suggested videos",
  SUBSCRIBER: "Subscriptions and home feed",
  EXT_URL: "External sites and apps",
  PLAYLIST: "Playlists",
  NO_LINK_OTHER: "Direct or unknown",
  NO_LINK_EMBEDDED: "Embedded players",
  YT_CHANNEL: "Channel pages",
  YT_OTHER_PAGE: "Other YouTube pages",
  NOTIFICATION: "Notifications",
  SHORTS: "Shorts feed",
  END_SCREEN: "End screens",
  ADVERTISING: "Advertising",
  HASHTAGS: "Hashtag pages",
  SOUND_PAGE: "Sound pages",
  LIVE_REDIRECT: "Live redirects",
  ANNOTATION: "Cards and annotations",
  CAMPAIGN_CARD: "Campaign cards",
  PRODUCT_PAGE: "Product pages",
  VIDEO_REMIXES: "Remixes",
};

export function trafficSourceLabel(key: string) {
  return TRAFFIC_SOURCES[key] ?? key.replace(/_/g, " ").toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
}

const PLATFORMS: Record<string, string> = { android: "Android", ios: "iOS", macos: "macOS", web: "Web", unknown: "Unknown" };

export function platformLabel(key: string) {
  return PLATFORMS[key] ?? key;
}
