"use client";

import { msg, uiLocale } from "@/i18n";
import { useIdentity } from "@/components/identity-context";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { ArrowDown, ArrowUp, Copy, Download, RotateCcw, Share2, X } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import type { FactGroup, FactId, InfographicData } from "@/data/infographic-types";
import { cn } from "@/lib/utils";
import { canCopyImage, canShareFiles, copyImage, download, fileName, renderImage, shareImage, type ImageType } from "./export";
import { LOOK_COMPONENTS } from "./looks";
import {
  applyStory, backgroundOf, blockAvailable, BLOCKS, capacity, CUSTOM_OPTIONS, DEFAULT_PREFS, figure, finePrint, fit, FORMAT_IDS, FORMATS, LOOKS,
  MAX_FACTS, MODES, prefsToSave, restorePrefs, STORIES, storyAvailable, TEXT_LIMITS, type BlockId, type CustomKey, type Design, type PartId, type StoryId,
} from "./model";
import { useSavedPrefs } from "./prefs";
import "./infographic.css";

const GROUPS: Array<{ id: FactGroup; name: string }> = [
  { id: "people", name: msg("People") },
  { id: "reach", name: msg("Views and visits") },
  { id: "video", name: msg("Video") },
  { id: "books", name: msg("Books and listening") },
  { id: "community", name: msg("Community") },
];

/** The Custom look's choices, in the order the panel lists them. */
const CUSTOM_GROUPS: Array<{ key: CustomKey; name: string }> = [
  { key: "type", name: msg("Typeface") },
  { key: "figures", name: msg("Figures") },
  { key: "columns", name: msg("Layout") },
  { key: "tone", name: msg("Background") },
  { key: "corners", name: msg("Corners") },
  { key: "align", name: msg("Alignment") },
  { key: "texture", name: msg("Texture") },
  { key: "chart", name: msg("Views per day") },
  { key: "split", name: msg("Views by channel") },
];

const noChange = () => () => {};
const useBrowser = <T,>(read: () => T, server: T) => useSyncExternalStore(noChange, read, () => server);
const onResize = (notify: () => void) => {
  window.addEventListener("resize", notify);
  return () => window.removeEventListener("resize", notify);
};

function Group({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-[13px] font-medium">{label}</legend>
      {children}
      {hint ? <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p> : null}
    </fieldset>
  );
}

const choice = "has-[:focus-visible]:ring-ring/60 flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition-colors has-[:focus-visible]:ring-2 has-[:checked]:border-foreground/70 has-[:checked]:bg-muted has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45";
const field = "bg-surface w-full rounded-md border px-2.5 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60";
const iconButton = "text-muted-foreground hover:text-foreground hover:bg-muted grid size-7 shrink-0 place-items-center rounded-md disabled:pointer-events-none disabled:opacity-30";

/** A row of small exclusive choices, like a segmented control built from radios. */
function Options<T extends string>({ name, options, value, onChange }: { name: string; options: ReadonlyArray<{ id: T; name: string }>; value: T; onChange: (value: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <label key={option.id} className={cn(choice, "px-2.5 py-1.5")}>
          <input type="radio" name={name} className="sr-only" checked={value === option.id} onChange={() => onChange(option.id)} />
          {option.name}
        </label>
      ))}
    </div>
  );
}

function Shown({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="text-muted-foreground flex cursor-pointer items-center gap-1.5 text-xs">
      <input type="checkbox" className="accent-foreground size-3.5" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={msg("Show {label}", { label: label.toLocaleLowerCase(uiLocale) })} />{msg("Show")}</label>
  );
}

