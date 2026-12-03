"use client";

import { msg } from "@/i18n";
import type { CSSProperties, ReactNode, Ref } from "react";
import { CHANNEL_INKS, type InkChannel } from "@/config/channels";
import type { Fact, InfographicData } from "@/data/infographic-types";
import { figure, inkOf, modeOf, type BlockId, type Design, type LookId, type Mode } from "./model";
import { Canvas, Change, Countries, Fit, Grain, Split, Swatch, Trend, type SplitVariant, type TrendVariant } from "./parts";

export interface LookProps {
  data: InfographicData;
  design: Design;
  /** The main figure, or null for a grid of equals. */
  hero: Fact | null;
  facts: Fact[];
  blocks: BlockId[];
  notes: string[];
  canvasRef?: Ref<HTMLDivElement>;
}

const BLOCK_TITLES: Record<BlockId, string> = {
  split: "Views by channel",
  trend: "Views per day",
  countries: "Where website visits came from",
};

function Blocks({ data, blocks, mode, split, trend, title = (id) => BLOCK_TITLES[id] }: Pick<LookProps, "data" | "blocks"> & {
  mode: Mode;
  split: SplitVariant;
  trend: TrendVariant;
  title?: (id: BlockId, index: number) => ReactNode;
}) {
  if (!blocks.length) return null;
  return (
    <div className="ig-blocks" data-trend={blocks.includes("trend") || undefined}>
      {blocks.map((block, index) =>
        block === "split" ? <Split key={block} views={data.views} variant={split} mode={mode} title={title(block, index)} />
          // The chart's outline takes the look's text color.
          : block === "trend" ? <Trend key={block} views={data.views} variant={trend} mode={mode} ink="currentColor" title={title(block, index)} />
            : <Countries key={block} countries={data.countries} title={title(block, index)} />,
      )}
    </div>
  );
}

/** The name, the dates and the title, each only when it is shown and has words. */
function Head({ design, data, between }: { design: Design; data: InfographicData; between?: ReactNode }) {
  const org = design.show.org && design.org.trim() ? design.org : null;
  const period = design.show.period ? data.range.periodText : null;
  const title = design.show.title && design.title.trim() ? design.title : null;
  if (!org && !period && !title) return null;
  return (
    <header className="ig-head">
      {org || period ? (
        <div className="ig-masthead">
          <span className="ig-org" data-edit="org">{org}</span>
          {between}
          <span className="ig-period">{period}</span>
        </div>
      ) : null}
      {title ? <h1 className="ig-title" data-edit="title"><Fit text={title} /></h1> : null}
    </header>
  );
}

