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
    ["DECLINE", ["MULE_ACTIVITY", "ACCOUNT_TAKEOVER"], ["R-H", "R-D"], [{ type: "FREEZE", account_id: "A-1" }], 8800]);
  r = await post(transfer(l, 7, 10));
  check("frozen", [r.body.decision, r.body.reason_codes], ["DECLINE", ["ACCOUNT_FROZEN"]]);
  r = await post({ session_id: l, seq: 8, type: "SALARY_CREDIT", ts: at(8), received_at: at(8), customer: customer("C-1"), account_id: "A-1", amount: 500, source: "ACME" });
  check("credit into frozen", [r.body.decision, r.body.balance_after], ["APPROVE", 9300]);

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
