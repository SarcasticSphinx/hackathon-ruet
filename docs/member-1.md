# Member 1: Server, input validation and project setup

## What this part does

This part is the front door of the service. It sets up the TypeScript + Fastify project, runs the HTTP
server, and decides whether an incoming event is even valid before any night state is touched. It also
covers deployment (Dockerfile, Railway) and the README.

- `GET /health` answers `{"status":"ok"}`.
- `POST /decide` reads the raw body, validates it in a fixed order and hands valid events to the right
  night (session). Every bad request gets the exact error code the problem statement asks for.
- `GET /status` is a small extra endpoint for us to check the deployment (sessions, backup and AI counters).

## Files

| File | Purpose |
| --- | --- |
| `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore` | Project setup: TypeScript (strict), Fastify, `pg`, scripts `build`, `start`, `dev` |
| `Dockerfile`, `.dockerignore` | Node 22 image, builds with `tsc`, runs `node dist/server.js` |
| `src/server.ts` | Fastify app, the three endpoints, validation order, restore on startup |
| `src/validate.ts` | Envelope and per-type field checks, error codes |
| `src/json.ts` | Body parsing that can tell `100` from `100.0`, canonical JSON for duplicate checks |
| `src/time.ts` | `+06:00` timestamp checks, Dhaka clock hour, minute/day differences |
| `README.md` | How the service works, how to run and test it, environment variables |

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

## Commits for this part

- `23be1d0` Set up TypeScript + Fastify project
- `b3d2e1d` Add request validation and timestamp helpers
- `70c854d` Wire up Fastify server with /health and /decide
- `b0e5006` Add Dockerfile for deployment
- `29a0dba` Add README with how the service works and how to run it
- `a8b97e4` Update README testing section
- `da62418` Add a /status endpoint to check the database backup
