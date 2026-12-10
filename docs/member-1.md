# Member 1: Server, input validation and project setup

## What this part does

This part is the front door of the service. It sets up the TypeScript + Fastify project, runs the HTTP
server, and decides whether an incoming event is even valid before any night state is touched. It also
covers deployment (Dockerfile, Railway) and the README.

- `GET /health` answers `{"status":"ok"}`.
- `POST /decide` reads the raw body, validates it in a fixed order and hands valid events to the right
  night (session). Every bad request gets the exact error code the problem statement asks for.
- `GET /status` is a small extra endpoint for us to check the deployment (sessions, backup and AI counters).

## Your workflow at a glance

We submit the project in the team repo **mirzawajihali/bytecity-hackathon-preli**. The complete, tested project lives in **SarcasticSphinx/hackathon-ruet**, which is our reference: you take your files from it, commit them in the team repo and push your own branch there.

You work on the branch `feature/server-validation` and make 6 commits (the first one goes straight to `main`, because everyone else branches from it). Each step says which files to create, gives the full code, explains what it does, and gives the exact git commands and commit message.

| Step | File | Lines |
| --- | --- | --- |
| 1 | `package.json` | 26 |
| 1 | `package-lock.json` | 1346 |
| 1 | `tsconfig.json` | 12 |
| 1 | `.gitignore` | 3 |
| 2 | `src/json.ts` | 36 |
| 2 | `src/time.ts` | 50 |
| 3 | `src/validate.ts` | 167 |
| 4 | `src/server.ts` | 91 |
| 5 | `Dockerfile` | 9 |
| 5 | `.dockerignore` | 4 |
| 6 | `README.md` | 91 |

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

You go first: your Step 1 is the project setup, and it goes straight to `main` of the team repo so the other three can branch from it. Push it as soon as you can and tell the team. If the team repo is still empty, `git clone` warns that you cloned an empty repository; that's fine.

Each step has two ways to create the files. Copy the file from the reference project with `git checkout ruet/main -- <file>` (fastest, and exactly the right content), or paste the code shown. If you paste, the file must end up exactly the same, or the merge will stop on it.

## Steps

### Step 1: Set up the TypeScript + Fastify project

**Files:** `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`

Bring the project setup to its final form: TypeScript in strict mode, Fastify for HTTP, `pg` for the optional Neon backup, and the `build`, `start` and `dev` scripts. `package-lock.json` pins the exact versions, so copy it rather than typing it. Run `npm install` afterwards.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- package.json package-lock.json tsconfig.json .gitignore
```

Then install the dependencies so you can build later: `npm install`.

<details><summary><code>package.json</code> (26 lines)</summary>

````json
{
  "name": "night-watch",
  "version": "1.0.0",
  "private": true,
  "description": "Real-time fraud rule engine for the Night Watch challenge",
  "main": "dist/server.js",
  "scripts": {
    "build": "tsc",
    "start": "node dist/server.js",
    "dev": "tsx watch src/server.ts",
    "test": "tsx test/run.ts"
  },
  "engines": {
    "node": ">=22"
  },
  "dependencies": {
    "fastify": "^5.12.8",
    "pg": "^8.23.1",
    "typescript": "^5.9.3"
  },
  "devDependencies": {
    "@types/node": "^26.6.12",
    "@types/pg": "^8.23.1",
    "tsx": "^4.23.15"
  }
}
````

</details>

`package-lock.json` is a data file (44,905 bytes), so copy it with the command above rather than pasting it.

<details><summary><code>tsconfig.json</code> (12 lines)</summary>

````json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
````

</details>

<details><summary><code>.gitignore</code> (3 lines)</summary>

````text
node_modules
dist
.env
````

</details>

**Commit:**

```bash
git add package.json package-lock.json tsconfig.json .gitignore
git commit -m "Set up the TypeScript + Fastify project" -m "Adds pg for the optional Postgres backup, tsx for development, the build/start/dev scripts and Node 22 as the minimum engine (the JSON reviver we rely on needs it). The lock file pins the exact versions used on Railway."
git push -u origin main
git checkout -b feature/server-validation   # the rest of your steps go on your branch
```

Tell the team the setup is on `main`, so Members 2, 3 and 4 can start.

### Step 2: Add JSON and timestamp helpers

**Files:** `src/json.ts`, `src/time.ts`

Two small helpers used everywhere. `json.ts` parses the body while remembering which numbers were written with a decimal point (so `100.0` can be rejected as an amount), and builds a canonical, key-sorted JSON string used to compare duplicate payloads. `time.ts` checks that timestamps look exactly like `2026-12-10T22:30:00+06:00` and are real dates, and gives the Dhaka clock hour and minute/day differences.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/json.ts src/time.ts
```

