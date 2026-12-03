import { msg, uiLocale } from "@/i18n";
import { CHANNEL_INKS, type InkChannel } from "@/config/channels";
import type { Fact, FactId, InfographicData } from "@/data/infographic-types";
import { delta } from "@/lib/format";

/** Sizes the social networks and email expect, in CSS pixels. Exports can double them. */
export const FORMATS = {
  portrait: { name: msg("Portrait"), detail: msg("4:5 \u00b7 Instagram and Facebook posts"), width: 1080, height: 1350 },
  square: { name: msg("Square"), detail: msg("1:1 \u00b7 posts"), width: 1080, height: 1080 },
  story: { name: msg("Story"), detail: msg("9:16 \u00b7 Stories and Reels"), width: 1080, height: 1920 },
  wide: { name: msg("Wide"), detail: msg("16:9 \u00b7 email, slides and websites"), width: 1600, height: 900 },
} as const;
export type FormatId = keyof typeof FORMATS;
export const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];
/** The most figures any size and layout shows. */
export const MAX_FACTS = 12;

export type Mode = "light" | "dark";

export const LOOKS = [
  { id: "paper", name: msg("Paper"), description: msg("Warm paper, serif figures and a hand-drawn underline"), mode: "light" },
  { id: "bento", name: msg("Bento"), description: msg("Bold tiles in each channel's color"), mode: "light" },
  { id: "field", name: msg("Field guide"), description: msg("Numbered entries with small technical type"), mode: "light" },
  { id: "riso", name: msg("Riso"), description: msg("Two-ink print with halftone and grain"), mode: "light" },
  { id: "night", name: msg("Night"), description: msg("Glowing channel colors, made for stories"), mode: "dark" },
  { id: "custom", name: msg("Custom"), description: msg("Choose the type, figures, colors and layout yourself"), mode: "light" },
] as const satisfies ReadonlyArray<{ id: string; name: string; description: string; mode: Mode }>;
export type LookId = (typeof LOOKS)[number]["id"];

export const MODES = [
  { id: "auto", name: msg("Look's own") },
  { id: "light", name: msg("Light") },
  { id: "dark", name: msg("Dark") },
] as const;
export type ModeChoice = (typeof MODES)[number]["id"];

/** Panels besides the figures, drawn in this order. */
export const BLOCKS = [
  { id: "split", name: msg("Views by channel") },
  { id: "trend", name: msg("Views per day") },
  { id: "countries", name: msg("Top countries") },
] as const;
export type BlockId = (typeof BLOCKS)[number]["id"];

/** Parts of the frame a person can leave out. The fine print always stays: it says what the figures count. */
export const PARTS = [
  { id: "org", name: msg("Name") },
  { id: "title", name: msg("Title") },
  { id: "period", name: msg("Dates") },
  { id: "message", name: msg("Message") },
  { id: "website", name: msg("Website") },
] as const;
export type PartId = (typeof PARTS)[number]["id"];

/** Everything the Custom look lets a person choose, with the first option as the default. */
export const CUSTOM_OPTIONS = {
  type: [
    { id: "sans", name: msg("Sans") },
    { id: "serif", name: msg("Serif") },
    { id: "condensed", name: msg("Condensed") },
    { id: "wide", name: msg("Wide") },
    { id: "mono", name: msg("Mono") },
  ],
  figures: [
    { id: "tiles", name: msg("Color tiles") },
    { id: "cards", name: msg("Cards") },
    { id: "plain", name: msg("Plain") },
  ],
  columns: [
    { id: "2", name: msg("2 across") },
    { id: "3", name: msg("3 across") },
    { id: "1", name: msg("List") },
  ],
  tone: [
    { id: "neutral", name: msg("Neutral") },
    { id: "warm", name: msg("Warm") },
    { id: "cool", name: msg("Cool") },
  ],
  corners: [
    { id: "soft", name: msg("Soft") },
    { id: "round", name: msg("Round") },
    { id: "square", name: msg("Square") },
  ],
  align: [
    { id: "left", name: msg("Left") },
    { id: "center", name: msg("Centered") },
  ],
  texture: [
    { id: "none", name: msg("None") },
    { id: "grain", name: msg("Grain") },
    { id: "grid", name: msg("Grid") },
  ],
  chart: [
    { id: "area", name: msg("Area") },
    { id: "bars", name: msg("Bars") },
    { id: "ticks", name: msg("Ticks") },
  ],
  split: [
    { id: "bar", name: msg("Bar") },
    { id: "ring", name: msg("Ring") },
    { id: "waffle", name: msg("Squares") },
    { id: "ledger", name: msg("List") },
  ],
} as const;
export type CustomKey = keyof typeof CUSTOM_OPTIONS;
export type CustomStyle = { [Key in CustomKey]: (typeof CUSTOM_OPTIONS)[Key][number]["id"] };
export const DEFAULT_CUSTOM = Object.fromEntries(Object.entries(CUSTOM_OPTIONS).map(([key, options]) => [key, options[0].id])) as CustomStyle;

