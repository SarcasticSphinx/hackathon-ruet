// Prints what the parser makes of rule texts: npx tsx test/parse.ts
import { parseRule } from "../src/rules/parser";
import { readFileSync } from "fs";

const night = JSON.parse(readFileSync("test/night0.json", "utf8"));
const texts: string[] = [];
for (const d of night.deliveries) {
  const rs = d.event.config?.rules ?? d.event.rules;
  if (rs) for (const r of rs.rules) texts.push(r.text);
}
texts.push(...(process.argv.slice(2)));
for (const t of texts) {
  console.log("\n" + t);
  try {
    console.log(JSON.stringify(parseRule(t)));
  } catch (e) {
    console.log("ERROR", (e as Error).message);
  }
}