<details><summary><code>src/json.ts</code> (36 lines)</summary>

````ts
// JSON helpers.
//
// JSON.parse turns `100.0` into 100, which would hide an invalid amount.
// The reviver below sees the source text of every number (Node 21+) and
// wraps non-integer literals so validation can reject them.

export class FloatValue {
  constructor(public value: number) {}
  toJSON() {
    return this.value;
  }
}

export function parseBody(text: string): unknown {
  return JSON.parse(text, function (_key, value, context?: { source?: string }) {
    if (typeof value === "number" && context?.source && /[.eE]/.test(context.source)) {
      return new FloatValue(value);
    }
    return value;
  });
}

// Stable JSON with sorted keys, used to compare duplicate payloads.
export function canonical(value: unknown): string {
  if (value instanceof FloatValue) return JSON.stringify(value.value) + "f";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonical((value as any)[k])).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function isObject(v: unknown): v is Record<string, any> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof FloatValue);
}
````

</details>

<details><summary><code>src/time.ts</code> (50 lines)</summary>

````ts
// All timestamps are "YYYY-MM-DDTHH:MM:SS+06:00" (Dhaka time).

const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
}

export function isTimestamp(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const m = TS_RE.exec(v);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return validDate(y, mo, d) && h < 24 && mi < 60 && s < 60;
}

