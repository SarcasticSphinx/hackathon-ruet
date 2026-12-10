# Member 2: Night state, ordering, ledger and the database backup

## What this part does

This part owns one night (a session) from start to end. It makes sure events are handled strictly in
`seq` order even when they arrive out of order, answers duplicates with the same response, keeps the
ledger (balances, holds, freezes, verdicts) and backs every processed event up to Postgres (Neon) so a
restart doesn't lose the night.

## Your workflow at a glance

We submit the project in the team repo **mirzawajihali/bytecity-hackathon-preli**. The complete, tested project lives in **SarcasticSphinx/hackathon-ruet**, which is our reference: you take your files from it, commit them in the team repo and push your own branch there.

You work on the branch `feature/session-ledger` and make 2 commits. Each step says which files to create, gives the full code, explains what it does, and gives the exact git commands and commit message.

| Step | File | Lines |
| --- | --- | --- |
| 1 | `src/session.ts` | 304 |
| 2 | `src/store.ts` | 87 |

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
git checkout -b feature/session-ledger
```

Each step has two ways to create the files. Copy the file from the reference project with `git checkout ruet/main -- <file>` (fastest, and exactly the right content), or paste the code shown. If you paste, the file must end up exactly the same, or the merge will stop on it.

## Steps

### Step 1: Add the per-night sequencer, ledger and decision pipeline

**Files:** `src/session.ts`

The `Session` class, one per night. `submit()` handles duplicates (`PAYLOAD_MISMATCH`, `STALE_SEQ`) and parks events that arrive early. `drain()` processes everything that is next in `seq` order and arms the gap timer when blocked; `giveUp()` skips all missing seqs together when it fires. `process()` routes each type, `money()` is the decision pipeline (money in, frozen, funds, rules, hold capacity per Dhaka hour, freeze, apply) and `verdict()` releases or captures holds. `restore()` replays saved events after a restart.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/session.ts
```

<details><summary><code>src/session.ts</code> (304 lines)</summary>

````ts
// One night: its ledger, history, live rules and the seq sequencer.
import { canonical } from "./json";
import { FactContext, HistEvent, factValue, isReportedFact } from "./features";
import { CompiledRule, Ruleset, factsOf, runRules } from "./rules/engine";
import { compileRuleset } from "./rules/compile";
import { hourKey, toMs } from "./time";
import { MONEY_IN, MONEY_OUT, RequestError, isMoney } from "./validate";
import { saveEvent } from "./store";

export interface Reply {
  status: number;
  body: Record<string, any>;
}

interface Pending {
  ev: Record<string, any>;
  key: string; // canonical payload
  waiters: { resolve: (r: Reply) => void }[];
}

interface Hold {
  accountId: string;
  amount: number;
  receiver?: string; // INTERNAL transfer receiver
  open: boolean;
}

const ACK = () => ({ decision: "ACK", reason_codes: ["NONE"], matched_rules: [], actions: [] });

// Duplicates are compared without received_at, which can differ per delivery.
export function payloadKey(ev: Record<string, any>): string {
  const { received_at, ...rest } = ev;
  return canonical(rest);
}

export class Session {
  // sequencer
  private nextSeq = 1;
  private pending = new Map<number, Pending>();
  private stored = new Map<number, { key: string; reply: Reply }>();
  private gapTimer: NodeJS.Timeout | null = null;
  private draining = false;

  // bank state
  private gapTimeoutMs: number;
  private holdCapacity: number;
  private balances = new Map<string, number>();
  private frozen = new Set<string>();
  private holds = new Map<number, Hold>();
  private holdsPerHour = new Map<string, number>();
  private confirmedFraud = new Set<string>();
  private history: HistEvent[] = [];
  private processed = new Map<number, HistEvent>();
  private rules: Ruleset;

  constructor(public id: string, config: Record<string, any>) {
    this.gapTimeoutMs = config.gap_timeout_ms;
    this.holdCapacity = config.hold_capacity_per_hour;
    for (const a of config.accounts) this.balances.set(a.account_id, a.balance);
    // Until the first ruleset compiles, everything gets the default.
    this.rules = { version: "", default: config.rules.default, rules: [] };
  }

  hasAccount(id: string): boolean {
    return this.balances.has(id);
  }

