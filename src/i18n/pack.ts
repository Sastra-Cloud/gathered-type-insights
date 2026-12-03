export interface LanguagePack {
  locale: string;
  direction: "ltr" | "rtl";
  messages: Record<string, string>;
}

export const english: LanguagePack = { locale: "en", direction: "ltr", messages: {} };

const fields = (text: string) => [...new Set(text.match(/\{[a-zA-Z]\w*\}/g) ?? [])].sort().join(",");

export function validatePack(value: unknown, locale: string): LanguagePack {
  if (!value || typeof value !== "object" || !("locale" in value) || value.locale !== locale ||
      !("direction" in value) || (value.direction !== "ltr" && value.direction !== "rtl") ||
      !("messages" in value) || !value.messages || typeof value.messages !== "object" || Array.isArray(value.messages)) {
    throw new Error(`Expected locale "${locale}", direction "ltr" or "rtl", and a messages object.`);
  }
  for (const [key, translation] of Object.entries(value.messages)) {
    if (typeof translation !== "string" || (translation && fields(translation) !== fields(key))) {
      throw new Error(`Invalid translation or changed placeholders for "${key}".`);
    }
  }
  return value as LanguagePack;
}

export function translate(pack: LanguagePack, source: string, values: Record<string, string | number> = {}) {
  const translation = Object.hasOwn(pack.messages, source) ? pack.messages[source] : undefined;
  const text = translation?.trim() ? translation : source;
  return text.replace(/\{([a-zA-Z]\w*)\}/g, (token, key: string) => Object.hasOwn(values, key) ? String(values[key]) : token);
}