export function isDate(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function toMs(ts: string): number {
  return Date.parse(ts);
}

// Local Dhaka hour, read straight from the string.
export function dhakaHour(ts: string): number {
  return Number(ts.slice(11, 13));
}

// "2026-12-10T23" style key for the hold-capacity hour.
export function hourKey(ts: string): string {
  return ts.slice(0, 13);
}

// Calendar days between a YYYY-MM-DD date and the Dhaka date of ts.
export function daysBetween(date: string, ts: string): number {
  const a = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  const b = Date.UTC(+ts.slice(0, 4), +ts.slice(5, 7) - 1, +ts.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

export function minutesBetween(fromMs: number, toMs: number): number {
  return Math.floor((toMs - fromMs) / 60000);
}
````

</details>

**Commit:**

```bash
git add src/json.ts src/time.ts
git commit -m "Add JSON and timestamp helpers" -m "JSON.parse turns 100.0 into 100, which would hide an invalid amount, so the parser marks numbers written with a decimal point or exponent. Timestamps must be in +06:00 with a real calendar date, and the Dhaka hour is read straight from the text."
```

### Step 3: Add request validation for every event type

**Files:** `src/validate.ts`

All request validation. `checkEnvelope` checks the five envelope fields, `checkFields` checks the fields of each event type (customer block, counterparty, merchant, enums, config and ruleset). Every problem becomes a `RequestError` with the exact status and code from the problem statement (`MALFORMED_JSON`, `MISSING_FIELD`, `INVALID_FIELD`, `UNKNOWN_TYPE`).

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/validate.ts
```

<details><summary><code>src/validate.ts</code> (167 lines)</summary>

````ts
import { FloatValue, isObject } from "./json";
import { isDate, isTimestamp, toMs } from "./time";

export class RequestError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

export const MONEY_IN = new Set(["SALARY_CREDIT", "REMITTANCE_IN"]);
export const MONEY_OUT = new Set(["TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY"]);
export const isMoney = (type: string) => MONEY_IN.has(type) || MONEY_OUT.has(type);

const SEGMENTS = ["STUDENT", "SALARIED", "BUSINESS", "ELDERLY", "EXPAT_FAMILY", "GENERAL"];
const AGE_BANDS = ["18-25", "26-35", "36-45", "46-59", "60+"];
const RAILS = ["NPSB", "BEFTN", "RTGS", "INTERNAL"];
const ENTRY_MODES = ["ONLINE", "POS"];
const VERDICTS = ["FRAUD", "LEGIT"];
const DECISIONS = ["APPROVE", "HOLD", "DECLINE"];
const REASONS = [
  "ACCOUNT_TAKEOVER",
  "MULE_ACTIVITY",
  "SOCIAL_ENGINEERING_SCAM",
  "CARD_TESTING",
  "DORMANT_REACTIVATION",
  "NONE",
];

// A field check: returns true when the value is acceptable.
type Check = (v: any) => boolean;

const str: Check = (v) => typeof v === "string";
const int: Check = (v) => typeof v === "number" && Number.isInteger(v);
const nonNeg: Check = (v) => int(v) && v >= 0;
const positive: Check = (v) => int(v) && v > 0;
const bool: Check = (v) => typeof v === "boolean";
const ts: Check = isTimestamp;
const oneOf = (list: string[]): Check => (v) => typeof v === "string" && list.includes(v);

// Schema: field -> check, or a nested schema for an object block.
type Schema = { [field: string]: Check | Schema };

const CUSTOMER: Schema = {
  id: str,
  segment: oneOf(SEGMENTS),
  age_band: oneOf(AGE_BANDS),
  account_age_days: nonNeg,
  last_active_days: nonNeg,
  avg_monthly_out: nonNeg,
  home_geo: str,
};

const MONEY: Schema = { customer: CUSTOMER, account_id: str, amount: positive };

const TYPES: Record<string, Schema> = {
  SESSION_START: {},
  SESSION_END: {},
  RULES_UPDATE: {},
  ANALYST_VERDICT: { ref_seq: int, verdict: oneOf(VERDICTS) },
  BENEFICIARY_ADD: { customer: CUSTOMER, beneficiary: { account_id: str, bank: str, name: str } },
  BILL_PAY: { ...MONEY, biller_category: str },
  CARD_TXN: {
    ...MONEY,
    card_id: str,
    merchant: { id: str, category: str, country: str },
    entry_mode: oneOf(ENTRY_MODES),
  },
  DEVICE_CHANGE: { customer: CUSTOMER, old_device_id: str, new_device_id: str },
  LOGIN: { customer: CUSTOMER, device_id: str, geo: str, success: bool },
  MFS_CASHOUT: { ...MONEY, agent_id: str, geo: str },
  PASSWORD_RESET: { customer: CUSTOMER, device_id: str, method: str },
  REMITTANCE_IN: { ...MONEY, source_country: str },
  SALARY_CREDIT: { ...MONEY, source: str },
  SIM_SWAP: { customer: CUSTOMER },
  TRANSFER: {
    ...MONEY,
    rail: oneOf(RAILS),
    device_id: str,
    geo: str,
    counterparty: { account_id: str, bank: str, name: str },
  },
};

const fail = (code: string) => {
  throw new RequestError(400, code);
};

function checkSchema(obj: Record<string, any>, schema: Schema) {
  for (const [field, check] of Object.entries(schema)) {
    const v = obj[field];
    if (v === undefined || v === null) fail("MISSING_FIELD");
    if (typeof check === "function") {
      if (v instanceof FloatValue || !check(v)) fail("INVALID_FIELD");
    } else {
      if (!isObject(v)) fail("INVALID_FIELD");
      checkSchema(v, check);
    }
  }
}

function checkRuleset(rs: any) {
  if (!isObject(rs)) fail("INVALID_FIELD");
  checkSchema(rs, { version: str, default: { decision: oneOf(DECISIONS), reason: oneOf(REASONS) } });
  if (rs.rules === undefined || rs.rules === null) fail("MISSING_FIELD");
  if (!Array.isArray(rs.rules)) fail("INVALID_FIELD");
  for (const r of rs.rules) {
    if (!isObject(r)) fail("INVALID_FIELD");
    checkSchema(r, { id: str, priority: int, enabled: bool, text: str });
  }
}

function checkConfig(cfg: any) {
  if (!isObject(cfg)) fail("INVALID_FIELD");
  checkSchema(cfg, {
    night_start: ts,
    night_end: ts,
    hold_capacity_per_hour: nonNeg,
    gap_timeout_ms: nonNeg,
  });
  if (cfg.accounts === undefined || cfg.accounts === null) fail("MISSING_FIELD");
  if (!Array.isArray(cfg.accounts)) fail("INVALID_FIELD");
  for (const a of cfg.accounts) {
    if (!isObject(a)) fail("INVALID_FIELD");
    checkSchema(a, { account_id: str, customer_id: str, balance: nonNeg });
  }
  if (cfg.rules === undefined || cfg.rules === null) fail("MISSING_FIELD");
  checkRuleset(cfg.rules);
}

// Envelope checks. Returns the type so the caller can look up the session.
export function checkEnvelope(body: unknown): string {
  if (!isObject(body)) throw new RequestError(400, "MALFORMED_JSON");
  for (const f of ["session_id", "seq", "type", "ts", "received_at"]) {
    if (body[f] === undefined || body[f] === null) fail("MISSING_FIELD");
  }
  if (typeof body.type !== "string") fail("INVALID_FIELD");
  if (!(body.type in TYPES)) fail("UNKNOWN_TYPE");
  if (!str(body.session_id)) fail("INVALID_FIELD");
  if (body.seq instanceof FloatValue || !int(body.seq) || body.seq < 1) fail("INVALID_FIELD");
  if (!isTimestamp(body.ts) || !isTimestamp(body.received_at)) fail("INVALID_FIELD");
  // received_at is never earlier than ts
  if (toMs(body.received_at) < toMs(body.ts)) fail("INVALID_FIELD");
  return body.type;
}

// Field checks for the event type (envelope already checked).
export function checkFields(body: Record<string, any>) {
  const type = body.type as string;
  checkSchema(body, TYPES[type]);

  if (type === "SESSION_START") {
    if (body.config === undefined || body.config === null) fail("MISSING_FIELD");
    checkConfig(body.config);
  }
  if (type === "RULES_UPDATE") {
    if (body.rules === undefined || body.rules === null) fail("MISSING_FIELD");
    checkRuleset(body.rules);
  }
  if (type === "TRANSFER") {
    const cp = body.counterparty;
    if (!("first_seen" in cp)) fail("MISSING_FIELD");
    if (cp.first_seen !== null && !isDate(cp.first_seen)) fail("INVALID_FIELD");
  }
  if ((type === "TRANSFER" || type === "MFS_CASHOUT") && body.memo != null && !str(body.memo)) {
    fail("INVALID_FIELD");
  }
}
````

</details>

**Commit:**

```bash
git add src/validate.ts
git commit -m "Add request validation for every event type" -m "Checks the envelope first and then the fields of each type, including nested objects and enums, and reports the exact error code the problem statement asks for. received_at earlier than ts is rejected, and memo stays optional."
```

### Step 4: Wire up the Fastify server with /health, /decide and /status

**Files:** `src/server.ts`

The Fastify app. It keeps the raw body text (so `json.ts` can spot floats), serves `GET /health` and `GET /status`, and runs `POST /decide` in the fixed validation order: JSON, envelope, `SESSION_START` creates the night, `UNKNOWN_SESSION`, type fields, `UNKNOWN_ACCOUNT`. On startup it restores saved nights from the database before listening. Note: this file imports Member 2's and Member 4's modules, so the project only builds once all four branches are merged.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- src/server.ts
```

<details><summary><code>src/server.ts</code> (91 lines)</summary>

````ts
import Fastify from "fastify";
import { parseBody } from "./json";
import { Reply, Session } from "./session";
import { RequestError, checkEnvelope, checkFields, isMoney } from "./validate";
import { errorText, initStore, loadEvents, stats, storeEnabled } from "./store";
import { llmStats } from "./rules/llm";

const sessions = new Map<string, Session>();

const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });

// Keep the raw text so we can parse it ourselves (and spot 100.0 style floats).
app.removeAllContentTypeParsers();
app.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));