export interface Design {
  look: LookId;
  format: FormatId;
  mode: ModeChoice;
  /** The figure shown largest, or null for a grid of equals. */
  hero: FactId | null;
  facts: FactId[];
  blocks: BlockId[];
  /** Show each figure's change against the previous period, where there is one. */
  changes: boolean;
  /** "12.9K" or "12,874". */
  exact: boolean;
  show: Record<PartId, boolean>;
  custom: CustomStyle;
  org: string;
  title: string;
  message: string;
  website: string;
}

/** The light or dark palette a design is drawn in. */
export function modeOf(design: Pick<Design, "look" | "mode">): Mode {
  if (design.mode !== "auto") return design.mode;
  return LOOKS.find((look) => look.id === design.look)?.mode ?? "light";
}

export const STORIES = [
  {
    id: "people",
    name: msg("People"),
    hero: "facebook_reach",
    facts: ["web_visitors", "app_devices", "countries_reached", "youtube_new_viewers"],
    blocks: ["countries"],
  },
  {
    id: "reach",
    name: msg("Reach"),
    hero: "views",
    facts: ["web_pageviews", "youtube_views", "facebook_views", "app_book_views"],
    blocks: ["trend", "split"],
  },
  {
    id: "books",
    name: msg("Books"),
    hero: "downloads",
    facts: ["audio_plays", "listening_hours", "ebook_opens", "published_books", "app_book_views", "shop_units"],
    blocks: [],
  },
  {
    id: "community",
    name: msg("Community"),
    hero: "facebook_followers",
    facts: ["youtube_subscribers", "facebook_engagements", "youtube_interactions", "countries"],
    blocks: ["countries"],
  },
  {
    id: "video",
    name: msg("Video"),
    hero: "video_minutes",
    facts: ["youtube_engaged_views", "facebook_video_views_30s", "youtube_minutes", "facebook_video_minutes", "youtube_shorts_views", "facebook_reel_plays"],
    blocks: [],
  },
  { id: "growth", name: msg("Growth"), hero: null, facts: [], blocks: ["trend"] },
  { id: "blank", name: msg("Start empty"), hero: null, facts: [], blocks: [] },
] as const satisfies ReadonlyArray<{ id: string; name: string; hero: FactId | null; facts: readonly FactId[]; blocks: readonly BlockId[] }>;
export type StoryId = (typeof STORIES)[number]["id"];

/**
 * Panels that fit on each size beside a main figure and no row of figures, one row, two rows…
 * A row holds two figures, or three in the Custom look's three-across layout. A list row is half
 * as tall, so two of them take one row's room.
 */
const ROOM: Record<FormatId, number[]> = {
  portrait: [3, 2, 1, 0],
  square: [2, 1, 0],
  story: [3, 3, 2, 1, 0],
  wide: [3, 2, 2],
};
/** A main figure takes about as much room as two rows of figures. */
const HERO_ROWS = 2;

/** How many figures fit, and how many panels fit beside a given number of them. */
export function capacity(design: Pick<Design, "format" | "look" | "hero" | "custom">) {
  const perRow = design.look === "custom" ? (design.custom.columns === "3" ? 3 : 2) : 2;
  const table = ROOM[design.format];
  // Wide without a main figure: the figures fill the right column and the panels move to the left.
  if (design.format === "wide" && !design.hero) {
    return { perRow, maxFacts: Math.min(MAX_FACTS, 4 * perRow), room: () => 2 };
  }
  const spare = design.hero ? 0 : HERO_ROWS;
  const maxRows = table.length - 1 + spare;
  return {
    perRow,
    maxFacts: Math.min(MAX_FACTS, maxRows * perRow),
    room: (factCount: number) => table[Math.min(table.length - 1, Math.max(0, Math.ceil(factCount / perRow) - spare))] ?? 0,
  };
}

/** The figures and panels that fit, keeping the first ones chosen, with panels in their fixed order. */
export function fit(design: Pick<Design, "format" | "look" | "hero" | "custom" | "facts" | "blocks">) {
  const { maxFacts, room } = capacity(design);
  const facts = design.facts.slice(0, maxFacts);
  const kept = design.blocks.slice(0, room(facts.length));
  const blocks = BLOCKS.map((block) => block.id).filter((id) => kept.includes(id));
  return { facts, blocks };
}

