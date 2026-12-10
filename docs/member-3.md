# Member 3: Rule engine, facts and testing

## What this part does

This part takes compiled rules (conditions in JSON form) and decides which ones match an event. To do
that it computes every fact a rule can ask about: fields of the event, the built-in facts and the
history features from the keyword table (counts, sums and "minutes since" over a time window). It also
owns the test scripts that check the whole service against Night 0 and the edge cases.

## Your workflow at a glance

We submit the project in the team repo **mirzawajihali/bytecity-hackathon-preli**. The complete, tested project lives in **SarcasticSphinx/hackathon-ruet**, which is our reference: you take your files from it, commit them in the team repo and push your own branch there.

You work on the branch `feature/rule-engine-facts` and make 5 commits. Each step says which files to create, gives the full code, explains what it does, and gives the exact git commands and commit message.

| Step | File | Lines |
| --- | --- | --- |
| 1 | `src/features.ts` | 236 |
| 2 | `src/rules/engine.ts` | 118 |
| 3 | `test/night0.json` | 266 |
| 3 | `test/replay.ts` | 62 |
| 4 | `test/scenarios.ts` | 163 |
| 5 | `test/edge.ts` | 335 |

## Before you start

Do this once. Use your own name and email so the commits show up as yours on GitHub.

```bash
git clone https://github.com/mirzawajihali/bytecity-hackathon-preli.git
cd bytecity-hackathon-preli
git config user.name "Your Name"
git config user.email "you@example.com"

# the reference project, to copy files from
git remote add ruet https://github.com/SarcasticSphinx/hackathon-ruet.git
git fetch ruet
```

**Wait until Member 1 says the setup commit is on `main`.** Then create your branch from it:

```bash
git pull origin main
git checkout -b feature/rule-engine-facts
```

Each step has two ways to create the files. Copy the file from the reference project with `git checkout ruet/main -- <file>` (fastest, and exactly the right content), or paste the code shown. If you paste, the file must end up exactly the same, or the merge will stop on it.

## Steps

### Step 1: Add built-in facts and the history features from the keyword table

**Files:** `src/features.ts`

