// Extract interface messages from source so provider data never enters a language pack.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { validatePack } from "../src/i18n/pack";

const [command, code, direction = "ltr"] = process.argv.slice(2);
if (!["new", "sync", "check"].includes(command) || !code || !["ltr", "rtl"].includes(direction)) {
  throw new Error("Usage: pnpm locale new <language-tag> [ltr|rtl], sync <language-tag>, or check <language-tag>");
}
const [locale] = Intl.getCanonicalLocales(code);
const file = join("locales", locale + ".json");
const keys = new Set<string>();
for (const name of readdirSync("src", { recursive: true, encoding: "utf8" })) {
  if (!/\.tsx?$/.test(name) || name.endsWith(".test.ts")) continue;
  const source = ts.createSourceFile(name, readFileSync(join("src", name), "utf8"), ts.ScriptTarget.Latest, true);
  function collect(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "msg" &&
        node.arguments.length && ts.isStringLiteral(node.arguments[0])) keys.add(node.arguments[0].text);
    ts.forEachChild(node, collect);
  }
  collect(source);
}

if (command === "new") {
  const messages = Object.fromEntries([...keys].sort().map(key => [key, ""]));
  writeFileSync(file, JSON.stringify({ locale, direction, messages }, null, 2) + "\n", { flag: "wx" });
  console.log(`Created ${file} with ${keys.size} messages. Translate the values and keep the keys.`);
} else {
  const pack = validatePack(JSON.parse(readFileSync(file, "utf8")), locale);
  if (command === "sync") {
    for (const key of [...keys].sort()) {
      if (!Object.hasOwn(pack.messages, key)) pack.messages[key] = "";
    }
    writeFileSync(file, JSON.stringify(pack, null, 2) + "\n");
  }
  const missing = [...keys].filter(key => !Object.hasOwn(pack.messages, key) || !pack.messages[key].trim());
  if (missing.length) {
    console.error(`Missing ${missing.length} of ${keys.size} translations in ${file}:\n${missing.join("\n")}`);
    if (command === "check") process.exitCode = 1;
  } else {
    console.log(`Verified ${keys.size} entries in ${file}.`);
  }
}