/** Whether this period has what a panel draws. */
export function blockAvailable(block: BlockId, data: InfographicData) {
  const views = data.views.channels.some((channel) => channel.value > 0);
  if (block === "countries") return data.countries.length > 1;
  if (block === "trend") return views && data.views.labels.length > 1;
  return views;
}

/** A fact's change against the previous period as a fraction, or null when there's nothing to compare. */
export function changeOf(fact: Fact) {
  return fact.previous === null ? null : delta(fact.value, fact.previous).change;
}

/** Facts that grew, largest rise first. */
function growing(facts: Fact[]) {
  return facts
    .map((fact) => ({ fact, change: changeOf(fact) }))
    .filter((entry): entry is { fact: Fact; change: number } => entry.change !== null && entry.change > 0)
    .sort((a, b) => b.change - a.change)
    .map((entry) => entry.fact);
}

/** Whether a story has enough to show in this period. */
export function storyAvailable(story: StoryId, data: InfographicData) {
  if (story === "growth") return growing(data.facts).length > 0;
  return data.facts.length > 0;
}

/** The hero, figures and panels a story starts with, from what this period has. */
export function applyStory(story: StoryId, data: InfographicData): Pick<Design, "hero" | "facts" | "blocks" | "changes"> {
  if (story === "blank") return { hero: null, facts: [], blocks: [], changes: false };
  const has = new Set(data.facts.map((fact) => fact.id));
  const preset = STORIES.find((candidate) => candidate.id === story) ?? STORIES[0];
  let order: FactId[];
  if (story === "growth") {
    order = growing(data.facts).map((fact) => fact.id);
  } else {
    const named = ([preset.hero, ...preset.facts] as Array<FactId | null>).filter((id): id is FactId => id !== null && has.has(id));
    // Fill a thin story from the other figures of the same kind, then any.
    const group = data.facts.find((fact) => fact.id === named[0])?.group ?? data.facts[0]?.group;
    const rest = [...data.facts.filter((fact) => fact.group === group), ...data.facts].map((fact) => fact.id);
    order = [...new Set([...named, ...rest])];
  }
  const [hero, ...facts] = order;
  const blocks = preset.blocks.filter((block) => blockAvailable(block, data));
  // A story with panels starts with four figures, which leaves room for a panel on most sizes.
  const count = story === "growth" || blocks.length ? 4 : 6;
  return { hero: hero ?? data.facts[0]?.id ?? null, facts: facts.slice(0, count), blocks, changes: story === "growth" };
}

const full = new Intl.NumberFormat(uiLocale, { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat(uiLocale, { notation: "compact", maximumFractionDigits: 1 });

/** "12.9K" from ten thousand up, or every digit when `exact`. Percent facts are fractions. */
export function figure(fact: Pick<Fact, "value" | "format">, exact: boolean) {
  if (fact.format === "percent") return `${Math.round(fact.value * 100)}%`;
  if (exact || Math.abs(fact.value) < 10_000) return full.format(Math.round(fact.value));
  return compact.format(fact.value);
}

/** "+12%" or "−4%", or null without a comparison. */
export function changeText(fact: Fact) {
  if (fact.previous === null) return null;
  const change = delta(fact.value, fact.previous);
  return change.change === null ? null : { text: change.text, direction: change.direction };
}

function list(items: string[]) {
  if (uiLocale !== "en") return new Intl.ListFormat(uiLocale, { type: "conjunction" }).format(items);
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0] ?? "";
}

/**
 * The small print: how each figure shown is counted, when running totals were read, what changes
 * compare with, and the period itself when the dates are left out of the header.
 */
export function finePrint(shown: Fact[], data: InfographicData, options: { changes: boolean; blocks: BlockId[]; period?: boolean }) {
  const lines = new Set<string>();
  if (options.period === false) lines.add(msg("Figures cover {period}.", { period: data.range.periodText }));
  const views = data.facts.find((fact) => fact.id === "views");
  if (views && (options.blocks.includes("split") || options.blocks.includes("trend"))) lines.add(views.footnote);
  for (const fact of shown) if (fact.footnote) lines.add(fact.footnote);
  const totals = shown.filter((fact) => fact.totalOf).map((fact) => fact.totalOf!);
  if (totals.length) {
    const values = { figures: list(totals), date: data.range.asOf };
    const sentence = totals.length > 1 ? msg("{figures} are totals on {date}.", values) : msg("{figures} is the total on {date}.", values);
    lines.add(sentence.charAt(0).toUpperCase() + sentence.slice(1));
  }
  if (options.blocks.includes("countries")) lines.add(msg("Countries are shares of website visits."));
  if (options.changes && shown.some((fact) => changeText(fact)) && data.range.previousText) lines.add(msg("Changes compare with {period}.", { period: data.range.previousText }));
  return [...lines];
}

/** A channel's fixed hue for a light or a dark background, or the look's own ink for a figure across channels. */
export function inkOf(channel: InkChannel | null, mode: Mode, fallback: string) {
  return channel ? CHANNEL_INKS[channel][mode] : fallback;
}

/** What each person's browser keeps between visits. Which figures to show depends on the period, so it isn't kept. */
export type Prefs = Pick<Design, "look" | "format" | "mode" | "exact" | "show" | "custom" | "org" | "message" | "website">;

export const DEFAULT_PREFS: Prefs = {
  look: "paper",
  format: "portrait",
  mode: "auto",
  exact: false,
  show: { org: true, title: true, period: true, message: true, website: true },
  custom: DEFAULT_CUSTOM,
  org: "Gathered Type",
  message: msg("Thank you for praying and partnering with us!"),
  website: "",
};

/** Earlier defaults. A browser that saved one of these never chose it, so it gets today's default. */
const RETIRED_MESSAGES = ["Thank you for praying and giving."];

/** Only what differs from the defaults is kept, so a later change of default reaches everyone who didn't change it. */
export function prefsToSave(prefs: Prefs, defaults = DEFAULT_PREFS): Partial<Prefs> {
  return Object.fromEntries(
    Object.entries(prefs).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(defaults[key as keyof Prefs])),
  ) as Partial<Prefs>;
}