Everything a rule can ask about. `FEATURES` is the keyword table: each entry says which event types count, the key (account, customer, card, device or payee), the window in minutes, an optional filter and the aggregate. `BUILTINS` are the built-in facts (`account.balance`, `txn.hour`, `txn.geo_is_home`, ...). `factValue(name)` resolves `event.*` paths, features and built-ins; anything else is missing.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/features.ts
```

<details><summary><code>src/features.ts</code> (236 lines)</summary>

````ts
// Built-in facts and history features from the keyword table.
import { daysBetween, dhakaHour, minutesBetween } from "./time";
import { MONEY_OUT } from "./validate";

export interface HistEvent {
  seq: number;
  type: string;
  tsMs: number;
  ev: Record<string, any>;
}

// What a fact computation can see.
export interface FactContext {
  ev: Record<string, any>; // current event
  tsMs: number;
  history: HistEvent[]; // earlier processed events, in seq order
  balanceBefore: number; // available balance of account_id before this event
  confirmedFraud: Set<string>;
}

type Key = "account" | "customer" | "card" | "device" | "payee";

function keyOf(ev: Record<string, any>, key: Key): unknown {
  switch (key) {
    case "account":
      return ev.account_id;
    case "customer":
      return ev.customer?.id;
    case "card":
      return ev.card_id;
    case "device":
      return ev.device_id;
    case "payee":
      return ev.counterparty?.account_id;
  }
}

const OUT = ["TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY"];

interface Feature {
  types: string[];
  key: Key;
  window?: number; // minutes; undefined = whole night
  current?: boolean; // the current event counts too
  filter?: (ev: Record<string, any>) => boolean;
  agg:
    | { kind: "count" }
    | { kind: "distinct"; field: (ev: any) => unknown }
    | { kind: "sum" }
    | { kind: "max" }
    | { kind: "minsSince" }
    | { kind: "latest"; field: (ev: any) => unknown };
}

const count = { kind: "count" } as const;
const failed = (ev: any) => ev.success === false;
const succeeded = (ev: any) => ev.success === true;

const FEATURES: Record<string, Feature> = {
  "f.agents_90m": { types: ["MFS_CASHOUT"], key: "account", window: 90, current: true, agg: { kind: "distinct", field: (e) => e.agent_id } },
  "f.bills_20m": { types: ["BILL_PAY"], key: "account", window: 20, agg: count },
  "f.card_30m": { types: ["CARD_TXN"], key: "card", window: 30, agg: count },
  "f.card_cnt_5m": { types: ["CARD_TXN"], key: "card", window: 5, agg: count },
  "f.card_count_10m": { types: ["CARD_TXN"], key: "card", window: 10, agg: count },
  "f.card_max_120m": { types: ["CARD_TXN"], key: "card", window: 120, current: true, agg: { kind: "max" } },
  "f.card_max_30m": { types: ["CARD_TXN"], key: "card", window: 30, agg: { kind: "max" } },
  "f.card_txn_15m": { types: ["CARD_TXN"], key: "card", window: 15, agg: count },
  "f.cash_count_60m": { types: ["MFS_CASHOUT"], key: "customer", window: 60, agg: count },
  "f.cash_max_45m": { types: ["MFS_CASHOUT"], key: "account", window: 45, agg: { kind: "max" } },
  "f.cashouts_10m": { types: ["MFS_CASHOUT"], key: "account", window: 10, agg: count },
  "f.cp_senders_30m": { types: ["TRANSFER"], key: "payee", window: 30, current: true, agg: { kind: "distinct", field: (e) => e.account_id } },
  "f.cust_amt_60m": { types: ["TRANSFER", "LOGIN"], key: "customer", window: 60, agg: { kind: "sum" } },
  "f.dev_big_60m": { types: ["TRANSFER", "MFS_CASHOUT"], key: "device", window: 60, filter: (e) => typeof e.amount === "number" && e.amount >= 10000, agg: count },
  "f.dev_fail_30m": { types: ["LOGIN"], key: "device", window: 30, filter: failed, agg: count },
  "f.dev_people_60m": { types: ["LOGIN", "TRANSFER"], key: "device", window: 60, agg: { kind: "distinct", field: (e) => e.customer?.id } },
  "f.devices_60m": { types: ["LOGIN"], key: "customer", window: 60, agg: { kind: "distinct", field: (e) => e.device_id } },
  "f.failed_25m": { types: ["LOGIN"], key: "customer", window: 25, filter: failed, agg: count },
  "f.last_memo": { types: ["TRANSFER"], key: "account", agg: { kind: "latest", field: (e) => e.memo } },
  "f.last_out_memo": { types: ["TRANSFER", "MFS_CASHOUT"], key: "account", agg: { kind: "latest", field: (e) => e.memo } },
  "f.last_reset_method": { types: ["PASSWORD_RESET"], key: "customer", agg: { kind: "latest", field: (e) => e.method } },
  "f.mins_since_device_change": { types: ["DEVICE_CHANGE"], key: "customer", agg: { kind: "minsSince" } },
  "f.mins_since_fail": { types: ["LOGIN"], key: "customer", filter: failed, agg: { kind: "minsSince" } },
  "f.mins_since_login": { types: ["LOGIN"], key: "customer", filter: succeeded, agg: { kind: "minsSince" } },
  "f.mins_since_out": { types: OUT, key: "account", agg: { kind: "minsSince" } },
  "f.mins_since_reset": { types: ["PASSWORD_RESET"], key: "customer", agg: { kind: "minsSince" } },
  "f.mins_since_sim_swap": { types: ["SIM_SWAP"], key: "customer", agg: { kind: "minsSince" } },
  "f.new_device": { types: ["DEVICE_CHANGE"], key: "customer", agg: { kind: "latest", field: (e) => e.new_device_id } },
  "f.out_cnt_60m": { types: OUT, key: "account", window: 60, agg: count },
  "f.out_new_sum_90m": { types: ["TRANSFER"], key: "account", window: 90, filter: (e) => e.counterparty?.first_seen == null, agg: { kind: "sum" } },
  "f.out_sum_30m_inc": { types: OUT, key: "account", window: 30, current: true, agg: { kind: "sum" } },
  "f.payers_60m": { types: ["TRANSFER"], key: "payee", window: 60, agg: { kind: "distinct", field: (e) => e.account_id } },
  "f.senders_15m": { types: ["TRANSFER"], key: "payee", window: 15, current: true, agg: { kind: "distinct", field: (e) => e.account_id } },
  "f.senders_to_cp_60m": { types: ["TRANSFER"], key: "payee", window: 60, current: true, agg: { kind: "distinct", field: (e) => e.account_id } },
  "f.small_card_10m": { types: ["CARD_TXN"], key: "card", window: 10, filter: (e) => typeof e.amount === "number" && e.amount <= 100, agg: count },
  "f.tr_max_60m": { types: ["TRANSFER"], key: "account", window: 60, agg: { kind: "max" } },
};
for (const n of [20, 30, 45, 60]) {
  FEATURES[`f.failed_logins_${n}m`] = { types: ["LOGIN"], key: "customer", window: n, filter: failed, agg: count };
}
for (const n of [10, 15, 20, 25, 30]) {
  FEATURES[`f.out_count_${n}m`] = { types: OUT, key: "account", window: n, agg: count };
}
for (const n of [15, 30, 60, 90]) {
  FEATURES[`f.out_sum_${n}m`] = { types: OUT, key: "account", window: n, agg: { kind: "sum" } };
}

export const BUILTINS = [
  "account.balance",
  "txn.hour",
  "txn.geo_is_home",
  "txn.amount_pct_of_monthly_avg",
  "counterparty.is_new",
  "counterparty.first_seen_days",
  "counterparty.confirmed_fraud",
  "counterparty.mins_since_beneficiary_add",
];

export const FEATURE_NAMES = Object.keys(FEATURES);

// Facts that go into the response (built-ins and features, never event.*).
export function isReportedFact(name: string): boolean {
  return BUILTINS.includes(name) || name in FEATURES;
}

// A JSON-typed key so that 1 and "1" stay different in distinct counts.
const typedKey = (v: unknown) => typeof v + ":" + String(v);

function computeFeature(f: Feature, ctx: FactContext): unknown {
  const keyVal = keyOf(ctx.ev, f.key);
  if (keyVal === undefined || keyVal === null) return null;

  const t = ctx.tsMs;
  const from = f.window === undefined ? -Infinity : t - f.window * 60000;
  const items: HistEvent[] = [];
  const qualifies = (h: HistEvent) =>
    f.types.includes(h.type) &&
    keyOf(h.ev, f.key) === keyVal &&
    h.tsMs >= from &&
    h.tsMs <= t &&
    (!f.filter || f.filter(h.ev));

  for (const h of ctx.history) if (qualifies(h)) items.push(h);
  if (f.current) {
    const cur: HistEvent = { seq: -1, type: ctx.ev.type, tsMs: t, ev: ctx.ev };
    if (qualifies(cur)) items.push(cur);
  }

  const agg = f.agg;
  switch (agg.kind) {
    case "count":
      return items.length;
    case "distinct": {
      const seen = new Set<string>();
      for (const h of items) {
        const v = agg.field(h.ev);
        if (v !== undefined && v !== null) seen.add(typedKey(v));
      }
      return seen.size;
    }
    case "sum": {
      let s = 0;
      for (const h of items) if (typeof h.ev.amount === "number") s += h.ev.amount;
      return s;
    }
    case "max": {
      let m: number | null = null;
      for (const h of items) if (typeof h.ev.amount === "number" && (m === null || h.ev.amount > m)) m = h.ev.amount;
      return m;
    }
    case "minsSince": {
      const last = items[items.length - 1];
      return last ? minutesBetween(last.tsMs, t) : null;
    }
    case "latest": {
      const last = items[items.length - 1];
      if (!last) return null;
      const v = agg.field(last.ev);
      return v === undefined ? null : v;
    }
  }
}

function computeBuiltin(name: string, ctx: FactContext): unknown {
  const ev = ctx.ev;
  const isOut = MONEY_OUT.has(ev.type);
  const isTransfer = ev.type === "TRANSFER";
  if (!isOut) return null;

  switch (name) {
    case "account.balance":
      return ctx.balanceBefore;
    case "txn.hour":
      return dhakaHour(ev.ts);
    case "txn.geo_is_home":
      return typeof ev.geo === "string" ? ev.geo === ev.customer.home_geo : null;
    case "txn.amount_pct_of_monthly_avg":
      return Math.floor((ev.amount * 100) / Math.max(1, ev.customer.avg_monthly_out));
    case "counterparty.is_new":
      return isTransfer ? ev.counterparty.first_seen === null : null;
    case "counterparty.first_seen_days":
      return isTransfer && ev.counterparty.first_seen ? daysBetween(ev.counterparty.first_seen, ev.ts) : null;
    case "counterparty.confirmed_fraud":
      return isTransfer ? ctx.confirmedFraud.has(ev.counterparty.account_id) : null;
    case "counterparty.mins_since_beneficiary_add": {
      if (!isTransfer) return null;
      for (let i = ctx.history.length - 1; i >= 0; i--) {
        const h = ctx.history[i];
        if (
          h.type === "BENEFICIARY_ADD" &&
          h.ev.customer?.id === ev.customer.id &&
          h.ev.beneficiary?.account_id === ev.counterparty.account_id
        ) {
          return minutesBetween(h.tsMs, ctx.tsMs);
        }
      }
      return null;
    }
  }
  return null;
}

// Value of one fact for the current event. null means missing.
export function factValue(name: string, ctx: FactContext): unknown {
  if (name.startsWith("event.")) {
    let v: any = ctx.ev;
    for (const part of name.slice(6).split(".")) {
      if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
      v = v[part];
    }
    if (v === undefined || v === null || typeof v === "object") return null;
    return v;
  }
  if (name in FEATURES) return computeFeature(FEATURES[name], ctx);
  if (BUILTINS.includes(name)) return computeBuiltin(name, ctx);
  return null; // not in the keyword table
}
````

</details>

**Commit:**

```bash
git add src/features.ts
git commit -m "Add built-in facts and the history features from the keyword table" -m "Windows are [t - window, t] inclusive on the event's own ts, and earlier events count even when they were declined. Facts the keyword table doesn't define are treated as missing, as the rule language requires."
```

### Step 2: Add the rule evaluation engine

**Files:** `src/rules/engine.ts`

Evaluates compiled rules. Leaves use strict operators (a boolean never equals 1, a missing fact never matches), groups are `all`, `any` and `not`. `sortRules` orders by priority and then id in code-point order. `runRules` stops at a rule that says so, picks the strictest decision when several match (DECLINE > HOLD > APPROVE), and lists the reasons of only the matched rules with that decision, dropping NONE when there are others (as the organisers clarified).

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/rules/engine.ts
```

<details><summary><code>src/rules/engine.ts</code> (118 lines)</summary>

````ts
// Evaluates compiled rules (Rule Language §1.3, §1.4).

export type Condition =
  | { fact: string; op: string; value: unknown }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export interface CompiledRule {
  id: string;
  priority: number;
  when: Condition;
  then: { decision: string; reason: string; freeze: boolean };
  stop: boolean;
}

export interface Ruleset {
  version: string;
  default: { decision: string; reason: string };
  rules: CompiledRule[]; // enabled + compiled, already sorted
}

type Lookup = (fact: string) => unknown;

const isNum = (v: unknown): v is number => typeof v === "number";

// Strict JSON equality: booleans are never numbers, no coercion.
function same(a: unknown, b: unknown): boolean {
  return a !== null && a !== undefined && typeof a === typeof b && a === b;
}

function leaf(value: unknown, op: string, target: unknown): boolean {
  if (op === "is_missing") return value === null || value === undefined;
  if (value === null || value === undefined) return false;

  switch (op) {
    case "eq":
      return same(value, target);
    case "neq":
      return typeof value === typeof target && target !== null && value !== target;
    case "gt":
      return isNum(value) && isNum(target) && value > target;
    case "gte":
      return isNum(value) && isNum(target) && value >= target;
    case "lt":
      return isNum(value) && isNum(target) && value < target;
    case "lte":
      return isNum(value) && isNum(target) && value <= target;
    case "in":
      return Array.isArray(target) && target.some((t) => same(value, t));
    case "not_in":
      return Array.isArray(target) && !target.some((t) => same(value, t));
    case "contains_any": {
      if (typeof value !== "string" || !Array.isArray(target)) return false;
      const hay = value.normalize("NFC").toLowerCase();
      return target.some((t) => typeof t === "string" && hay.includes(t.normalize("NFC").toLowerCase()));
    }
  }
  return false;
}

