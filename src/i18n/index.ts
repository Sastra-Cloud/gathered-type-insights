import { english, translate, type LanguagePack } from "./pack";

// Next embeds the single selected pack in both server and browser builds.
const pack: LanguagePack = process.env.NEXT_PUBLIC_INSIGHTS_LANGUAGE_PACK
  ? JSON.parse(process.env.NEXT_PUBLIC_INSIGHTS_LANGUAGE_PACK)
  : english;

export const uiLocale = pack.locale;
export const uiDirection = pack.direction;
export const msg = (source: string, values?: Record<string, string | number>) => translate(pack, source, values);