  // Entry point for a valid event. Resolves when its turn has been processed.
  submit(ev: Record<string, any>): Promise<Reply> {
    const seq: number = ev.seq;
    const key = payloadKey(ev);

    const done = this.stored.get(seq);
    if (done) {
      if (done.key !== key) throw new RequestError(409, "PAYLOAD_MISMATCH");
      return Promise.resolve(done.reply);
    }
    if (seq < this.nextSeq) throw new RequestError(409, "STALE_SEQ");

    let p = this.pending.get(seq);
    if (p) {
      if (p.key !== key) throw new RequestError(409, "PAYLOAD_MISMATCH");
    } else {
      p = { ev, key, waiters: [] };
      this.pending.set(seq, p);
      // Start compiling rules right away so the turn itself is quick.
      if (ev.type === "RULES_UPDATE") compileRuleset(ev.rules).catch(() => {});
    }
    const promise = new Promise<Reply>((resolve) => p!.waiters.push({ resolve }));
    this.drain();
    return promise;
  }

  // Rebuild state after a restart by running the saved events again, in order.
  async restore(events: Record<string, any>[]) {
    for (const ev of events) {
      const reply = await this.process(ev);
      this.stored.set(ev.seq, { key: payloadKey(ev), reply });
      this.nextSeq = ev.seq + 1;
    }
  }