export function evaluate(c: Condition, get: Lookup): boolean {
  if ("all" in c) return c.all.every((x) => evaluate(x, get));
  if ("any" in c) return c.any.some((x) => evaluate(x, get));
  if ("not" in c) return !evaluate(c.not, get);
  return leaf(get(c.fact), c.op, c.value);
}

// Every fact a condition reads.
export function factsOf(c: Condition, out: Set<string> = new Set()): Set<string> {
  if ("all" in c) c.all.forEach((x) => factsOf(x, out));
  else if ("any" in c) c.any.forEach((x) => factsOf(x, out));
  else if ("not" in c) factsOf(c.not, out);
  else out.add(c.fact);
  return out;
}

const SEVERITY: Record<string, number> = { APPROVE: 0, HOLD: 1, DECLINE: 2 };

export interface RuleResult {
  decision: string;
  reasons: string[];
  matched: CompiledRule[];
}

// Runs the rules in order. When several rules match, the strictest decision
// wins (DECLINE > HOLD > APPROVE), and reason_codes lists the reasons of the
// matched rules with that decision only, in order, without duplicates. NONE
// is dropped when there is any other reason.
export function runRules(rs: Ruleset, get: Lookup): RuleResult {
  const matched: CompiledRule[] = [];
  for (const rule of rs.rules) {
    if (evaluate(rule.when, get)) {
      matched.push(rule);
      if (rule.stop) break;
    }
  }
  if (matched.length === 0) {
    return { decision: rs.default.decision, reasons: [rs.default.reason], matched };
  }

  let decision = matched[0].then.decision;
  for (const r of matched) {
    if (SEVERITY[r.then.decision] > SEVERITY[decision]) decision = r.then.decision;
  }
  const reasons: string[] = [];
  for (const r of matched) {
    if (r.then.decision !== decision) continue;
    if (r.then.reason !== "NONE" && !reasons.includes(r.then.reason)) reasons.push(r.then.reason);
  }
  if (reasons.length === 0) reasons.push("NONE");
  return { decision, reasons, matched };
}