function TextField({ id, label, value, max, onChange, multiline, shown, onShown }: {
  id: string;
  label: string;
  value: string;
  max: number;
  onChange: (value: string) => void;
  multiline?: boolean;
  shown: boolean;
  onShown: (on: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-[13px] font-medium">{label}</span>
        <Shown label={label} checked={shown} onChange={onShown} />
      </div>
      <label className={cn("flex flex-col gap-1", !shown && "opacity-55")}>
        <span className="sr-only">{label}</span>
        {multiline
          ? <textarea id={id} className={cn(field, "min-h-16 resize-y")} value={value} maxLength={max} onChange={(event) => onChange(event.target.value)} />
          : <input id={id} className={field} value={value} maxLength={max} onChange={(event) => onChange(event.target.value)} />}
        <span className="text-muted-foreground self-end text-[11px] tabular-nums">{value.length}/{max}</span>
      </label>
    </div>
  );
}

/** The canvas drawn at its real size and scaled down to fit the preview column. */
function Preview({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const tall = useSyncExternalStore(onResize, () => window.innerHeight, () => 900) * 0.74;
  const scale = available ? Math.min(1, available / width, tall / height) : 0;
  return (
    <div ref={box} className="w-full">
      <div className="relative mx-auto overflow-hidden rounded-md shadow-[0_1px_2px_rgb(0_0_0/12%),0_12px_32px_rgb(0_0_0/14%)]" style={{ width: width * scale, height: height * scale, visibility: scale ? "visible" : "hidden" }}>
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `scale(${scale})` }}>{children}</div>
      </div>
    </div>
  );
}

function LookThumb({ id }: { id: Design["look"] }) {
  return <span className={`ig-thumb ig-thumb-${id}`} aria-hidden="true"><i /><i /><i /></span>;
}

const tabStyle = "text-muted-foreground data-selected:bg-surface data-selected:text-foreground h-7 flex-1 cursor-pointer rounded-md px-2.5 text-[13px] font-medium data-selected:shadow-sm";