app.get("/health", async () => ({ status: "ok" }));

// Not used by the grader; handy for checking the deployment.
app.get("/status", async () => ({ sessions: sessions.size, database: storeEnabled(), ...stats, ...llmStats }));

async function decide(raw: unknown): Promise<Reply> {
  let body: unknown;
  try {
    body = parseBody(typeof raw === "string" ? raw : "");
  } catch {
    throw new RequestError(400, "MALFORMED_JSON");
  }
  const type = checkEnvelope(body);
  const ev = body as Record<string, any>;

  let session = sessions.get(ev.session_id);
  if (type === "SESSION_START") {
    checkFields(ev);
    if (!session) {
      session = new Session(ev.session_id, ev.config);
      sessions.set(ev.session_id, session);
    }
    return session.submit(ev);
  }
  if (!session) throw new RequestError(400, "UNKNOWN_SESSION");

  checkFields(ev);
  if (isMoney(type) && !session.hasAccount(ev.account_id)) throw new RequestError(400, "UNKNOWN_ACCOUNT");
  if (type === "TRANSFER" && ev.rail === "INTERNAL" && !session.hasAccount(ev.counterparty.account_id)) {
    throw new RequestError(400, "UNKNOWN_ACCOUNT");
  }
  return session.submit(ev);
}