// Lower priority first, ties by id in code-point order (not localeCompare).
export function sortRules(rules: CompiledRule[]): CompiledRule[] {
  return [...rules].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
````

</details>

**Commit:**

```bash
git add src/rules/engine.ts
git commit -m "Add the rule evaluation engine" -m "Operators are strict with no type coercion, rules run by priority then id in code-point order, and a stop rule ends evaluation. When several rules match, the strictest decision wins and reason_codes lists only the reasons of the matched rules with that decision, in order, without duplicates and without NONE when there are others, as the organisers clarified."
```

### Step 3: Add the Night 0 replay script

**Files:** `test/night0.json`, `test/replay.ts`

`night0.json` is the practice night from the organisers. `replay.ts` sends each delivery to a running service (with a fresh session id) and compares every answer with the expected one. Run it with `npx tsx test/replay.ts test/night0.json http://localhost:3000`.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- test/night0.json test/replay.ts
```

`test/night0.json` is a data file (6,336 bytes), so copy it with the command above rather than pasting it.

<details><summary><code>test/replay.ts</code> (62 lines)</summary>

````ts
// Replays a night file (like Night_Watch_Night_0.json) against a running
// service and compares every response with the expected one.
//   npx tsx test/replay.ts test/night0.json [baseUrl]
import { readFileSync } from "fs";

const file = process.argv[2] ?? "test/night0.json";
const base = process.argv[3] ?? "http://localhost:3000";
const night = JSON.parse(readFileSync(file, "utf8"));

// fresh session id per run so the replay can be repeated
const sid = `${night.deliveries[0].event.session_id}-${Date.now()}`;

async function send(d: any) {
  const ev = { ...d.event, session_id: sid };
  const res = await fetch(`${base}/decide`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(ev),
  });
  return { d, status: res.status, body: await res.json() };
}

function compare(r: { d: any; status: number; body: any }): string[] {
  const errs: string[] = [];
  const exp = r.d.body;
  if (r.status !== r.d.status) errs.push(`status ${r.status} != ${r.d.status}`);
  for (const k of ["error", "decision", "reason_codes", "matched_rules", "actions", "balance_after"]) {
    if (exp[k] === undefined) continue;
    if (JSON.stringify(r.body[k]) !== JSON.stringify(exp[k])) errs.push(`${k}: ${JSON.stringify(r.body[k])} != ${JSON.stringify(exp[k])}`);
  }
  for (const [k, v] of Object.entries(exp.facts ?? {})) {
    if (JSON.stringify(r.body.facts?.[k]) !== JSON.stringify(v)) errs.push(`facts.${k}: ${JSON.stringify(r.body.facts?.[k])} != ${JSON.stringify(v)}`);
  }
  return errs;
}

async function main() {
  const results: any[] = [];
  const ds = night.deliveries;
  for (let i = 0; i < ds.length; ) {
    if (ds[i].wave === "seq") {
      results.push(await send(ds[i]));
      i++;
      continue;
    }
    // a wave: everything in the same wave/block goes out together, staggered
    const group = [];
    const { wave, block } = ds[i];
    while (i < ds.length && ds[i].wave === wave && ds[i].block === block) group.push(ds[i++]);
    const pending = group.map((d, k) => new Promise((r) => setTimeout(r, k * 50)).then(() => send(d)));
    results.push(...(await Promise.all(pending)));
  }
  let bad = 0;
  for (const r of results) {
    const errs = compare(r);
    if (errs.length) bad++;
    console.log(`seq ${r.d.event.seq} ${r.d.event.type}: ${errs.length ? "FAIL " + errs.join("; ") : "ok"}`);
  }
  console.log(bad ? `${bad} deliveries failed` : "all deliveries match");
  process.exit(bad ? 1 : 0);
}
main();
````

</details>

**Commit:**

```bash
git add test/night0.json test/replay.ts
git commit -m "Add the Night 0 replay script" -m "Replays a night file against any running service and compares every response with the expected one, so we can check the live deployment the same way as a local server."
```

### Step 4: Add scenario tests for ordering, the ledger, rule changes and verdicts

**Files:** `test/scenarios.ts`

Scenario tests against a running server: validation errors, duplicates and payload mismatch, out-of-order delivery and the gap timeout, the ledger, a burst of concurrent requests, rule ordering, a mid-night `RULES_UPDATE` and analyst verdicts.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- test/scenarios.ts
```

<details><summary><code>test/scenarios.ts</code> (163 lines)</summary>

````ts
// Edge-case checks against a running service: npx tsx test/scenarios.ts [baseUrl]
const base = process.argv[2] ?? "http://localhost:3000";
let failures = 0;

async function post(body: unknown, raw = false) {
  const res = await fetch(`${base}/decide`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ? (body as string) : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const customer = (id: string) => ({
  id, segment: "SALARIED", age_band: "26-35", avg_monthly_out: 30000,
  home_geo: "Rajshahi", account_age_days: 1000, last_active_days: 1,
});

// Dhaka time string from minutes after 22:30
const at = (m: number) => {
  const d = new Date(Date.UTC(2026, 11, 10, 22, 30 + m));
  return d.toISOString().slice(0, 19) + "+06:00";
};

function session(sid: string, rules: any[], extra: any = {}) {
  return {
    session_id: sid, seq: 1, type: "SESSION_START", ts: at(0), received_at: at(0),
    config: {
      night_start: at(0), night_end: at(300), hold_capacity_per_hour: extra.cap ?? 5,
      gap_timeout_ms: extra.gap ?? 300,
      accounts: [
        { account_id: "A-1", customer_id: "C-1", balance: 10000 },
        { account_id: "A-2", customer_id: "C-2", balance: 5000 },
      ],
      rules: { version: "R-1", default: { decision: "APPROVE", reason: "NONE" }, rules },
    },
  };
}

function transfer(sid: string, seq: number, amount: number, extra: any = {}) {
  return {
    session_id: sid, seq, type: "TRANSFER", ts: at(seq), received_at: at(seq),
    customer: customer("C-1"), account_id: "A-1", amount, rail: "NPSB", device_id: "D-1", geo: "Dhaka",
    counterparty: { account_id: "X-9", bank: "B", name: "N", first_seen: null }, memo: null, ...extra,
  };
}

async function main() {
  const ACK = { decision: "ACK", reason_codes: ["NONE"], matched_rules: [], actions: [] };

  // --- validation
  check("malformed json", (await post("{bad", true)).body, { error: "MALFORMED_JSON" });
  check("array body", (await post("[1,2]", true)).body, { error: "MALFORMED_JSON" });
  check("unknown session", (await post(transfer("nope", 2, 5))).body, { error: "UNKNOWN_SESSION" });

  const v = "V-" + Date.now();
  check("start", (await post(session(v, []))).body, ACK);
  check("unknown type", (await post({ ...transfer(v, 2, 5), type: "WIRE" })).body, { error: "UNKNOWN_TYPE" });
  check("missing amount", (await post({ ...transfer(v, 2, 5), amount: null })).body, { error: "MISSING_FIELD" });
  check("float amount", (await post(JSON.stringify(transfer(v, 2, 5)).replace('"amount":5', '"amount":5.0'), true)).body, { error: "INVALID_FIELD" });
  check("string amount", (await post({ ...transfer(v, 2, "5") })).body, { error: "INVALID_FIELD" });
  check("zero amount", (await post(transfer(v, 2, 0))).body, { error: "INVALID_FIELD" });
  check("bad rail", (await post(transfer(v, 2, 5, { rail: "SWIFT" }))).body, { error: "INVALID_FIELD" });
  check("bad ts", (await post({ ...transfer(v, 2, 5), ts: "2026-12-10 22:31:00" })).body, { error: "INVALID_FIELD" });
  const noFs = transfer(v, 2, 5);
  delete (noFs.counterparty as any).first_seen;
  check("first_seen key missing", (await post(noFs)).body, { error: "MISSING_FIELD" });
  check("unknown account", (await post(transfer(v, 2, 5, { account_id: "A-404" }))).body, { error: "UNKNOWN_ACCOUNT" });
  check("internal to unknown", (await post(transfer(v, 2, 5, { rail: "INTERNAL" }))).body, { error: "UNKNOWN_ACCOUNT" });
  check("valid after 400s", (await post(transfer(v, 2, 100))).body.balance_after, 9900);

  // --- duplicates and mismatch
  check("duplicate", (await post({ ...transfer(v, 2, 100), received_at: at(5) })).body.balance_after, 9900);
  check("mismatch", (await post(transfer(v, 2, 200))).body, { error: "PAYLOAD_MISMATCH" });

  // --- out of order, gap timeout, stale
  const t0 = Date.now();
  const late = post(transfer(v, 4, 100));
  await new Promise((r) => setTimeout(r, 50));
  const fill = await post(transfer(v, 3, 100));
  check("ooo: seq 3 first", fill.body.balance_after, 9800);
  check("ooo: seq 4 waits for 3", (await late).body.balance_after, 9700);
  const gap = await post(transfer(v, 6, 100)); // seq 5 is lost
  check("gap given up", gap.body.balance_after, 9600);
  check("gap waited about gap_timeout", Date.now() - t0 >= 300, true);
  check("stale", (await post(transfer(v, 5, 100))).body, { error: "STALE_SEQ" });

  // --- ledger: funds, holds, capacity, verdicts, freeze, internal
  const l = "L-" + Date.now();
  const rules = [
    { id: "R-H", priority: 10, enabled: true, text: "If the amount is 1000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest." },
    { id: "R-D", priority: 20, enabled: true, text: "If the amount is 7000 Taka or more, decline it as an account takeover, freeze the account, and don't check any further rules." },
  ];
  await post(session(l, rules, { cap: 1 }));
  let r = await post(transfer(l, 2, 1500));
  check("hold reserves", [r.body.decision, r.body.balance_after, r.body.matched_rules], ["HOLD", 8500, ["R-H"]]);
  r = await post(transfer(l, 3, 1200));
  check("capacity exceeded", [r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.balance_after], ["APPROVE", ["HOLD_CAPACITY_EXCEEDED"], ["R-H"], 7300]);
  check("verdict ack", (await post({ session_id: l, seq: 4, type: "ANALYST_VERDICT", ts: at(4), received_at: at(4), ref_seq: 2, verdict: "FRAUD" })).body, ACK);
  r = await post(transfer(l, 5, 100000));
  check("insufficient funds", [r.body.decision, r.body.reason_codes, r.body.balance_after], ["DECLINE", ["INSUFFICIENT_FUNDS"], 8800]);
  r = await post(transfer(l, 6, 7000, { counterparty: { account_id: "X-9", bank: "B", name: "N", first_seen: "2026-01-01" } }));
  check("decline + freeze", [r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.actions, r.body.balance_after],
    ["DECLINE", ["ACCOUNT_TAKEOVER"], ["R-H", "R-D"], [{ type: "FREEZE", account_id: "A-1" }], 8800]);
  r = await post(transfer(l, 7, 10));
  check("frozen", [r.body.decision, r.body.reason_codes], ["DECLINE", ["ACCOUNT_FROZEN"]]);
  r = await post({ session_id: l, seq: 8, type: "SALARY_CREDIT", ts: at(8), received_at: at(8), customer: customer("C-1"), account_id: "A-1", amount: 500, source: "ACME" });
  check("credit into frozen", [r.body.decision, r.body.balance_after], ["APPROVE", 9300]);


  // --- rules: disabled, priority ties, facts union, verdicts on INTERNAL, confirmed fraud
  const e = "E-" + Date.now();
  const erules = [
    { id: "R-B", priority: 5, enabled: true, text: "If the amount is 1 or more, approve it with no fraud reason and keep checking the rest." },
    { id: "R-A", priority: 5, enabled: true, text: "If the payee has been confirmed as a fraudster, decline it as mule activity and don't check any further rules." },
    { id: "R-OFF", priority: 1, enabled: false, text: "If the amount is 1 or more, decline it as card testing, freeze the account, and don't check any further rules." },
    { id: "R-Z", priority: 9, enabled: true, text: "If the largest transfer from this account in the 60 minutes before this one is 1 or more, hold it for the analysts as mule activity, and keep checking the rest." },
  ];
  await post(session(e, erules, { cap: 5 }));
  const internal = { rail: "INTERNAL", counterparty: { account_id: "A-2", bank: "Byte City", name: "B", first_seen: "2026-12-01" } };
  r = await post(transfer(e, 2, 1000, internal));
  check("disabled skipped, tie by id, missing fact null", [r.body.decision, r.body.matched_rules, r.body.facts], ["APPROVE", ["R-B"], { "counterparty.confirmed_fraud": false, "f.tr_max_60m": null }]);
  r = await post(transfer(e, 3, 1000, internal));
  check("hold on second transfer", [r.body.decision, r.body.matched_rules, r.body.balance_after], ["HOLD", ["R-B", "R-Z"], 8000]);
  await post({ session_id: e, seq: 4, type: "ANALYST_VERDICT", ts: at(4), received_at: at(4), ref_seq: 3, verdict: "LEGIT" });
  r = await post({ ...transfer(e, 5, 100), customer: customer("C-2"), account_id: "A-2", counterparty: { account_id: "X-7", bank: "B", name: "N", first_seen: null } });
  check("LEGIT credits internal receiver (5000+1000+1000-100)", r.body.balance_after, 6900);
  await post({ session_id: e, seq: 6, type: "ANALYST_VERDICT", ts: at(6), received_at: at(6), ref_seq: 5, verdict: "FRAUD" });
  r = await post(transfer(e, 7, 50, { counterparty: { account_id: "X-7", bank: "B", name: "N", first_seen: null } }));
  check("FRAUD verdict marks payee", [r.body.decision, r.body.matched_rules, r.body.facts["counterparty.confirmed_fraud"]], ["DECLINE", ["R-A"], true]);

  // --- rules replaced mid-night, default HOLD uses capacity
  const u = "U-" + Date.now();
  await post(session(u, [], { cap: 1 }));
  await post({ session_id: u, seq: 2, type: "RULES_UPDATE", ts: at(2), received_at: at(2),
    rules: { version: "R-2", default: { decision: "HOLD", reason: "NONE" }, rules: [
      { id: "R-M", priority: 1, enabled: true, text: "If the memo contains any of these, ignoring case: \"পুরস্কার\", decline it as a social engineering scam and keep checking the rest." }] } });
  r = await post(transfer(u, 3, 10, { memo: "আপনার পুরস্কার" }));
  check("new ruleset live, Bangla contains_any", [r.body.decision, r.body.matched_rules], ["DECLINE", ["R-M"]]);
  r = await post(transfer(u, 4, 10));
  check("default HOLD", [r.body.decision, r.body.reason_codes], ["HOLD", ["NONE"]]);
  r = await post(transfer(u, 5, 10));
  check("default HOLD over capacity", [r.body.decision, r.body.reason_codes], ["APPROVE", ["HOLD_CAPACITY_EXCEEDED"]]);

  // --- concurrency: a burst of 30 for one balance
  const c = "C-" + Date.now();
  await post(session(c, []));
  const burst = [];
  for (let s = 31; s >= 2; s--) burst.push(post(transfer(c, s, 500)));
  const out = await Promise.all(burst);
  const approved = out.filter((x) => x.body.decision === "APPROVE").length;
  check("burst approves exactly 20", approved, 20);

  console.log(failures ? `${failures} checks failed` : "all checks passed");
  process.exit(failures ? 1 : 0);
}
main();
````

</details>

**Commit:**

```bash
git add test/scenarios.ts
git commit -m "Add scenario tests for ordering, the ledger, rule changes and verdicts" -m "Covers the behaviour Night 0 doesn't exercise: lost and late seqs, holds and capacity, verdicts releasing or capturing money, rule priority ties and rules changing in the middle of a night."
```

### Step 5: Add an edge-case test pass covering every pitfall we listed

**Files:** `test/edge.ts`

86 edge-case checks grouped into validation, idempotency and out-of-order, ledger, rules engine, facts and features, and isolation and concurrency. It exports `runEdge()` so the same code can be bundled and run against the live service from a browser. Run it with `npx tsx test/edge.ts http://localhost:3000`.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- test/edge.ts
```

<details><summary><code>test/edge.ts</code> (335 lines)</summary>

````ts
// Edge cases from the problem statement, the rule language and our pitfalls
// list. Runs against a running service:
//   npx tsx test/edge.ts [baseUrl]
// The same code is bundled for the browser to test the live deployment.

type Res = { status: number; body: any; ms: number };

export async function runEdge(base: string, log: (s: string) => void): Promise<number> {
  let failures = 0;
  const uid = Date.now().toString(36);

  async function post(body: unknown, raw = false): Promise<Res> {
    const t = Date.now();
    const res = await fetch(`${base}/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw ? (body as string) : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), ms: Date.now() - t };
  }
  // key order doesn't matter in JSON objects
  const stable = (x: any): string =>
    Array.isArray(x) ? `[${x.map(stable).join(",")}]`
    : x && typeof x === "object" ? `{${Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + stable(x[k])).join(",")}}`
    : JSON.stringify(x);
  function check(name: string, got: unknown, want: unknown) {
    const ok = stable(got) === stable(want);
    if (!ok) failures++;
    log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // Dhaka time, minutes after 22:30 on 10 Dec 2026
  const at = (m: number) => new Date(Date.UTC(2026, 11, 10, 22, 30) + m * 60000).toISOString().slice(0, 19) + "+06:00";
  const cust = (id: string, extra: any = {}) => ({
    id, segment: "SALARIED", age_band: "26-35", avg_monthly_out: 30000, home_geo: "Rajshahi",
    account_age_days: 1000, last_active_days: 1, ...extra,
  });
  const ACK = { decision: "ACK", reason_codes: ["NONE"], matched_rules: [], actions: [] };
  const rule = (id: string, text: string, priority = 10, enabled = true) => ({ id, priority, enabled, text });

  function start(sid: string, rules: any[], o: any = {}) {
    return {
      session_id: sid, seq: 1, type: "SESSION_START", ts: at(0), received_at: at(0),
      config: {
        night_start: at(0), night_end: at(330), hold_capacity_per_hour: o.cap ?? 5, gap_timeout_ms: o.gap ?? 400,
        accounts: o.accounts ?? [
          { account_id: "A-1", customer_id: "C-1", balance: 10000 },
          { account_id: "A-2", customer_id: "C-2", balance: 5000 },
        ],
        rules: { version: "R-1", default: o.def ?? { decision: "APPROVE", reason: "NONE" }, rules },
      },
    };
  }
  const env = (sid: string, seq: number, type: string, m = seq) => ({ session_id: sid, seq, type, ts: at(m), received_at: at(m) });
  const tr = (sid: string, seq: number, amount: number, x: any = {}, m = seq) => ({
    ...env(sid, seq, "TRANSFER", m), customer: cust("C-1"), account_id: "A-1", amount, rail: "NPSB",
    device_id: "D-1", geo: "Dhaka", counterparty: { account_id: "X-9", bank: "B", name: "N", first_seen: null }, ...x,
  });
  const card = (sid: string, seq: number, amount: number, x: any = {}, m = seq) => ({
    ...env(sid, seq, "CARD_TXN", m), customer: cust("C-1"), account_id: "A-1", amount, card_id: "K-1",
    merchant: { id: "M-1", category: "GROCERY", country: "BD" }, entry_mode: "POS", ...x,
  });
  const login = (sid: string, seq: number, success: boolean, x: any = {}, m = seq) => ({
    ...env(sid, seq, "LOGIN", m), customer: cust("C-1"), device_id: "D-1", geo: "Dhaka", success, ...x,
  });
  const verdict = (sid: string, seq: number, ref: number, v: string) => ({ ...env(sid, seq, "ANALYST_VERDICT"), ref_seq: ref, verdict: v });
  const without = (o: any, path: string) => {
    const c = JSON.parse(JSON.stringify(o));
    const parts = path.split(".");
    let x = c;
    for (const p of parts.slice(0, -1)) x = x[p];
    delete x[parts[parts.length - 1]];
    return c;
  };
  const withv = (o: any, path: string, v: unknown) => {
    const c = JSON.parse(JSON.stringify(o));
    const parts = path.split(".");
    let x = c;
    for (const p of parts.slice(0, -1)) x = x[p];
    x[parts[parts.length - 1]] = v;
    return c;
  };
  const err = async (b: any, raw = false) => {
    const r = await post(b, raw);
    return [r.status, r.body.error];
  };

  // ------------------------------------------------------------ validation
  log("-- validation");
  const v = `V-${uid}`;
  check("number body", await err("42", true), [400, "MALFORMED_JSON"]);
  check("string body", await err('"hi"', true), [400, "MALFORMED_JSON"]);
  check("empty body", await err("", true), [400, "MALFORMED_JSON"]);
  check("truncated json", await err('{"a":', true), [400, "MALFORMED_JSON"]);
  check("event before SESSION_START", await err(tr(v, 2, 10)), [400, "UNKNOWN_SESSION"]);
  check("config missing gap_timeout_ms", await err(without(start(`V2-${uid}`, []), "config.gap_timeout_ms")), [400, "MISSING_FIELD"]);
  check("config account balance as string", await err(withv(start(`V3-${uid}`, []), "config.accounts.0.balance", "5")), [400, "INVALID_FIELD"]);
  check("start", (await post(start(v, []))).body, ACK);
  check("duplicate SESSION_START", (await post(start(v, []))).body, ACK);
  check("missing session_id", await err(without(tr(v, 2, 10), "session_id")), [400, "MISSING_FIELD"]);
  check("seq null", await err(withv(tr(v, 2, 10), "seq", null)), [400, "MISSING_FIELD"]);
  check("seq as string", await err(withv(tr(v, 2, 10), "seq", "2")), [400, "INVALID_FIELD"]);
  check("seq 2.0 float", await err(JSON.stringify(tr(v, 2, 10)).replace('"seq":2', '"seq":2.0'), true), [400, "INVALID_FIELD"]);
  check("unknown type", await err(withv(tr(v, 2, 10), "type", "REFUND")), [400, "UNKNOWN_TYPE"]);
  check("ts without +06:00", await err(withv(tr(v, 2, 10), "ts", "2026-12-10T22:32:00Z")), [400, "INVALID_FIELD"]);
  check("ts impossible date", await err(withv(tr(v, 2, 10), "ts", "2026-02-30T22:32:00+06:00")), [400, "INVALID_FIELD"]);
  check("ts with millis", await err(withv(tr(v, 2, 10), "ts", "2026-12-10T22:32:00.000+06:00")), [400, "INVALID_FIELD"]);
  check("amount negative", await err(tr(v, 2, -5)), [400, "INVALID_FIELD"]);
  check("amount boolean", await err(tr(v, 2, true as any)), [400, "INVALID_FIELD"]);
  check("amount 10.5", await err(tr(v, 2, 10.5)), [400, "INVALID_FIELD"]);
  check("amount missing", await err(without(tr(v, 2, 10), "amount")), [400, "MISSING_FIELD"]);
  check("customer.home_geo missing", await err(without(tr(v, 2, 10), "customer.home_geo")), [400, "MISSING_FIELD"]);
  check("customer.segment unknown", await err(withv(tr(v, 2, 10), "customer.segment", "VIP")), [400, "INVALID_FIELD"]);
  check("customer.age_band unknown", await err(withv(tr(v, 2, 10), "customer.age_band", "61+")), [400, "INVALID_FIELD"]);
  check("customer as string", await err(withv(tr(v, 2, 10), "customer", "C-1")), [400, "INVALID_FIELD"]);
  check("counterparty.bank missing", await err(without(tr(v, 2, 10), "counterparty.bank")), [400, "MISSING_FIELD"]);
  check("first_seen bad format", await err(withv(tr(v, 2, 10), "counterparty.first_seen", "2026/01/01")), [400, "INVALID_FIELD"]);
  check("first_seen key missing", await err(without(tr(v, 2, 10), "counterparty.first_seen")), [400, "MISSING_FIELD"]);
  check("rail unknown", await err(tr(v, 2, 10, { rail: "SWIFT" })), [400, "INVALID_FIELD"]);
  check("device_id missing", await err(without(tr(v, 2, 10), "device_id")), [400, "MISSING_FIELD"]);
  check("card entry_mode unknown", await err(card(v, 2, 10, { entry_mode: "SWIPE" })), [400, "INVALID_FIELD"]);
  check("card merchant.country missing", await err(without(card(v, 2, 10), "merchant.country")), [400, "MISSING_FIELD"]);
  check("login success as string", await err(login(v, 2, "true" as any)), [400, "INVALID_FIELD"]);
  check("verdict unknown", await err(verdict(v, 2, 1, "MAYBE")), [400, "INVALID_FIELD"]);
  check("verdict ref_seq string", await err(withv(verdict(v, 2, 1, "FRAUD"), "ref_seq", "1")), [400, "INVALID_FIELD"]);
  check("unknown account", await err(tr(v, 2, 10, { account_id: "A-404" })), [400, "UNKNOWN_ACCOUNT"]);
  check("salary to unknown account", await err({ ...env(v, 2, "SALARY_CREDIT"), customer: cust("C-1"), account_id: "A-9", amount: 5, source: "X" }), [400, "UNKNOWN_ACCOUNT"]);
  check("INTERNAL to X- account", await err(tr(v, 2, 10, { rail: "INTERNAL" })), [400, "UNKNOWN_ACCOUNT"]);
  check("RULES_UPDATE without rules", await err(env(v, 2, "RULES_UPDATE")), [400, "MISSING_FIELD"]);
  let r = await post({ ...tr(v, 2, 10), memo: undefined, extra_field: { anything: [1, 2] } });
  check("memo absent + unknown extra fields accepted", [r.status, r.body.decision, r.body.balance_after], [200, "APPROVE", 9990]);
  r = await post(tr(v, 3, 10, { memo: null }));
  check("memo null accepted", [r.status, r.body.decision], [200, "APPROVE"]);
  check("SESSION_END ack", (await post(env(v, 4, "SESSION_END"))).body, ACK);

  // ------------------------------------------------------------ idempotency and ordering
  log("-- idempotency and out-of-order");
  const o = `O-${uid}`;
  await post(start(o, [rule("R-H", "If the amount is 1000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.")], { gap: 1500 }));
  r = await post(tr(o, 2, 1000));
  check("first answer HOLD", [r.body.decision, r.body.balance_after], ["HOLD", 9000]);
  await post({ ...env(o, 3, "RULES_UPDATE"), rules: { version: "R-2", default: { decision: "APPROVE", reason: "NONE" }, rules: [] } });
  r = await post({ ...tr(o, 2, 1000), received_at: at(9) });
  check("duplicate after rules changed repeats first answer", [r.body.decision, r.body.balance_after, r.body.matched_rules], ["HOLD", 9000, ["R-H"]]);
  check("same seq, different payload", await err(tr(o, 2, 999)), [409, "PAYLOAD_MISMATCH"]);
  // seq 5 arrives before 4, twice, plus a mismatching copy while buffered
  const p5a = post(tr(o, 5, 100));
  await sleep(30);
  const p5b = post(tr(o, 5, 100));
  await sleep(30);
  check("mismatch while buffered", await err(tr(o, 5, 101)), [409, "PAYLOAD_MISMATCH"]);
  r = await post(tr(o, 4, 100));
  const [a5, b5] = await Promise.all([p5a, p5b]);
  check("seq 4 processed first", r.body.balance_after, 8900);
  check("buffered seq 5 and its duplicate get the same answer", [a5.body.balance_after, b5.body.balance_after], [8800, 8800]);
  // seqs 6, 7, 8 lost; 9 arrives alone and waits one gap timeout, not three
  r = await post(tr(o, 9, 100));
  check("three lost seqs given up together (waited one gap)", [r.body.balance_after, r.ms >= 1450 && r.ms < 4000], [8700, true]);
  check("late copy of given-up seq", await err(tr(o, 7, 100)), [409, "STALE_SEQ"]);
  check("late copy of another given-up seq", await err(tr(o, 6, 100)), [409, "STALE_SEQ"]);
  // a 400 does not take the turn: invalid seq 10 then valid seq 10
  check("invalid copy of seq 10", await err(tr(o, 10, 0)), [400, "INVALID_FIELD"]);
  r = await post(tr(o, 10, 100));
  check("valid seq 10 after its invalid copy", [r.status, r.body.balance_after], [200, 8600]);
  // a 30-request out-of-order rush in one night stays exact
  const rush = [];
  for (let s = 40; s >= 11; s--) rush.push(post(tr(o, s, 100)));
  const rr = await Promise.all(rush);
  check("reversed rush of 30 ends at the right balance", Math.min(...rr.map((x) => x.body.balance_after)), 5600);

  // ------------------------------------------------------------ ledger
  log("-- ledger");
  const l = `L-${uid}`;
  await post(start(l, [
    rule("R-H", "If the amount is 1000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.", 10),
    rule("R-D", "If the amount is 7000 Taka or more, decline it as an account takeover and keep checking the rest.", 20),
  ], { cap: 1, accounts: [{ account_id: "A-1", customer_id: "C-1", balance: 10000 }, { account_id: "A-2", customer_id: "C-2", balance: 0 }] }));
  r = await post(tr(l, 2, 1000, {}, 10)); // 22:40
  check("hold reserves", [r.body.decision, r.body.balance_after], ["HOLD", 9000]);
  r = await post(tr(l, 3, 1000, {}, 20)); // 22:50, same hour, capacity 1 used
  check("capacity used up -> APPROVE + HOLD_CAPACITY_EXCEEDED, matched kept", [r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.balance_after], ["APPROVE", ["HOLD_CAPACITY_EXCEEDED"], ["R-H"], 8000]);
  r = await post(tr(l, 4, 1000, {}, 35)); // 23:05, new hour
  check("new clock hour has fresh capacity", [r.body.decision, r.body.balance_after], ["HOLD", 7000]);
  await post(verdict(l, 5, 2, "FRAUD"));
  r = await post(tr(l, 6, 7000, {}, 40));
  check("FRAUD released the hold; DECLINE wins and only DECLINE reasons are listed", [r.body.decision, r.body.reason_codes, r.body.actions, r.body.balance_after], ["DECLINE", ["ACCOUNT_TAKEOVER"], [], 8000]);
  await post(verdict(l, 7, 2, "FRAUD")); // repeated
  await post(verdict(l, 8, 2, "LEGIT")); // already resolved
  await post(verdict(l, 9, 3, "LEGIT")); // was a capacity APPROVE, not a hold
  await post(verdict(l, 10, 99, "FRAUD")); // future
  await post(verdict(l, 11, 1, "FRAUD")); // not a money event
  r = await post(tr(l, 12, 10, {}, 45));
  check("repeated / resolved / non-hold / future verdicts change nothing", r.body.balance_after, 7990);
  r = await post(tr(l, 13, 7990, {}, 46));
  check("amount equal to balance passes funds check", [r.body.decision, r.body.reason_codes], ["DECLINE", ["ACCOUNT_TAKEOVER"]]);
  r = await post(tr(l, 14, 7991, {}, 47));
  check("amount above balance -> INSUFFICIENT_FUNDS, no facts needed", [r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.actions, r.body.balance_after], ["DECLINE", ["INSUFFICIENT_FUNDS"], [], [], 7990]);
  r = await post(tr(l, 15, 500, { rail: "INTERNAL", counterparty: { account_id: "A-2", bank: "Byte City", name: "B", first_seen: "2026-01-01" } }, 48));
  check("approved INTERNAL debits sender", [r.body.decision, r.body.balance_after], ["APPROVE", 7490]);
  r = await post({ ...env(l, 16, "BILL_PAY", 49), customer: cust("C-2"), account_id: "A-2", amount: 500, biller_category: "GAS" });
  check("... and credited the receiver at once", [r.body.decision, r.body.balance_after], ["APPROVE", 0]);
  r = await post({ ...env(l, 17, "MFS_CASHOUT", 50), customer: cust("C-1"), account_id: "A-1", amount: 1000, agent_id: "AG-1", geo: "Dhaka" });
  check("cash-out goes through the rules too (hour 23 capacity already used)", [r.body.decision, r.body.reason_codes, r.body.balance_after], ["APPROVE", ["HOLD_CAPACITY_EXCEEDED"], 6490]);
  await post(verdict(l, 18, 17, "LEGIT"));
  r = await post({ ...env(l, 19, "REMITTANCE_IN", 51), customer: cust("C-1"), account_id: "A-1", amount: 10, source_country: "AE" });
  check("LEGIT on a non-hold changes nothing; remittance credits", [r.body.decision, r.body.reason_codes, r.body.balance_after], ["APPROVE", ["NONE"], 6500]);

  await post(verdict(l, 20, 4, "LEGIT"));
  r = await post({ ...env(l, 21, "REMITTANCE_IN", 52), customer: cust("C-1"), account_id: "A-1", amount: 1, source_country: "AE" });
  check("LEGIT on an open hold captures it (no money back)", r.body.balance_after, 6501);

  // capacity 0 and default HOLD / DECLINE
  const z = `Z-${uid}`;
  await post(start(z, [], { cap: 0, def: { decision: "HOLD", reason: "NONE" } }));
  r = await post(tr(z, 2, 10));
  check("capacity 0: default HOLD becomes APPROVE", [r.body.decision, r.body.reason_codes, r.body.matched_rules], ["APPROVE", ["HOLD_CAPACITY_EXCEEDED"], []]);
  const zd = `ZD-${uid}`;
  await post(start(zd, [], { def: { decision: "DECLINE", reason: "MULE_ACTIVITY" } }));
  r = await post(tr(zd, 2, 10));
  check("default DECLINE never freezes", [r.body.decision, r.body.reason_codes, r.body.actions, r.body.balance_after], ["DECLINE", ["MULE_ACTIVITY"], [], 10000]);

  // freeze
  const f = `F-${uid}`;
  await post(start(f, [rule("R-F", "If the amount is 5000 Taka or more, decline it as an account takeover, freeze the account, and don't check any further rules.")],
    { accounts: [{ account_id: "A-1", customer_id: "C-1", balance: 10000 }, { account_id: "A-2", customer_id: "C-2", balance: 0 }] }));
  r = await post(tr(f, 2, 6000));
  check("DECLINE + freeze action", [r.body.decision, r.body.actions, r.body.balance_after], ["DECLINE", [{ type: "FREEZE", account_id: "A-1" }], 10000]);
  r = await post(card(f, 3, 1));
  check("frozen account declines everything out", [r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.actions], ["DECLINE", ["ACCOUNT_FROZEN"], [], []]);
  r = await post({ ...env(f, 4, "SALARY_CREDIT"), customer: cust("C-1"), account_id: "A-1", amount: 100, source: "ACME" });
  check("salary still credited to frozen account", [r.body.decision, r.body.balance_after], ["APPROVE", 10100]);
  r = await post(tr(f, 5, 100, { customer: cust("C-2"), account_id: "A-2" }));
  check("other account not frozen (and 0 balance -> insufficient)", r.body.reason_codes, ["INSUFFICIENT_FUNDS"]);

  // ------------------------------------------------------------ rules engine
  log("-- rules engine");
  const e = `E-${uid}`;
  await post(start(e, [
    rule("R-OFF", "If the amount is 1 or more, decline it as card testing, freeze the account, and don't check any further rules.", 1, false),
    rule("R-b", "If the amount is 1 or more, approve it with no fraud reason and keep checking the rest.", 5),
    rule("R-B", "If the amount is 1 or more, hold it for the analysts as mule activity, and don't check any further rules.", 5),
    rule("R-LATE", "If the customer has failed to log in 1 or more times in the 30 minutes before this event, decline it as an account takeover and keep checking the rest.", 50),
    rule("R-NUM", "If whether the payee is new equals the number 1, decline it as card testing and keep checking the rest.", 60),
    rule("R-NOTIN", "If it is not the case that the memo is none of these: \"x\", hold it for the analysts as a social engineering scam, and keep checking the rest.", 70),
  ]));
  r = await post(tr(e, 2, 10));
  check("disabled skipped; ties by id code-point order (R-B before R-b); stop ends evaluation",
    [r.body.decision, r.body.matched_rules], ["HOLD", ["R-B"]]);
  check("facts still list every enabled rule's facts (incl. after stop), event.* not echoed",
    r.body.facts, { "f.failed_logins_30m": 0, "counterparty.is_new": true });

  const e2 = `E2-${uid}`;
  await post(start(e2, [
    rule("R-NUM", "If whether the payee is new equals the number 1, decline it as card testing and keep checking the rest.", 1),
    rule("R-NOTIN", "If it is not the case that the memo is none of these: \"x\", hold it for the analysts as a social engineering scam, and keep checking the rest.", 2),
    rule("R-EMPTY", "If the memo contains any of these, ignoring case: \"\", approve it with no fraud reason and keep checking the rest.", 3),
    rule("R-BN", "If the memo contains any of these, ignoring case: \"LOTTERY\", \"পুরস্কার\", decline it as a social engineering scam and keep checking the rest.", 4),
    rule("R-MISS", "If the device change of the customer's latest device change was 5 minutes ago or less, decline it as an account takeover and keep checking the rest.", 5),
  ]));
  r = await post(tr(e2, 2, 10, { memo: null }));
  check("boolean never equals the number 1; not_in on missing is false so 'not' makes it true; contains on missing false",
    [r.body.decision, r.body.matched_rules], ["HOLD", ["R-NOTIN"]]);
  r = await post(tr(e2, 3, 10, { memo: "You WON the Lottery" }));
  check("contains_any ignores case; empty string matches any present memo", [r.body.decision, r.body.matched_rules], ["DECLINE", ["R-EMPTY", "R-BN"]]);
  r = await post(tr(e2, 4, 10, { memo: "আপনার পুরস্কার" }));
  check("Bangla memo matches", r.body.matched_rules, ["R-EMPTY", "R-BN"]);

  // ------------------------------------------------------------ facts and features
  log("-- facts and features");
  const ft = `FT-${uid}`;
  await post(start(ft, [
    rule("R1", "If the hour on the Dhaka clock is 0 or more, and the customer's home city is \"nowhere\", approve it with no fraud reason and keep checking the rest."),
    rule("R2", "If the payment is not made from the customer's home city, approve it with no fraud reason and keep checking the rest."),
    rule("R3", "If the amount as a percentage of the customer's average monthly outgoing amount is 300 or more, approve it with no fraud reason and keep checking the rest."),
    rule("R4", "If the customer first paid this payee 3 days ago or less, approve it with no fraud reason and keep checking the rest."),
    rule("R5", "If the customer added this payee as a beneficiary 30 minutes ago or less, approve it with no fraud reason and keep checking the rest."),
    rule("R6", "If the same card made 2 or more card payments in the 5 minutes before this one, approve it with no fraud reason and keep checking the rest."),
    rule("R7", "If the number of different accounts that sent transfers to this payee in the 15 minutes before this one, counting this one, is 2 or more, approve it with no fraud reason and keep checking the rest."),
    rule("R8", "If the account made 2 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, approve it with no fraud reason and keep checking the rest."),
    rule("R9", "If the account's available balance just before this event is 1 or more, approve it with no fraud reason and keep checking the rest."),
    rule("R10", "If the largest transfer from this account in the 60 minutes before this one is 1 or more, approve it with no fraud reason and keep checking the rest."),
    rule("R11", "If the payee has been confirmed as a fraudster by the analysts, approve it with no fraud reason and keep checking the rest."),
  ], { accounts: [{ account_id: "A-1", customer_id: "C-1", balance: 100000 }, { account_id: "A-2", customer_id: "C-2", balance: 5000 }] }));
  await post({ ...env(ft, 2, "BENEFICIARY_ADD", 0), customer: cust("C-1"), beneficiary: { account_id: "X-5", bank: "B", name: "N" } });
  r = await post(tr(ft, 3, 100000, { customer: cust("C-1", { avg_monthly_out: 0 }), counterparty: { account_id: "X-5", bank: "B", name: "N", first_seen: "2026-12-08" }, geo: "Rajshahi" }, 12));
  // 100000 > balance 100000? equal -> passes
  check("built-ins on a transfer at 22:42", r.body.facts, {
    "txn.hour": 22, "txn.geo_is_home": true, "txn.amount_pct_of_monthly_avg": 10000000, "counterparty.first_seen_days": 2,
    "counterparty.mins_since_beneficiary_add": 12, "f.card_cnt_5m": null, "f.senders_15m": 1, "f.out_count_10m": 0,
    "account.balance": 100000, "f.tr_max_60m": null, "counterparty.confirmed_fraud": false,
  });
  r = await post(card(ft, 4, 5000, {}, 22));
  check("insufficient-funds event still declined (history keeps it)", r.body.reason_codes, ["INSUFFICIENT_FUNDS"]);
  await post({ ...env(ft, 5, "SALARY_CREDIT", 23), customer: cust("C-1"), account_id: "A-1", amount: 50000, source: "ACME" });
  r = await post(card(ft, 6, 10, {}, 27)); // 22:57, card at 22:52 is exactly 5 min earlier
  check("card features: window [t-5, t] inclusive and declined events count; transfer-only facts null",
    [r.body.facts["f.card_cnt_5m"], r.body.facts["f.out_count_10m"], r.body.facts["txn.geo_is_home"], r.body.facts["counterparty.is_new"], r.body.facts["f.senders_15m"], r.body.facts["counterparty.first_seen_days"]],
    [1, 1, null, undefined, null, null]);
  check("txn.hour after 22:57 still 22; balance before", [r.body.facts["txn.hour"], r.body.facts["account.balance"]], [22, 50000]);
  r = await post(tr(ft, 7, 10, { customer: cust("C-2"), account_id: "A-2", counterparty: { account_id: "X-5", bank: "B", name: "N", first_seen: null } }, 31));
  check("senders to the same payee from 2 accounts (this one counted); hour 23", [r.body.facts["f.senders_15m"], r.body.facts["txn.hour"], r.body.facts["counterparty.first_seen_days"]], [1, 23, null]);
  await post(verdict(ft, 8, 3, "FRAUD"));
  r = await post(tr(ft, 9, 10, { customer: cust("C-2"), account_id: "A-2", counterparty: { account_id: "X-5", bank: "B", name: "N", first_seen: null } }, 33));
  check("FRAUD verdict on an APPROVED transfer marks the payee", [r.body.facts["counterparty.confirmed_fraud"], r.body.facts["f.senders_15m"]], [true, 1]);

  // Night 0's feature over a ruleset added later
  const n = `N-${uid}`;
  await post(start(n, []));
  await post(login(n, 2, false, {}, 10)); // 22:40
  await post(login(n, 3, false, {}, 33)); // 23:03
  await post({ ...env(n, 4, "SIM_SWAP", 35), customer: cust("C-1") });
  await post({ ...env(n, 5, "RULES_UPDATE", 40), rules: { version: "R-2", default: { decision: "APPROVE", reason: "NONE" }, rules: [
    rule("R-ATO-03", "If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest."),
    rule("R-15", "If the customer has failed to log in 1 or more times in the 15 minutes before this event, decline it as an account takeover and keep checking the rest.", 20)] } });
  r = await post(tr(n, 6, 100, {}, 50)); // 23:20; 22:35 window start includes 22:40
  check("new ruleset's feature sees earlier events; undefined window is missing", [r.body.decision, r.body.matched_rules, r.body.facts], ["HOLD", ["R-ATO-03"], { "f.failed_logins_45m": 2, "f.mins_since_sim_swap": 15 }]);

  // ------------------------------------------------------------ isolation and concurrency
  log("-- isolation and concurrency");
  const nights = [0, 1, 2, 3, 4].map((i) => `I${i}-${uid}`);
  await Promise.all(nights.map((s, i) => post(start(s, [], { accounts: [{ account_id: "A-1", customer_id: "C-1", balance: 1000 * (i + 1) }] }))));
  const all = await Promise.all(nights.map((s) => Promise.all(Array.from({ length: 30 }, (_, k) => post(tr(s, 31 - k, 100))))));
  check("5 nights, same account id, 30-request rushes each: approvals = balance/100",
    all.map((rs) => rs.filter((x) => x.body.decision === "APPROVE").length), [10, 20, 30, 30, 30]);
  check("slowest response in the rush (ms) under 8000", Math.max(...all.flat().map((x) => x.ms)) < 8000, true);

  log(failures ? `${failures} checks failed` : "all edge checks passed");
  return failures;
}

