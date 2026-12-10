// Checks the rule parser against known phrasings (test/phrases.json), or
// prints what given texts compile to:
//   npx tsx test/parse.ts                  run the phrase checks
//   npx tsx test/parse.ts "If the ..."     show one rule
import { readFileSync } from "fs";
import { parseRule } from "../src/rules/parser";

const args = process.argv.slice(2);
if (args.length) {
  for (const t of args) console.log(JSON.stringify(parseRule(t), null, 1));
} else {
  const cases: { text: string; expect: unknown }[] = JSON.parse(readFileSync("test/phrases.json", "utf8"));
  let bad = 0;
  for (const c of cases) {
    const got = JSON.stringify(parseRule(c.text));
    if (got !== JSON.stringify(c.expect)) {
      bad++;
      console.log(`FAIL ${c.text}\n  got  ${got}\n  want ${JSON.stringify(c.expect)}`);
    }
  }
  console.log(bad ? `${bad} of ${cases.length} phrases failed` : `all ${cases.length} phrases parse as expected`);
  process.exit(bad ? 1 : 0);
}