  // Process everything that is next in line, then arm the gap timer if blocked.
  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.pending.has(this.nextSeq)) {
        this.clearGapTimer();
        const seq = this.nextSeq;
        const p = this.pending.get(seq)!;
        let reply: Reply;
        try {
          reply = await this.process(p.ev);
        } catch (err) {
          console.error(`[${this.id}] seq ${seq} failed`, err);
          reply = { status: 200, body: ACK() };
        }
        this.stored.set(seq, { key: p.key, reply });
        this.pending.delete(seq);
        this.nextSeq = seq + 1;
        for (const w of p.waiters) w.resolve(reply);
        saveEvent(this.id, seq, JSON.stringify(p.ev));
      }
    } finally {
      this.draining = false;
    }
    if (this.pending.size > 0 && !this.gapTimer) {
      this.gapTimer = setTimeout(() => this.giveUp(), this.gapTimeoutMs);
    }
  }

  // The missing seqs did not arrive in time: skip all of them at once.
  private giveUp() {
    this.gapTimer = null;
    if (this.pending.size === 0 || this.pending.has(this.nextSeq)) return;
    this.nextSeq = Math.min(...this.pending.keys());
    this.drain();
  }

  private clearGapTimer() {
    if (this.gapTimer) clearTimeout(this.gapTimer);
    this.gapTimer = null;
  }

  // Runs one event in its turn.
  private async process(ev: Record<string, any>): Promise<Reply> {
    const type: string = ev.type;
    let reply: Reply;

    if (type === "SESSION_START") {
      reply = await this.applyRuleset(ev.config.rules);
    } else if (type === "RULES_UPDATE") {
      reply = await this.applyRuleset(ev.rules);
    } else if (type === "ANALYST_VERDICT") {
      this.verdict(ev);
      reply = { status: 200, body: ACK() };
    } else if (isMoney(type)) {
      reply = { status: 200, body: this.money(ev) };
    } else {
      reply = { status: 200, body: ACK() };
    }

    const h: HistEvent = { seq: ev.seq, type, tsMs: toMs(ev.ts), ev };
    this.history.push(h);
    this.processed.set(ev.seq, h);
    return reply;
  }

  private async applyRuleset(raw: Record<string, any>): Promise<Reply> {
    try {
      this.rules = await compileRuleset(raw);
      return { status: 200, body: ACK() };
    } catch (err) {
      console.error(`[${this.id}] ruleset failed to compile`, err);
      return { status: 422, body: { error: "COMPILATION_FAILED" } };
    }
  }

  private verdict(ev: Record<string, any>) {
    const ref: number = ev.ref_seq;
    const target = this.processed.get(ref);
    if (!target || ref >= ev.seq) return;

    if (ev.verdict === "FRAUD" && target.type === "TRANSFER") {
      this.confirmedFraud.add(target.ev.counterparty.account_id);
    }
    const hold = this.holds.get(ref);
    if (!hold || !hold.open) return;
    hold.open = false;
    if (ev.verdict === "FRAUD") {
      this.credit(hold.accountId, hold.amount); // release the reservation
    } else if (hold.receiver) {
      this.credit(hold.receiver, hold.amount); // captured; pay the receiver
    }
  }

  private credit(account: string, amount: number) {
    this.balances.set(account, (this.balances.get(account) ?? 0) + amount);
  }

  // The decision pipeline of Problem Statement §10.2.
  private money(ev: Record<string, any>): Record<string, any> {
    const account: string = ev.account_id;
    const amount: number = ev.amount;
    const before = this.balances.get(account)!;
    const result = (decision: string, reasons: string[], extra: Record<string, any> = {}) => ({
      decision,
      reason_codes: reasons,
      matched_rules: [] as string[],
      actions: [] as any[],
      balance_after: this.balances.get(account)!,
      ...extra,
    });

    // 1. money in
    if (MONEY_IN.has(ev.type)) {
      this.credit(account, amount);
      return result("APPROVE", ["NONE"], { explanation: `${ev.type} of ${amount} credited.` });
    }
    // 2. frozen
    if (this.frozen.has(account)) {
      return result("DECLINE", ["ACCOUNT_FROZEN"], { explanation: `Account ${account} is frozen.` });
    }
    // 3. funds
    if (before < amount) {
      return result("DECLINE", ["INSUFFICIENT_FUNDS"], {
        explanation: `Available balance ${before} is lower than ${amount}.`,
      });
    }

    // 4. rules
    const ctx: FactContext = {
      ev,
      tsMs: toMs(ev.ts),
      history: this.history,
      balanceBefore: before,
      confirmedFraud: this.confirmedFraud,
    };
    const cache = new Map<string, unknown>();
    const get = (name: string) => {
      if (!cache.has(name)) cache.set(name, factValue(name, ctx));
      return cache.get(name);
    };
    const res = runRules(this.rules, get);
    let decision = res.decision;
    let reasons = res.reasons;

    // facts: every reported fact any enabled rule reads
    const facts: Record<string, unknown> = {};
    for (const rule of this.rules.rules) {
      for (const f of factsOf(rule.when)) {
        if (isReportedFact(f)) facts[f] = get(f) ?? null;
      }
    }

    // 5. hold capacity
    if (decision === "HOLD") {
      const hk = hourKey(ev.ts);
      const used = this.holdsPerHour.get(hk) ?? 0;
      if (used >= this.holdCapacity) {
        decision = "APPROVE";
        reasons = ["HOLD_CAPACITY_EXCEEDED"];
      } else {
        this.holdsPerHour.set(hk, used + 1);
      }
    }

    // 6. freeze
    const actions: any[] = [];
    if (decision === "DECLINE" && res.matched.some((r) => r.then.decision === "DECLINE" && r.then.freeze)) {
      this.frozen.add(account);
      actions.push({ type: "FREEZE", account_id: account });
    }

    // 7. apply
    const receiver = ev.type === "TRANSFER" && ev.rail === "INTERNAL" ? ev.counterparty.account_id : undefined;
    if (decision === "APPROVE") {
      this.credit(account, -amount);
      if (receiver) this.credit(receiver, amount);
    } else if (decision === "HOLD") {
      this.credit(account, -amount);
      this.holds.set(ev.seq, { accountId: account, amount, receiver, open: true });
    }

    return {
      decision,
      reason_codes: reasons,
      matched_rules: res.matched.map((r) => r.id),
      actions,
      balance_after: this.balances.get(account)!,
      facts,
      explanation: explain(decision, reasons, res.matched, facts),
    };
  }
}

function explain(decision: string, reasons: string[], matched: CompiledRule[], facts: Record<string, unknown>) {
  const by = matched.length ? `by ${matched.map((r) => r.id).join(", ")}` : "by default";
  const list = Object.entries(facts)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(", ");
  return `${decision} ${by} (${reasons.join(", ")})` + (list ? `; facts: ${list}.` : ".");
}
````

</details>

**Commit:**