export const TEXT_LIMITS = { org: 40, title: 60, message: 90, website: 40 } as const;

function pick<T extends string>(options: ReadonlyArray<{ id: T }>, value: unknown, fallback: T): T {
  return options.find((option) => option.id === value)?.id ?? fallback;
}

/** Saved choices, each kept only when it is still one this page offers. */
export function restorePrefs(saved: unknown, defaults = DEFAULT_PREFS): Prefs {
  if (!saved || typeof saved !== "object") return defaults;
  const value = saved as Partial<Record<keyof Prefs, unknown>>;
  const text = (key: "org" | "message" | "website") => (typeof value[key] === "string" ? (value[key] as string).slice(0, TEXT_LIMITS[key]) : defaults[key]);
  const show = (value.show && typeof value.show === "object" ? value.show : {}) as Record<string, unknown>;
  const custom = (value.custom && typeof value.custom === "object" ? value.custom : {}) as Record<string, unknown>;
  return {
    look: pick(LOOKS, value.look, defaults.look),
    format: FORMAT_IDS.find((id) => id === value.format) ?? defaults.format,
    mode: pick(MODES, value.mode, defaults.mode),
    exact: typeof value.exact === "boolean" ? value.exact : defaults.exact,
    show: Object.fromEntries(PARTS.map(({ id }) => [id, typeof show[id] === "boolean" ? show[id] : true])) as Record<PartId, boolean>,
    custom: Object.fromEntries((Object.keys(CUSTOM_OPTIONS) as CustomKey[]).map((key) => [key, pick(CUSTOM_OPTIONS[key], custom[key], DEFAULT_CUSTOM[key])])) as CustomStyle,
    org: text("org"),
    message: RETIRED_MESSAGES.includes(text("message")) ? defaults.message : text("message"),
    website: text("website"),
  };
}

/**
 * Each look's background in each mode, which the export fills behind the image. The Custom look's
 * comes from its tone. These match the stylesheet.
 */
const BACKGROUNDS: Record<Exclude<LookId, "custom">, Record<Mode, string>> = {
  paper: { light: "#f7f1e6", dark: "#1c1915" },
  bento: { light: "#efeee9", dark: "#0d0d0c" },
  field: { light: "#ecebe6", dark: "#141413" },
  riso: { light: "#f8f4eb", dark: "#171614" },
  night: { light: "#f4f4f1", dark: "#07080d" },
};
const TONES: Record<CustomStyle["tone"], Record<Mode, string>> = {
  neutral: { light: "#ffffff", dark: "#0f0f0f" },
  warm: { light: "#f8f3ea", dark: "#1b1713" },
  cool: { light: "#eef1f4", dark: "#0d1218" },
};

export function backgroundOf(design: Pick<Design, "look" | "mode" | "custom">) {
  const mode = modeOf(design);
  return design.look === "custom" ? TONES[design.custom.tone][mode] : BACKGROUNDS[design.look][mode];
}