// node entry point
if (typeof process !== "undefined" && process.argv?.[1]?.includes("edge")) {
  runEdge(process.argv[2] ?? "http://localhost:3000", console.log).then((f) => process.exit(f ? 1 : 0));
}
````

</details>

**Commit:**

```bash
git add test/edge.ts
git commit -m "Add an edge-case test pass covering every pitfall we listed" -m "86 checks across validation, ordering, the ledger, rule evaluation, facts and isolation between nights, using the spec's 1500 ms gap timeout so it also passes over a real network."
```

## Push your branch

```bash
git push -u origin feature/rule-engine-facts
```

Then tell the team lead it's pushed. Don't push anything else to `main`; the branches are merged together at the end. Push by **9:15 PM Dhaka time** at the latest.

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

**Several matches.** As the organisers clarified, the strictest decision wins (`DECLINE` > `HOLD` >
`APPROVE`), and `reason_codes` lists only the reasons of the matched rules with that decision, in order,
without duplicates. `NONE` is dropped when there is any other reason. `matched_rules` still lists every
rule that matched. No match gives the ruleset default.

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

## Where this came from

These are the commits in the reference project (hackathon-ruet) that built this part. Your steps produce the same final files.

- `10896fe` Add built-in facts and history features
- `a5df47a` Add rule evaluation engine
- `3415dfd` Add Night 0 replay and parser check scripts
- `8878389` Add scenario tests for validation, ordering and the ledger
- `b38c7cc` Add scenario tests for rule ordering, mid-night rule changes and verdicts
- `b69ec4f` Add an edge-case test pass and fix cash-out agent rules
- `e1dbed6` Use the spec's 1500 ms gap timeout in the out-of-order edge test