```bash
git add src/session.ts
git commit -m "Add the per-night sequencer, ledger and decision pipeline" -m "Events are processed strictly in seq order: early ones wait with their HTTP request held open, and when a gap outlasts gap_timeout_ms all missing seqs are given up together. Duplicates get the stored answer, compared without received_at. The money pipeline follows section 10.2 of the problem statement, including hold capacity per Dhaka clock hour, freezes, INTERNAL transfers and analyst verdicts."
```

### Step 2: Back up every processed event to Postgres so a restart doesn't lose a night

**Files:** `src/store.ts`

The optional Postgres (Neon) backup, switched on by `DATABASE_URL`. After each processed event `saveEvent()` inserts it into `night_events` in the background (retrying up to three times), so the database never slows `/decide`. `loadEvents()` reads back the nights active in the last six hours for `restore()`. The pool has an error listener so a dropped connection can't crash the process.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/store.ts
```

<details><summary><code>src/store.ts</code> (87 lines)</summary>

````ts
// Optional Postgres (Neon) backup of every processed event.
//
// Memory stays the source of truth. After an event is processed we append it
// to an event log in the background; on startup we replay the log, which
// rebuilds balances, holds, history and stored responses exactly, since the
// pipeline is deterministic. Without DATABASE_URL this does nothing, and a
// slow or failing database never blocks /decide.
import { Pool } from "pg";

const url = process.env.DATABASE_URL;
const local = !!url && /localhost|127\.0\.0\.1/.test(url);
const pool = url ? new Pool({
      connectionString: url,
      max: 5,
      connectionTimeoutMillis: 5000, // a dead database must never hang startup
      keepAlive: true,
      ssl: local ? false : { rejectUnauthorized: false },
    }) : null;

// Neon can drop idle connections (for example when its compute sleeps). The
// pool reports that as an "error" event, which would crash the process if
// nobody listened, so just log it; the pool opens a new connection next time.
pool?.on("error", (err) => console.error("db connection dropped:", errorText(err)));

// Small counters for GET /status, to check the backup is working.
export const stats = { saved: 0, failed: 0, lastError: "", restoredSessions: 0 };

export const storeEnabled = () => pool !== null;

// Connection failures can come as an AggregateError with an empty message,
// so dig out something readable for /status and the logs.
export function errorText(err: any): string {
  const inner = err?.errors?.[0];
  return err?.message || err?.code || inner?.message || inner?.code || String(err);
}

export async function initStore() {
  if (!pool) return;
  await pool.query(`
    create table if not exists night_events (
      session_id text not null,
      seq integer not null,
      payload text not null,
      created_at timestamptz not null default now(),
      primary key (session_id, seq)
    )`);
}

// Fire and forget. The pool runs a few inserts at once, which keeps up with
// a rush better than one at a time; order doesn't matter because restore
// sorts by seq. A failed insert is retried a few times (the network to the
// database can blip); inserting twice is harmless thanks to the primary key.
export function saveEvent(sessionId: string, seq: number, payload: string, attempt = 1) {
  if (!pool) return;
  pool
    .query(
      "insert into night_events (session_id, seq, payload) values ($1, $2, $3) on conflict do nothing",
      [sessionId, seq, payload],
    )
    .then(() => stats.saved++)
    .catch((err) => {
      stats.lastError = errorText(err);
      console.error(`db save failed (try ${attempt}):`, stats.lastError);
      if (attempt < 4) setTimeout(() => saveEvent(sessionId, seq, payload, attempt + 1), 2000 * attempt);
      else stats.failed++;
    });
}

// Events of the nights that were active in the last 6 hours, grouped by
// session in seq order. Older nights are finished, and skipping them keeps
// startup quick after two days of traffic.
export async function loadEvents(): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!pool) return out;
  const res = await pool.query(
    `select session_id, payload from night_events
     where session_id in (
       select session_id from night_events group by session_id
       having max(created_at) > now() - interval '6 hours')
     order by session_id, seq`,
  );
  for (const row of res.rows) {
    if (!out.has(row.session_id)) out.set(row.session_id, []);
    out.get(row.session_id)!.push(row.payload);
  }
  return out;
}
````

</details>

**Commit:**

```bash
git add src/store.ts
git commit -m "Back up every processed event to Postgres so a restart doesn't lose a night" -m "Memory stays the source of truth; each event is appended to an event log in the background and replayed in seq order on startup, which rebuilds balances, holds and stored answers exactly. Inserts run in parallel, are retried on network blips, and a dead database never blocks a request or hangs startup."
```

## Push your branch

```bash
git push -u origin feature/session-ledger
```

Then tell the team lead it's pushed. Don't push anything else to `main`; the branches are merged together at the end. Push by **9:15 PM Dhaka time** at the latest.

## How it works

**Sequencer.** Each night has a `nextSeq`. An event that isn't next waits in `pending`, and its HTTP
request is held open until its turn comes. When a later event is blocked, a gap timer starts
(`config.gap_timeout_ms`, 1500 ms in the nights). If the missing seqs still haven't come when it fires,
all of them are given up together and processing continues from the lowest waiting seq.

```ts
private giveUp() {
  this.gapTimer = null;
  if (this.pending.size === 0 || this.pending.has(this.nextSeq)) return;
  this.nextSeq = Math.min(...this.pending.keys());
  this.drain();
}
```

**Idempotency.** Every answer is stored by seq. A repeat of a processed seq gets the stored answer
(even if the rules changed since). The payload is compared without `received_at`, which can differ
between deliveries. A different payload gives `409 PAYLOAD_MISMATCH`, and a seq that was given up gives
`409 STALE_SEQ`.

```ts
const done = this.stored.get(seq);
if (done) {
  if (done.key !== key) throw new RequestError(409, "PAYLOAD_MISMATCH");
  return Promise.resolve(done.reply);
}
if (seq < this.nextSeq) throw new RequestError(409, "STALE_SEQ");
```

**Decision pipeline** (Problem Statement §10.2), in `money()`:

1. Money in (salary, remittance): credit and approve.
2. Frozen account: `DECLINE` with `ACCOUNT_FROZEN`.
3. Funds: if the available balance is lower than the amount, `DECLINE` with `INSUFFICIENT_FUNDS`.
4. Rules: run the compiled rules (Member 3 and Member 4) and collect the facts they read.
5. Hold capacity: holds are counted per Dhaka clock hour. Over capacity, a `HOLD` becomes `APPROVE`
   with `HOLD_CAPACITY_EXCEEDED`.
6. Freeze: a `DECLINE` from a rule that says "freeze the account" adds a `FREEZE` action.
7. Apply: `APPROVE` debits (and credits the receiver of an `INTERNAL` transfer), `HOLD` reserves the
   amount.

**Verdicts.** `FRAUD` on an open hold gives the money back. `LEGIT` captures it (and pays an internal
receiver). `FRAUD` on a transfer also marks the payee as a confirmed fraudster. Repeated verdicts,
verdicts on non-holds and verdicts that point forward change nothing.

**Backup** (`src/store.ts`). After each processed event its payload goes into `night_events` in the
background, so a slow database never slows `/decide`. Failed inserts are retried three times; the
primary key makes a repeat harmless. On startup, nights active in the last six hours are replayed in
seq order, which rebuilds balances, holds, history and stored answers exactly because the pipeline is
deterministic.

```ts
export function saveEvent(sessionId: string, seq: number, payload: string, attempt = 1) {
  if (!pool) return;
  pool
    .query(
      "insert into night_events (session_id, seq, payload) values ($1, $2, $3) on conflict do nothing",
      [sessionId, seq, payload],
    )
    .then(() => stats.saved++)
    .catch((err) => {
      stats.lastError = errorText(err);
      if (attempt < 4) setTimeout(() => saveEvent(sessionId, seq, payload, attempt + 1), 2000 * attempt);
      else stats.failed++;
    });
}
```

## Where this came from

These are the commits in the reference project (hackathon-ruet) that built this part. Your steps produce the same final files.

- `e7839bd` Add per-session sequencer and ledger pipeline
- `c24b530` Back up nights to Postgres (Neon) so a restart doesn't lose them
- `259f14d` Only restore nights that were active in the last 6 hours
- `b049279` Let the Neon backup write events in parallel instead of one by one
- `fd0863e` Show real database errors and retry the restore a few times at startup
- `8fe4dba` Retry failed backup writes and survive dropped database connections
