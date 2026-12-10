# Member 3: Rule engine, facts and testing

## What this part does

This part takes compiled rules (conditions in JSON form) and decides which ones match an event. To do
that it computes every fact a rule can ask about: fields of the event, the built-in facts and the
history features from the keyword table (counts, sums and "minutes since" over a time window). It also
owns the test scripts that check the whole service against Night 0 and the edge cases.

## Files

| File | Purpose |
| --- | --- |
| `src/rules/engine.ts` | Condition types, strict operators, `evaluate`, rule ordering, combining matched rules |
| `src/features.ts` | Keyword table features, built-in facts, `factValue()` lookup |
| `test/replay.ts`, `test/night0.json` | Replays a night file against a running service and compares every answer |
| `test/scenarios.ts` | Scenario tests: validation, ordering, ledger, rule order, mid-night rule changes, verdicts |
| `test/edge.ts` | 86 edge-case checks; also bundled to run against the live deployment from a browser |

## How it works

**Conditions** are a small tree: a leaf `{ fact, op, value }`, or `all`, `any`, `not` groups.
Operators are strict: a boolean never equals the number 1, and a missing fact never matches a
comparison.

```ts
function same(a: unknown, b: unknown): boolean {
  return a !== null && a !== undefined && typeof a === typeof b && a === b;
}
```

**Rule order.** Lower priority runs first, ties go by id in code-point order (so `R-B` comes before
`R-b`). Disabled rules are skipped. A rule that says "don't check any further rules" stops evaluation
once it matches.

```ts
export function sortRules(rules: CompiledRule[]): CompiledRule[] {
  return [...rules].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
```

**Several matches.** The PDFs don't say how to combine several matching rules, so we take the most
severe decision (`DECLINE` > `HOLD` > `APPROVE`) and list the reasons of all matched rules in order,
without duplicates and without `NONE` unless it's the only one. No match gives the ruleset default.

**Facts** (`src/features.ts`). `factValue(name)` resolves three kinds of names:

- `event.*`: a field path in the event, such as `event.amount` or `event.merchant.country`.
- Built-ins: `account.balance` (before this event), `txn.hour` (Dhaka clock), `txn.geo_is_home`,
  `txn.amount_pct_of_monthly_avg`, `counterparty.is_new`, `counterparty.first_seen_days`,
  minutes since a beneficiary was added, confirmed fraud payee, and more.
- Features from the keyword table: each has the event types it counts, a key (account, customer, card,
  device or payee), a window in minutes, an optional filter and an aggregate.

```ts
"f.small_card_10m": { types: ["CARD_TXN"], key: "card", window: 10,
  filter: (e) => typeof e.amount === "number" && e.amount <= 100, agg: count },
```

The window is `[t - window, t]`, inclusive, using the event's own `ts`, and earlier events count even
if they were declined. A fact the keyword table doesn't define is treated as missing, which is what the
rule language asks for. The answer's `facts` object lists every reported fact any enabled rule reads.

**Testing.** `npx tsx test/replay.ts test/night0.json <baseUrl>` replays Night 0;
`npx tsx test/scenarios.ts <baseUrl>` and `npx tsx test/edge.ts <baseUrl>` run the checks. All pass
locally and against the live service.

## Commits for this part

- `10896fe` Add built-in facts and history features
- `a5df47a` Add rule evaluation engine
- `3415dfd` Add Night 0 replay and parser check scripts
- `8878389` Add scenario tests for validation, ordering and the ledger
- `b38c7cc` Add scenario tests for rule ordering, mid-night rule changes and verdicts
- `b69ec4f` Add an edge-case test pass and fix cash-out agent rules
- `e1dbed6` Use the spec's 1500 ms gap timeout in the out-of-order edge test