app.post("/decide", async (req, reply) => {
  try {
    const r = await decide(req.body);
    return reply.code(r.status).send(r.body);
  } catch (err) {
    if (err instanceof RequestError) return reply.code(err.status).send({ error: err.code });
    console.error("unexpected error", err);
    return reply.code(400).send({ error: "MALFORMED_JSON" });
  }
});

// Bring back the nights that were live before a restart (only with DATABASE_URL).
async function restoreSessions(attempt = 1): Promise<void> {
  if (!storeEnabled()) return;
  try {
    await initStore();
    const saved = await loadEvents();
    for (const [id, payloads] of saved) {
      const events = payloads.map((p) => parseBody(p) as Record<string, any>);
      if (events[0]?.type !== "SESSION_START") continue;
      const session = new Session(id, events[0].config);
      await session.restore(events);
      sessions.set(id, session);
    }
    stats.restoredSessions = saved.size;
    stats.lastError = "";
    console.log(`restored ${saved.size} sessions from the database`);
  } catch (err) {
    stats.lastError = errorText(err);
    console.error(`could not restore from the database (try ${attempt}):`, stats.lastError);
    // a database waking up can refuse the first connection; try twice more
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000));
      return restoreSessions(attempt + 1);
    }
  }
}

const port = Number(process.env.PORT) || 3000;
restoreSessions().then(() =>
  app.listen({ port, host: "0.0.0.0" }).then(() => console.log(`Night Watch listening on ${port}`)),
);
````

</details>

**Commit:**

```bash
git add src/server.ts
git commit -m "Wire up the Fastify server with /health, /decide and /status" -m "Validation runs in a fixed order so each bad request gets the right error, and valid events are handed to their night. /status shows the backup and AI counters for checking the deployment. Saved nights are restored before the server starts listening, with three tries in case the database is waking up."
```

### Step 5: Add a Dockerfile for the Railway deployment

**Files:** `Dockerfile`, `.dockerignore`

How Railway builds and runs the service: Node 22 slim image, `npm ci`, `npm run build`, drop dev dependencies, start `node dist/server.js`. Railway sets `PORT`.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- Dockerfile .dockerignore
```

<details><summary><code>Dockerfile</code> (9 lines)</summary>

````dockerfile
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production
CMD ["node", "dist/server.js"]
````

</details>

<details><summary><code>.dockerignore</code> (4 lines)</summary>

````text
node_modules
dist
test
.git
````

</details>

**Commit:**

```bash
git add Dockerfile .dockerignore
git commit -m "Add a Dockerfile for the Railway deployment" -m "Builds the TypeScript once in the image and runs the compiled server with production dependencies only. Tests and local files are kept out of the image."
```

### Step 6: Add a README explaining how the service works and how to run it

**Files:** `README.md`

The project README: what the service does, the endpoints, how each part works, how to run it locally, the environment variables (`PORT`, `DATABASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`, `LLM_MAX_CALLS`) and how to run the tests.

**Create the files** (or paste the code below):

```bash
git checkout ruet/main -- README.md
```

<details><summary><code>README.md</code> (91 lines)</summary>

````markdown
# Night Watch

Real-time fraud rule engine for the RUET CSE Fest 2K27 "Night Watch" challenge (Mission 01).

The service receives every event of many simulated banking nights on `POST /decide`, keeps each night's
state in memory (balances, holds, freezes, history), compiles the risk desk's English rules into exact
conditions, and answers every event synchronously.

## Endpoints

| Method | Path      | What it does                                         |
|--------|-----------|------------------------------------------------------|
| GET    | `/health` | `{"status":"ok"}`                                    |
| POST   | `/decide` | One event in, one decision (or error) out            |

## How it works

```
request ─► validate ─► session (per session_id) ─► sequencer ─► pipeline ─► stored response
                                                    │                │
                                       waits for missing seqs   rules + facts + ledger
