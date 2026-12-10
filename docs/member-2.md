# Member 2: Night state, ordering, ledger and the database backup

## What this part does

This part owns one night (a session) from start to end. It makes sure events are handled strictly in
`seq` order even when they arrive out of order, answers duplicates with the same response, keeps the
ledger (balances, holds, freezes, verdicts) and backs every processed event up to Postgres (Neon) so a
restart doesn't lose the night.

## Files

| File | Purpose |
| --- | --- |
| `src/session.ts` | The `Session` class: sequencer, gap timeout, idempotency, decision pipeline, ledger |
| `src/store.ts` | Optional Neon/Postgres event log: save after each event, replay on startup |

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

## Commits for this part

- `e7839bd` Add per-session sequencer and ledger pipeline
- `c24b530` Back up nights to Postgres (Neon) so a restart doesn't lose them
- `259f14d` Only restore nights that were active in the last 6 hours
- `b049279` Let the Neon backup write events in parallel instead of one by one
- `fd0863e` Show real database errors and retry the restore a few times at startup
- `8fe4dba` Retry failed backup writes and survive dropped database connections