export function InfographicStudio({ data }: { data: InfographicData }) {
  const { organization, website } = useIdentity();
  const defaults = { ...DEFAULT_PREFS, org: organization.slice(0, TEXT_LIMITS.org), website: website.slice(0, TEXT_LIMITS.website) };
  const [prefs, savePrefs] = useSavedPrefs((saved) => restorePrefs(saved, defaults), (prefs) => prefsToSave(prefs, defaults));
  const [tab, setTab] = useState("content");
  /** Clicking words on the image opens the Words tab at that field. */
  const editAt = (event: MouseEvent<HTMLDivElement>) => {
    const part = (event.target as Element).closest("[data-edit]")?.getAttribute("data-edit");
    if (!part) return;
    setTab("words");
    // The tab's panel appears on this render, so focus once it has painted.
    setTimeout(() => document.getElementById(`ig-field-${part}`)?.focus(), 30);
  };
  const [story, setStory] = useState<StoryId>("people");
  const [content, setContent] = useState(() => ({ ...applyStory("people", data), title: data.range.title }));
  const [scale, setScale] = useState(1);
  const [status, setStatus] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const copyable = useBrowser(canCopyImage, false);
  const shareable = useBrowser(canShareFiles, false);

  const design: Design = { ...content, ...prefs };
  const byId = useMemo(() => new Map(data.facts.map((fact) => [fact.id, fact])), [data.facts]);
  const hero = (design.hero && byId.get(design.hero)) || null;
  const chosen = design.facts.filter((id) => id !== hero?.id && byId.has(id));
  const shape = { ...design, hero: hero?.id ?? null };
  const { maxFacts, room } = capacity(shape);
  const fitted = fit({ ...shape, facts: chosen, blocks: design.blocks.filter((block) => blockAvailable(block, data)) });
  const facts = fitted.facts.map((id) => byId.get(id)!);
  const size = FORMATS[design.format];
  const panelRoom = room(facts.length);
  const comparable = Boolean(data.range.previousText);
  const unchosen = data.facts.filter((fact) => fact.id !== hero?.id && !chosen.includes(fact.id));

  const pickStory = (id: StoryId) => {
    setStory(id);
    setContent((current) => ({ ...current, ...applyStory(id, data) }));
  };
  const setFacts = (next: FactId[]) => setContent((current) => ({ ...current, facts: next }));
  const move = (index: number, by: number) => {
    const next = [...chosen];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setFacts(next);
  };
  const toggleBlock = (id: BlockId, on: boolean) =>
    setContent((current) => ({ ...current, blocks: on ? [...current.blocks.filter((block) => block !== id), id] : current.blocks.filter((block) => block !== id) }));
  const show = (part: PartId, on: boolean) => savePrefs({ show: { ...prefs.show, [part]: on } });

  const name = (type: ImageType) => fileName(design.title || data.range.title, design.format, type, organization);
  const render = (type: ImageType) => {
    if (!canvas.current) return Promise.reject(new Error(msg("The preview isn't ready yet.")));
    return renderImage(canvas.current, { width: size.width, height: size.height, scale, type, background: backgroundOf(design) });
  };

  const run = async (what: string, action: () => Promise<string>) => {
    setBusy(true);
    setStatus({ tone: "info", text: `${what}…` });
    try {
      setStatus({ tone: "info", text: await action() });
    } catch (error) {
      // A closed share sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") setStatus(null);
      else setStatus({ tone: "error", text: msg("Couldn't finish: {error}", { error: error instanceof Error ? error.message : msg("something went wrong") }) });
    } finally {
      setBusy(false);
    }
  };

  if (!data.facts.length) {
    return (
      <div className="bg-card text-muted-foreground rounded-xl px-6 py-14 text-center text-sm elevation-panel">{msg("Nothing has been collected for this period yet. Choose a longer period, or connect a source on the Sources page.")}</div>
    );
  }

  const Look = LOOK_COMPONENTS[design.look];
  const notes = finePrint(hero ? [hero, ...facts] : facts, data, { changes: design.changes, blocks: fitted.blocks, period: design.show.period });
  const pixels = `${size.width * scale} × ${size.height * scale} px`;
  const hidden = chosen.length - facts.length;

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <Tabs value={tab} onValueChange={(value) => setTab(String(value))} className="order-2 flex min-w-0 flex-col gap-5 lg:order-1">
        <TabsList aria-label={msg("Infographic settings")} className="bg-muted flex gap-0.5 rounded-lg p-0.5">
          <TabsTab value="content" className={tabStyle}>{msg("Content")}</TabsTab>
          <TabsTab value="design" className={tabStyle}>{msg("Design")}</TabsTab>
          <TabsTab value="words" className={tabStyle}>{msg("Words")}</TabsTab>
        </TabsList>

        <TabsPanel value="content" className="flex flex-col gap-6">
          <Group label={msg("Start from")} hint="A starting point picks the main figure, the others and the panels. Change any of them below.">
            <div className="grid grid-cols-2 gap-2">
              {STORIES.map((option) => (
                <label key={option.id} className={choice}>
                  <input type="radio" name="story" className="sr-only" checked={story === option.id} disabled={!storyAvailable(option.id, data)} onChange={() => pickStory(option.id)} />
                  {option.name}
                </label>
              ))}
            </div>
          </Group>

          <Group label={msg("Main figure")} hint={hero ? undefined : "Without a main figure, the figures share the page as equals."}>
            <select className={cn(field, "py-2")} value={hero?.id ?? ""} aria-label={msg("Main figure")}
              onChange={(event) => {
                const next = (event.target.value || null) as FactId | null;
                setContent((current) => ({ ...current, hero: next, facts: current.facts.filter((id) => id !== next) }));
              }}>
              <option value="">{msg("No main figure")}</option>
              {GROUPS.map((group) => (
                <optgroup key={group.id} label={group.name}>
                  {data.facts.filter((fact) => fact.group === group.id).map((fact) => <option key={fact.id} value={fact.id}>{fact.label} · {figure(fact, design.exact)}</option>)}
                </optgroup>
              ))}
            </select>
          </Group>

          <Group
            label={msg("Figures · {count} of {max}", { count: facts.length, max: maxFacts })}
            hint={hidden > 0
              ? msg("{size} has room for {max} here, so {hidden} won’t appear. {options}", { size: size.name, max: maxFacts, hidden, options: design.look === "custom" ? msg("Remove some, drop the main figure, use 3 across or pick a taller size.") : msg("Remove some, drop the main figure or pick a taller size.") })
              : msg("{size} has room for {max} {placement}.", { size: size.name, max: maxFacts, placement: hero ? msg("beside the main figure") : msg("without a main figure") })}
          >
            {chosen.length ? (
              <ol className="flex flex-col gap-1">
                {chosen.map((id, index) => {
                  const fact = byId.get(id)!;
                  return (
                    <li key={id} className={cn("flex items-center gap-1 rounded-md border py-1 pr-1 pl-2.5 text-[13px]", index >= maxFacts && "opacity-50")}>
                      <span className="text-muted-foreground w-4 shrink-0 text-xs tabular-nums">{index + 1}</span>
                      <span className="min-w-0 flex-1 truncate">{fact.label}</span>
                      {index >= maxFacts ? <span className="text-muted-foreground shrink-0 text-xs">{msg("no room")}</span> : <span className="text-muted-foreground shrink-0 tabular-nums">{figure(fact, design.exact)}</span>}
                      <button type="button" className={iconButton} disabled={index === 0} onClick={() => move(index, -1)} aria-label={msg("Move {label} up", { label: fact.label })}><ArrowUp className="size-3.5" /></button>
                      <button type="button" className={iconButton} disabled={index === chosen.length - 1} onClick={() => move(index, 1)} aria-label={msg("Move {label} down", { label: fact.label })}><ArrowDown className="size-3.5" /></button>
                      <button type="button" className={iconButton} onClick={() => setFacts(chosen.filter((other) => other !== id))} aria-label={msg("Remove {label}", { label: fact.label })}><X className="size-3.5" /></button>
                    </li>
                  );
                })}
              </ol>
            ) : <p className="text-muted-foreground rounded-md border border-dashed px-3 py-3 text-center text-[13px]">{msg("No figures yet. Add one below.")}</p>}
            <select className={cn(field, "py-2")} value="" disabled={!unchosen.length || chosen.length >= MAX_FACTS} aria-label={msg("Add a figure")}
              onChange={(event) => event.target.value && setFacts([...chosen, event.target.value as FactId])}>
              <option value="">{unchosen.length ? msg("Add a figure…") : msg("Every figure is on the page")}</option>
              {GROUPS.map((group) => {
                const options = unchosen.filter((fact) => fact.group === group.id);
                return options.length ? (
                  <optgroup key={group.id} label={group.name}>
                    {options.map((fact) => <option key={fact.id} value={fact.id}>{fact.label} · {figure(fact, design.exact)}</option>)}
                  </optgroup>
                ) : null;
              })}
            </select>
          </Group>

          <Group label={msg("Panels")} hint={msg("{size} has room for {panels} beside {figures}.", { size: size.name, panels: panelRoom === 0 ? msg("no panels") : panelRoom === 1 ? msg("1 panel") : msg("{count} panels", { count: panelRoom }), figures: facts.length === 1 ? msg("1 figure") : msg("{count} figures", { count: facts.length }) })}>
            {BLOCKS.map((block) => {
              const available = blockAvailable(block.id, data);
              const on = fitted.blocks.includes(block.id);
              const wanted = design.blocks.includes(block.id);
              return (
                <label key={block.id} className="flex cursor-pointer items-center gap-2 px-1 py-1 text-[13px] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
                  <input type="checkbox" className="accent-foreground size-3.5" checked={on} disabled={!available || (!on && fitted.blocks.length >= panelRoom)}
                    onChange={(event) => toggleBlock(block.id, event.target.checked)} />
                  {block.name}
                  {wanted && !on && available ? <span className="text-muted-foreground text-xs">{msg("no room")}</span> : null}
                </label>
              );
            })}
          </Group>

          <Group label={msg("Numbers")}>
            <label className="flex cursor-pointer items-center gap-2 px-1 text-[13px] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
              <input type="checkbox" className="accent-foreground size-3.5" checked={design.changes && comparable} disabled={!comparable}
                onChange={(event) => setContent((current) => ({ ...current, changes: event.target.checked }))} />
              {comparable ? msg("Show the change since {period}", { period: data.range.previousText ?? "" }) : msg("Show the change (this period has nothing to compare with)")}
            </label>
            <label className="flex cursor-pointer items-center gap-2 px-1 text-[13px]">
              <input type="checkbox" className="accent-foreground size-3.5" checked={design.exact} onChange={(event) => savePrefs({ exact: event.target.checked })} />{msg("Every digit (12,874 instead of 12.9K)")}</label>
          </Group>
        </TabsPanel>

        <TabsPanel value="design" className="flex flex-col gap-6">
          <Group label={msg("Look")}>
            <div className="grid grid-cols-1 gap-2">
              {LOOKS.map((look) => (
                <label key={look.id} className={cn(choice, "gap-3")}>
                  <input type="radio" name="look" className="sr-only" checked={design.look === look.id} onChange={() => savePrefs({ look: look.id })} />
                  <LookThumb id={look.id} />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">{look.name}</span>
                    <span className="text-muted-foreground text-xs">{look.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </Group>

          <Group label={msg("Mode")} hint={design.mode === "auto" ? msg("Look's own: Night is dark, the others are light.") : undefined}>
            <Options name="mode" options={MODES} value={design.mode} onChange={(mode) => savePrefs({ mode })} />
          </Group>

          <Group label={msg("Size")}>
            <div className="grid grid-cols-2 gap-2">
              {FORMAT_IDS.map((id) => {
                const format = FORMATS[id];
                return (
                  <label key={id} className={cn(choice, "items-start")}>
                    <input type="radio" name="format" className="sr-only" checked={design.format === id} onChange={() => savePrefs({ format: id })} />
                    <span className="border-foreground/50 mt-0.5 shrink-0 rounded-[3px] border-[1.5px]" style={{ width: 18 * Math.min(1, format.width / format.height), height: 18 * Math.min(1, format.height / format.width) }} aria-hidden="true" />
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium">{format.name}</span>
                      <span className="text-muted-foreground text-xs leading-snug">{format.detail}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </Group>
          {design.look === "custom" ? (
            <div className="bg-muted/40 flex flex-col gap-5 rounded-xl border p-4">
              <p className="text-[13px] font-medium">{msg("Custom look")}</p>
              {CUSTOM_GROUPS.map(({ key, name }) => (
                <Group key={key} label={name}>
                  <Options name={`custom-${key}`} options={CUSTOM_OPTIONS[key]} value={design.custom[key]}
                    onChange={(value) => savePrefs({ custom: { ...design.custom, [key]: value } })} />
                </Group>
              ))}
            </div>
          ) : null}
        </TabsPanel>

        <TabsPanel value="words" className="flex flex-col gap-5">
          <TextField id="ig-field-org" label={msg("Name")} value={design.org} max={TEXT_LIMITS.org} onChange={(org) => savePrefs({ org })} shown={design.show.org} onShown={(on) => show("org", on)} />
          <TextField id="ig-field-title" label={msg("Title")} value={design.title} max={TEXT_LIMITS.title} onChange={(title) => setContent((current) => ({ ...current, title }))} shown={design.show.title} onShown={(on) => show("title", on)} />
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium">{msg("Dates")}</span>
              <Shown label={msg("Dates")} checked={design.show.period} onChange={(on) => show("period", on)} />
            </div>
            <p className={cn("text-muted-foreground text-[13px]", !design.show.period && "opacity-55")}>{data.range.periodText}</p>
          </div>
          <TextField id="ig-field-message" label={msg("Message")} value={design.message} max={TEXT_LIMITS.message} multiline onChange={(message) => savePrefs({ message })} shown={design.show.message} onShown={(on) => show("message", on)} />
          <TextField id="ig-field-website" label={msg("Website")} value={design.website} max={TEXT_LIMITS.website} onChange={(website) => savePrefs({ website })} shown={design.show.website} onShown={(on) => show("website", on)} />
          <p className="text-muted-foreground text-xs leading-relaxed">{msg("The fine print always shows. It says how the figures are counted")}{design.show.period ? "" : msg(", and names the period while the dates are hidden")}.
          </p>
          <button type="button" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 self-start text-xs underline-offset-4 hover:underline"
            onClick={() => {
              savePrefs({ org: defaults.org, message: defaults.message, website: defaults.website, show: defaults.show });
              setContent((current) => ({ ...current, title: data.range.title }));
            }}>
            <RotateCcw className="size-3" aria-hidden="true" />{" "}{msg("Restore the default words")}</button>
        </TabsPanel>
      </Tabs>

      <div className="order-1 flex min-w-0 flex-col gap-3 lg:sticky lg:top-24 lg:order-2">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy} onClick={() => run(msg("Drawing the PNG"), async () => { download(await render("image/png"), name("image/png")); return msg("Downloaded {file}", { file: name("image/png") }); })}
            className="bg-primary text-primary-foreground inline-flex h-9 items-center gap-2 rounded-md px-3.5 text-[13px] font-medium disabled:opacity-60">
            <Download className="size-4" aria-hidden="true" />{" "}{msg("Download PNG")}</button>
          <button type="button" disabled={busy} onClick={() => run(msg("Drawing the JPEG"), async () => { download(await render("image/jpeg"), name("image/jpeg")); return msg("Downloaded {file}", { file: name("image/jpeg") }); })}
            className="bg-secondary inline-flex h-9 items-center gap-2 rounded-md border px-3 text-[13px] font-medium disabled:opacity-60">{msg("JPEG")}</button>
          {copyable ? (
            <button type="button" disabled={busy} onClick={() => run(msg("Copying"), async () => { await copyImage(render("image/png")); return msg("Copied. Paste it into a post or an email."); })}
              className="bg-secondary inline-flex h-9 items-center gap-2 rounded-md border px-3 text-[13px] font-medium disabled:opacity-60">
              <Copy className="size-4" aria-hidden="true" />{" "}{msg("Copy")}</button>
          ) : null}
          {shareable ? (
            <button type="button" disabled={busy} onClick={() => run(msg("Opening the share sheet"), async () => { await shareImage(await render("image/png"), name("image/png"), design.title); return msg("Shared."); })}
              className="bg-secondary inline-flex h-9 items-center gap-2 rounded-md border px-3 text-[13px] font-medium disabled:opacity-60">
              <Share2 className="size-4" aria-hidden="true" />{" "}{msg("Share")}</button>
          ) : null}
          <label className="text-muted-foreground ml-auto flex items-center gap-2 text-xs">{msg("Resolution")}<select className="bg-surface text-foreground rounded-md border px-2 py-1 text-xs" value={scale} onChange={(event) => setScale(Number(event.target.value))}>
              <option value={1}>{msg("1× for social posts")}</option>
              <option value={2}>{msg("2× for print")}</option>
            </select>
          </label>
        </div>
        <p className={cn("min-h-5 text-xs", status?.tone === "error" ? "text-bad" : "text-muted-foreground")} role="status" aria-live="polite">
          {status?.text ?? [msg("{size} · {pixels} · JPEG files are smaller, for email", { size: size.name, pixels }), data.demo ? msg("demo numbers are marked on the image") : null].filter(Boolean).join(" · ")}
        </p>
        <Preview width={size.width} height={size.height}>
          <div className="ig-preview" onClick={editAt}>
            <Look data={data} design={design} hero={hero} facts={facts} blocks={fitted.blocks} notes={notes} canvasRef={canvas} />
          </div>
        </Preview>
        <p className="text-muted-foreground text-xs">{msg("Click the name, title, message or website on the image to change the words.")}</p>
      </div>
    </div>
  );
}