function Foot({ design, notes }: { design: Design; notes: string[] }) {
  const website = design.show.website && design.website.trim() ? design.website : null;
  if (!website && !notes.length) return null;
  return (
    <footer className="ig-foot">
      {website ? <span className="ig-website" data-edit="website">{website}</span> : null}
      {notes.length ? <ul className="ig-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
    </footer>
  );
}

function Message({ design }: { design: Design }) {
  return design.show.message && design.message.trim() ? <p className="ig-message" data-edit="message">{design.message}</p> : null;
}

function frame(look: LookId, props: LookProps) {
  return {
    look,
    format: props.design.format,
    mode: modeOf(props.design),
    demo: props.data.demo,
    blockCount: props.blocks.length,
    factCount: props.facts.length,
    canvasRef: props.canvasRef,
  };
}

/** Text on a tile of a channel's ink. Light inks: white where the ink is dark enough. Dark inks all take near-black. */
const ON_LIGHT_INK: Record<InkChannel, string> = { web: "#ffffff", search: "#ffffff", youtube: "#161514", facebook: "#161514", app: "#161514", shop: "#161514" };
const onInk = (channel: InkChannel, mode: Mode) => (mode === "light" ? ON_LIGHT_INK[channel] : "#0e0e0d");

/* ---------- Paper: warm stock, serif figures, a pencil underline ---------- */

function Underline({ color }: { color: string }) {
  return (
    <svg className="ig-underline" viewBox="0 0 400 24" preserveAspectRatio="none" aria-hidden="true">
      <path d="M3 15 C 52 7, 104 19, 160 12 S 268 5, 322 13 S 380 16, 397 9" fill="none" stroke={color} strokeWidth="5.5" strokeLinecap="round" />
    </svg>
  );
}

function Paper(props: LookProps) {
  const { data, design, hero, facts, blocks, notes } = props;
  const mode = modeOf(design);
  return (
    <Canvas
      {...frame("paper", props)}
      decor={<Grain />}
      head={<Head design={design} data={data} />}
      hero={hero ? (
        <section className="ig-hero">
          <Fit className="ig-hero-value" text={figure(hero, design.exact)} />
          <p className="ig-hero-label">
            <span>{hero.label}</span>
            <Underline color={inkOf(hero.channel, mode, "currentColor")} />
          </p>
          {design.changes ? <Change fact={hero} words className="ig-hero-change" /> : null}
        </section>
      ) : null}
      facts={facts.length ? (
        <section className="ig-facts">
          {facts.map((fact) => (
            <article key={fact.id} className="ig-fact">
              <div className="ig-fact-top"><Fit className="ig-fact-value" text={figure(fact, design.exact)} />{design.changes ? <Change fact={fact} /> : null}</div>
              <p className="ig-fact-label"><Swatch fact={fact} mode={mode} />{fact.label}</p>
            </article>
          ))}
        </section>
      ) : null}
      blocks={<Blocks data={data} blocks={blocks} mode={mode} split="ledger" trend="area" />}
      message={<Message design={design} />}
      foot={<Foot design={design} notes={notes} />}
    />
  );
}

/* ---------- Bento: tiles in each channel's color ---------- */

function Bento(props: LookProps) {
  const { data, design, hero, facts, blocks, notes } = props;
  const mode = modeOf(design);
  const tile = (fact: Fact): CSSProperties | undefined => (fact.channel ? { background: CHANNEL_INKS[fact.channel][mode], color: onInk(fact.channel, mode) } : undefined);
  return (
    <Canvas
      {...frame("bento", props)}
      head={<Head design={design} data={data} />}
      hero={hero ? (
        <section className="ig-hero">
          <div className="ig-hero-top">
            <p className="ig-hero-label">{hero.label}</p>
            {design.changes ? <Change fact={hero} words className="ig-hero-change" /> : null}
          </div>
          <Fit className="ig-hero-value" text={figure(hero, design.exact)} />
          {hero.channel ? <i className="ig-hero-ink" style={{ background: CHANNEL_INKS[hero.channel][mode] }} aria-hidden="true" /> : null}
        </section>
      ) : null}
      facts={facts.length ? (
        <section className="ig-facts">
          {facts.map((fact) => (
            <article key={fact.id} className="ig-fact" data-channel={fact.channel ?? "all"} style={tile(fact)}>
              <div className="ig-fact-top">
                <p className="ig-fact-label">{fact.label}</p>
                {design.changes ? <Change fact={fact} /> : null}
              </div>
              <Fit className="ig-fact-value" text={figure(fact, design.exact)} />
            </article>
          ))}
        </section>
      ) : null}
      blocks={<Blocks data={data} blocks={blocks} mode={mode} split="bar" trend="bars" />}
      message={<Message design={design} />}
      foot={<Foot design={design} notes={notes} />}
    />
  );
}

/* ---------- Field guide: numbered entries, small technical type ---------- */

const two = (index: number) => String(index).padStart(2, "0");

function Field(props: LookProps) {
  const { data, design, hero, facts, blocks, notes } = props;
  const mode = modeOf(design);
  const report = data.range.asOf.replace(/,/g, "");
  // Panels are numbered after the main figure, which is Fig. 1 when there is one.
  const firstFigure = hero ? 2 : 1;
  return (
    <Canvas
      {...frame("field", props)}
      decor={<><div className="ig-gridlines" aria-hidden="true" /><span className="ig-crop ig-crop-tl" /><span className="ig-crop ig-crop-tr" /><span className="ig-crop ig-crop-bl" /><span className="ig-crop ig-crop-br" /></>}
      head={<Head design={design} data={data} between={<span>{msg("Field report")}</span>} />}
      hero={hero ? (
        <section className="ig-hero">
          <p className="ig-fig">{msg("Fig. 1")}{" "}<span>{report}</span></p>
          <Fit className="ig-hero-value" text={figure(hero, design.exact)} />
          <p className="ig-hero-label"><Swatch fact={hero} mode={mode} />{hero.label}{design.changes ? <Change fact={hero} words className="ig-hero-change" /> : null}</p>
        </section>
      ) : null}
      facts={facts.length ? (
        <section className="ig-facts">
          {facts.map((fact, index) => (
            <article key={fact.id} className="ig-fact">
              <div className="ig-fact-top"><span className="ig-index">{msg("No.")}{" "}{two(index + 1)}</span><Swatch fact={fact} mode={mode} /></div>
              <Fit className="ig-fact-value" text={figure(fact, design.exact)} />
              <p className="ig-fact-label">{fact.label}{design.changes ? <Change fact={fact} /> : null}</p>
            </article>
          ))}
        </section>
      ) : null}
      blocks={<Blocks data={data} blocks={blocks} mode={mode} split="waffle" trend="ticks" title={(id, index) => <><span className="ig-fig">{msg("Fig.")}{" "}{index + firstFigure}</span> {BLOCK_TITLES[id]}</>} />}
      message={<Message design={design} />}
      foot={<Foot design={design} notes={notes} />}
    />
  );
}

/* ---------- Riso: two inks, halftone and grain ---------- */

function Riso(props: LookProps) {
  const { data, design, hero, facts, blocks, notes } = props;
  const mode = modeOf(design);
  // The second pass is the main figure's channel; a figure across channels prints its offset in grey.
  const grey = mode === "light" ? "#9b9a97" : "#5f5d59";
  const second = hero?.channel ? CHANNEL_INKS[hero.channel][mode] : grey;
  return (
    <Canvas
      {...frame("riso", props)}
      decor={<><div className="ig-riso-stamp" style={{ "--ink": second } as CSSProperties} aria-hidden="true" /><Grain /></>}
      head={<Head design={design} data={data} />}
      hero={hero ? (
        <section className="ig-hero" style={{ "--second": second } as CSSProperties}>
          <Fit className="ig-hero-value" text={figure(hero, design.exact)} />
          <p className="ig-hero-label">{hero.label}{design.changes ? <Change fact={hero} words className="ig-hero-change" /> : null}</p>
        </section>
      ) : null}
      facts={facts.length ? (
        <section className="ig-facts">
          {facts.map((fact) => (
            <article key={fact.id} className="ig-fact" style={{ "--second": inkOf(fact.channel, mode, grey) } as CSSProperties}>
              <span className="ig-dots" aria-hidden="true" />
              <Fit className="ig-fact-value" text={figure(fact, design.exact)} />
              <p className="ig-fact-label">{fact.label}{design.changes ? <Change fact={fact} /> : null}</p>
            </article>
          ))}
        </section>
      ) : null}
      blocks={<Blocks data={data} blocks={blocks} mode={mode} split="circles" trend="halftone" />}
      message={<Message design={design} />}
      foot={<Foot design={design} notes={notes} />}
    />
  );
}

/* ---------- Night: each channel's glow, on dark or on light ---------- */

/** "#3987e5" at 50% as "rgb(57 135 229 / 0.5)". */
function alpha(hex: string, amount: number) {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${red} ${green} ${blue} / ${amount})`;
}

function Night(props: LookProps) {
  const { data, design, hero, facts, blocks, notes } = props;
  const mode = modeOf(design);
  const strength = mode === "dark" ? 1 : 0.62;
  const glows: CSSProperties = {
    background: [
      `radial-gradient(46% 30% at 6% 4%, ${alpha(CHANNEL_INKS.web[mode], 0.5 * strength)}, transparent 72%)`,
      `radial-gradient(38% 26% at 100% 30%, ${alpha(CHANNEL_INKS.youtube[mode], 0.36 * strength)}, transparent 70%)`,
      `radial-gradient(50% 30% at 88% 100%, ${alpha(CHANNEL_INKS.facebook[mode], 0.42 * strength)}, transparent 72%)`,
      `radial-gradient(40% 24% at 0% 74%, ${alpha(CHANNEL_INKS.app[mode], 0.3 * strength)}, transparent 70%)`,
    ].join(", "),
  };
  const text = mode === "dark" ? "#f2f1ee" : "#121212";
  return (
    <Canvas
      {...frame("night", props)}
      decor={<div className="ig-glow" style={glows} aria-hidden="true" />}
      head={<Head design={design} data={data} />}
      hero={hero ? (
        <section className="ig-hero">
          <p className="ig-hero-label"><Swatch fact={hero} mode={mode} />{hero.label}</p>
          <Fit className="ig-hero-value" text={figure(hero, design.exact)} />
          {design.changes ? <Change fact={hero} words className="ig-hero-change" /> : null}
        </section>
      ) : null}
      facts={facts.length ? (
        <section className="ig-facts">
          {facts.map((fact) => (
            <article key={fact.id} className="ig-fact" style={{ "--ink": inkOf(fact.channel, mode, text) } as CSSProperties}>
              <p className="ig-fact-label"><Swatch fact={fact} mode={mode} />{fact.label}</p>
              <div className="ig-fact-top"><Fit className="ig-fact-value" text={figure(fact, design.exact)} />{design.changes ? <Change fact={fact} /> : null}</div>
            </article>
          ))}
        </section>
      ) : null}
      blocks={<Blocks data={data} blocks={blocks} mode={mode} split="ring" trend="glow" />}
      message={<Message design={design} />}
      foot={<Foot design={design} notes={notes} />}
    />
  );
}

/* ---------- Custom: built from the person's choices ---------- */

function Custom(props: LookProps) {
  const { data, design, hero, facts, blocks, notes } = props;
  const mode = modeOf(design);
  const style = design.custom;
  const tiles = style.figures === "tiles";
  const look = (fact: Fact): CSSProperties | undefined => {
    if (!fact.channel) return undefined;
    if (tiles) return { background: CHANNEL_INKS[fact.channel][mode], color: onInk(fact.channel, mode) };
    // Plain figures sit on a rule in their channel's color.
    if (style.figures === "plain") return { borderTopColor: CHANNEL_INKS[fact.channel][mode] };
    return undefined;
  };
  return (
    <Canvas
      {...frame("custom", props)}
      attributes={{
        "data-type": style.type,
        "data-figures": style.figures,
        "data-columns": style.columns,
        "data-tone": style.tone,
        "data-corners": style.corners,
        "data-align": style.align,
      }}
      decor={style.texture === "grain" ? <Grain /> : style.texture === "grid" ? <div className="ig-gridlines" aria-hidden="true" /> : null}
      head={<Head design={design} data={data} />}
      hero={hero ? (
        <section className="ig-hero">
          <p className="ig-hero-label"><Swatch fact={hero} mode={mode} />{hero.label}</p>
          <Fit className="ig-hero-value" text={figure(hero, design.exact)} />
          {design.changes ? <Change fact={hero} words className="ig-hero-change" /> : null}
        </section>
      ) : null}
      facts={facts.length ? (
        <section className="ig-facts">
          {facts.map((fact) => (
            <article key={fact.id} className="ig-fact" data-channel={fact.channel ?? "all"} style={look(fact)}>
              <Fit className="ig-fact-value" text={figure(fact, design.exact)} />
              <p className="ig-fact-label">{tiles && fact.channel ? null : <Swatch fact={fact} mode={mode} />}{fact.label}</p>
              {design.changes ? <Change fact={fact} /> : null}
            </article>
          ))}
        </section>
      ) : null}
      blocks={<Blocks data={data} blocks={blocks} mode={mode} split={style.split} trend={style.chart} />}
      message={<Message design={design} />}
      foot={<Foot design={design} notes={notes} />}
    />
  );
}

export const LOOK_COMPONENTS: Record<LookId, (props: LookProps) => ReactNode> = {
  paper: Paper,
  bento: Bento,
  field: Field,
  riso: Riso,
  night: Night,
  custom: Custom,
};
