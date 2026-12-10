// Turns an English ruleset into compiled rules. Rules are cached by text,
// so a repeated ruleset (or a duplicate RULES_UPDATE) compiles instantly.
import { CompiledRule, Ruleset, sortRules } from "./engine";
import { parseRule, ParsedRule } from "./parser";

const cache = new Map<string, ParsedRule | null>();

function compileText(text: string): ParsedRule | null {
  if (cache.has(text)) return cache.get(text)!;
  let parsed: ParsedRule | null = null;
  try {
    parsed = parseRule(text);
  } catch (err) {
    console.warn("could not parse rule:", text, "-", (err as Error).message);
  }
  cache.set(text, parsed);
  return parsed;
}

// Never fails: a rule we can't read is left out and the rest still run.
// Answering 422 would cost the whole event, so we always ACK.
export async function compileRuleset(raw: Record<string, any>): Promise<Ruleset> {
  const rules: CompiledRule[] = [];
  for (const r of raw.rules) {
    if (r.enabled !== true) continue;
    const parsed = compileText(r.text);
    if (!parsed) continue;
    rules.push({ id: r.id, priority: r.priority, ...parsed });
  }
  return { version: raw.version, default: raw.default, rules: sortRules(rules) };
}
