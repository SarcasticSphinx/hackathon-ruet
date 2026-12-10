# Member 4: English rule parser, compiler and AI fallback

## What this part does

Rules arrive every night as constrained English (Rule Language §1.7 and its keyword table), and they
can change in the middle of a night with `RULES_UPDATE`. This part turns each sentence into a compiled
rule: the condition tree, the decision and reason, whether to freeze, and whether to stop. It's
deterministic and needs no AI for the known wordings. An optional AI fallback (OpenRouter) handles
only the sentences the parser can't read with confidence.

## Files

| File | Purpose |
| --- | --- |
| `src/rules/parser.ts` | The English parser, plus `lostParts()`, a check for dropped values |
| `src/rules/compile.ts` | Compiles a whole ruleset, caches by rule text, decides when to ask the AI |
| `src/rules/llm.ts` | The OpenRouter call, strict checking of its answer, call cap and timeout |
| `test/parse.ts`, `test/phrases.json` | 68 known phrasings with their expected output, plus 4 known misreads that must be caught |

## How it works

**Parsing a sentence** (`parseRule`):

1. `prepare()` lowercases the text and protects the parts that would confuse grouping: quoted values
   become placeholders, parentheses become one token, "or more" / "or less" become one token, age bands
   like `60+` become one token, and contractions are expanded.
2. `parseOutcome()` reads the decision (approve / hold / decline), the reason (account takeover, mule
   activity and so on), "freeze the account" and "don't check any further rules".
3. The outcome words are removed and the rest is split into groups. Explicit "both ... and ...",
   "either ... or ...", list headers ("all of these:", "any one of these:"), and "it is not the case
   that" are all handled.
4. Each leaf is matched to a fact, an operator and a value using the keyword table ("failed to log in 2
   or more times in the 45 minutes before this event" becomes `f.failed_logins_45m gte 2`).

```ts
export function parseRule(raw: string): ParsedRule {
  const text = prepare(raw);
  const outcome = parseOutcome(text.s);
  let cond = stripOutcome(text.s);
  cond = glueLists(cond);
  const tokens = tokenize(cond).filter((t) => t !== ".");
  const when = parseGroup(tokens, text);
  return { when, then: { decision: outcome.decision, reason: outcome.reason, freeze: outcome.freeze }, stop: outcome.stop };
}
```

A phrase the keyword table leaves undefined (for example a 15-minute failed-login window) becomes the
fact `undefined`, which is missing and never matches, as the rule language requires. A phrase we simply
can't map becomes `?unread`.

**When the AI is asked** (`src/rules/compile.ts`). Only if the parser left an `?unread` part, or if
`lostParts()` finds a value written in the sentence (a number, a quoted word, an enum word like NPSB or
ELDERLY, an age band) that's missing from the result, or a multiplier like "3 times the average".

```ts
const parsed = parseText(text);
const lost = parsed ? lostParts(text, parsed.when) : [];
if (parsed && !hasUnknown(parsed.when) && lost.length === 0) {
  cache.set(text, parsed);
  return parsed;
}
// otherwise ask the AI fallback (if configured)
```

**AI fallback** (`src/rules/llm.ts`). Uses `LLM_API_KEY` (never committed), model
`anthropic/claude-haiku-5.5` by default, temperature 0 and JSON output. The answer is checked strictly:
only facts from the keyword table, valid operators and value types, and freeze only on `DECLINE`. The
outcome words still come from the parser. Results are cached per sentence, calls are capped
(`LLM_MAX_CALLS`, default 300) and time out after 4.5 s so the 8 s limit is never at risk. If the AI is
off or fails, the parser's own result is used. Live, the whole test run cost well under one cent.

**Rulesets never fail.** A rule that can't be read is left out and the others still run, so a
`RULES_UPDATE` is always acknowledged.

## Commits for this part

- `2e573f0` Add English rule parser and ruleset compiler
- `7ba181e` Fix parser on lists, enum values and commas inside leaves
- `e144bb9` Improve feature matching in the rule parser
- `078a998` Read age bands like 60+ and 18-25 as text, not numbers
- `5b8144e` Keep a rule running when one of its conditions can't be read
- `55ce290` Handle negated lists and more phrasings; add parser regression list
- `2af2696` Read 'it is 5000 Taka or more' as the amount
- `6090a52` Add optional AI fallback for rule phrases the parser can't map
- `a68fe41` Send a rule to the AI fallback when the parser seems to have dropped part of it
