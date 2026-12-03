# Dashboard languages

The installation chooses one interface language for everyone. English is the default. A Spanish pack is included. Set `INSIGHTS_UI_LOCALE=es` in your local environment or Compose project and restart the dev server. For a production installation, rebuild the app image after changing the language or a translation. The image includes the selected pack.

## Add a language

1. From the checkout root, choose a BCP 47 tag such as `fr-CA` or `ar`. Run `pnpm locale new fr-CA` or `pnpm locale new ar rtl`. The command creates a new UTF-8 JSON file in this directory and refuses to overwrite an existing pack.
2. Translate the values in `messages`. Each key is the English source phrase. Keep all named fields such as `{count}` and `{date}`. You can reorder fields within the translation. Empty values display the English source while work is in progress. Enter the original text for intentional shared wording, including provider names.
3. Run `pnpm locale check fr-CA`. It checks coverage and interpolation fields. On later versions use `pnpm locale sync fr-CA` to append new keys while retaining previous translations. Have a speaker review the wording in context.
4. Select the pack with `INSIGHTS_UI_LOCALE=fr-CA`. Open the sign-in screen, then the overview, a channel, Sources, and the infographic editor. Check dates, decimals, local typefaces and the page direction on a narrow screen. Switch between your enabled themes and try a longer label.

Translations apply to the interface. Connected account names, book titles, post text, and upstream diagnostics retain their source wording. Reporting intervals, currency units and database identifiers keep their existing meanings. The selected locale controls presentation. Your installation's brand names remain configurable in the main setup guide.

## Prompt for your setup agent

> Add a dashboard interface pack for [language and region], written [left to right / right to left]. Follow locales/README.md. Prepare translations for a fluent reviewer, preserve named fields, and run the coverage check. Start an isolated local instance with collection disabled. Open sign-in, the overview, and Sources, then tell me which screens and formatting you verified. Leave the production deployment alone.

When adding interface copy in code, wrap the complete phrase in a literal `msg("Views for {site}", { site })` call. Keep each sentence together so translators can move words and placeholders. Use stable IDs for routing, queries, CSS and metrics. Use `Intl` with `uiLocale` to format dates and numbers.