```

- **Validation** (`src/validate.ts`): malformed JSON, missing/invalid fields, unknown type, session or
  account give `400` with the right code. Bodies are parsed by hand so `100.0` is rejected as a non-integer.
- **Sequencer** (`src/session.ts`): each night processes events strictly in `seq` order. An event that
  arrives early is held (the HTTP request stays open) until the ones before it are done. If a seq is
  missing for `gap_timeout_ms`, it is given up and a late copy gets `409 STALE_SEQ`. Duplicates get the
  stored response; the same seq with a different payload gets `409 PAYLOAD_MISMATCH`.
  Node runs one event at a time per night, so a rush of requests on one account can never over-spend it.
- **Pipeline** (`Session.money`): money in → frozen → funds → rules → hold capacity → freeze → apply,
  exactly as in section 10.2 of the problem statement. Analyst verdicts release or capture open holds and
  mark FRAUD payees as confirmed fraudsters.
- **Rule parser** (`src/rules/parser.ts`): deterministic, no AI calls. It pulls out the outcome words
  (decision, reason, freeze, stop), splits the condition on the grouping the desk always says out loud
  (`both … and`, `either … or`, `all of these:`, `it is not the case that`), and maps each leaf to a
  keyword, operator and value. Anything the keyword table doesn't define (a "risk score", a window that
  doesn't exist) becomes a missing fact, as the spec requires. A rule that can't be read is skipped and
  the ruleset is still ACKed, because a 422 would fail the event anyway.
- **AI fallback** (`src/rules/llm.ts`, optional): when `LLM_API_KEY` is set and the parser can't map some
  phrase of a rule, or its result seems to have dropped part of the text (a number, quoted value or enum word
  like NPSB that appears nowhere in the compiled condition, or a multiplier like "3 times"), that one rule is sent to an OpenAI-compatible API (OpenRouter by default). The answer
  is checked strictly against the keyword table and operator types, the outcome words still come from the
  parser, results are cached per rule text, calls are capped (`LLM_MAX_CALLS`, default 300) and time out
  after 4.5 s. If anything fails, the parser's own result is used.
- **Engine** (`src/rules/engine.ts`): strict types (booleans are never numbers), missing facts make every
  operator false except `is_missing`, rules run by priority then id. When several rules match, the most
  severe decision wins (DECLINE > HOLD > APPROVE) and reason codes come only from the matched rules with
  that decision, in evaluation order (NONE dropped when there are others), as the organisers clarified.
- **Facts** (`src/features.ts`): every built-in fact and feature from the keyword table, computed from
  the night's history with inclusive windows. The response echoes every fact any enabled rule reads,
  with `null` when missing.
- **Backup** (`src/store.ts`, optional): with `DATABASE_URL` set (Neon Postgres), each processed event
  is saved in the background and replayed on startup, so a restart keeps every live night.

## Running

```bash
npm install
npm run build
npm start            # PORT defaults to 3000
```

Development: `npm run dev`.

Environment variables:

- `PORT`: port to listen on.
- `DATABASE_URL`: optional Postgres connection string for the restart backup.
- `LLM_API_KEY`: optional OpenRouter (or other OpenAI-compatible) key for the AI fallback.
- `LLM_MODEL`: model for the fallback, default `anthropic/claude-haiku-5.5`.
- `LLM_BASE_URL`, `LLM_MAX_CALLS`: API base URL (default OpenRouter) and the call cap.

Deploy as **one** always-on instance (the Dockerfile works on Railway and Fly.io). Several replicas
would each have their own memory and split the nights.

## Testing

```bash
npx tsx test/parse.ts                          # 68 known rule phrasings compile as expected
npx tsx test/parse.ts "If the amount is ..."   # shows what one rule text compiles to
```

With the server running (pass a base URL as the last argument to test a deployment):

```bash
npx tsx test/replay.ts test/night0.json        # replays Night 0 and diffs every response
npx tsx test/scenarios.ts                      # validation, ordering, ledger and burst checks
```

Night 0 passes exactly, locally and on the deployed service.
````

</details>

**Commit:**

```bash
git add README.md
git commit -m "Add a README explaining how the service works and how to run it" -m "Covers the endpoints, validation, ordering, the decision pipeline, the rule parser and AI fallback, the database backup, environment variables and the test scripts."
```

## Push your branch

```bash
git push -u origin feature/server-validation
```

Then tell the team lead it's pushed. Don't push anything else to `main`; the branches are merged together at the end. Push by **9:15 PM Dhaka time** at the latest.

## How it works

**Validation order** (`src/server.ts`, `decide()`):

1. Body must parse as a JSON object, otherwise `400 MALFORMED_JSON`.
2. Envelope (`session_id`, `seq`, `type`, `ts`, `received_at`): missing gives `MISSING_FIELD`, unknown
   type gives `UNKNOWN_TYPE`, a wrong type or format gives `INVALID_FIELD`.
3. `SESSION_START` creates the night. Any other type for a night we don't know gives `UNKNOWN_SESSION`.
4. Field checks for the event type, including the nested `customer`, `counterparty`, `merchant`, enums
   (segment, age band, rail, entry mode, verdict) and the ruleset shape.
5. Money events for an account that isn't in the night give `UNKNOWN_ACCOUNT` (also the receiver of an
   `INTERNAL` transfer).

**Integers only.** `JSON.parse` turns `100.0` into `100`, which would hide an invalid amount. Node 22
gives the reviver the number's source text, so we wrap any number written with `.` or `e`:

```ts
export function parseBody(text: string): unknown {
  return JSON.parse(text, function (_key, value, context?: { source?: string }) {
    if (typeof value === "number" && context?.source && /[.eE]/.test(context.source)) {
      return new FloatValue(value);
    }
    return value;
  });
}
```

**Envelope check** (`src/validate.ts`):

```ts
export function checkEnvelope(body: unknown): string {
  if (!isObject(body)) throw new RequestError(400, "MALFORMED_JSON");
  for (const f of ["session_id", "seq", "type", "ts", "received_at"]) {
    if (body[f] === undefined || body[f] === null) fail("MISSING_FIELD");
  }
  if (typeof body.type !== "string") fail("INVALID_FIELD");
  if (!(body.type in TYPES)) fail("UNKNOWN_TYPE");
  if (!str(body.session_id)) fail("INVALID_FIELD");
  if (body.seq instanceof FloatValue || !int(body.seq) || body.seq < 1) fail("INVALID_FIELD");
  if (!isTimestamp(body.ts) || !isTimestamp(body.received_at)) fail("INVALID_FIELD");
  if (toMs(body.received_at) < toMs(body.ts)) fail("INVALID_FIELD");
  return body.type;
}
```

**Timestamps** (`src/time.ts`) must look exactly like `2026-12-10T22:30:00+06:00` and be a real calendar
date (so `2026-02-30` is rejected). The Dhaka clock hour is read straight from the text, which is
already in Dhaka time.

**The endpoints** (`src/server.ts`):

```ts
app.get("/health", async () => ({ status: "ok" }));
app.get("/status", async () => ({ sessions: sessions.size, database: storeEnabled(), ...stats, ...llmStats }));
app.post("/decide", async (req, reply) => {
  try {
    const r = await decide(req.body);
    return reply.code(r.status).send(r.body);
  } catch (err) {
    if (err instanceof RequestError) return reply.code(err.status).send({ error: err.code });
    return reply.code(400).send({ error: "MALFORMED_JSON" });
  }
});
```

## Where this came from

These are the commits in the reference project (hackathon-ruet) that built this part. Your steps produce the same final files.

- `23be1d0` Set up TypeScript + Fastify project
- `b3d2e1d` Add request validation and timestamp helpers
- `70c854d` Wire up Fastify server with /health and /decide
- `b0e5006` Add Dockerfile for deployment
- `29a0dba` Add README with how the service works and how to run it
- `a8b97e4` Update README testing section
- `da62418` Add a /status endpoint to check the database backup
