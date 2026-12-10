# Team guide: how to use these docs

The project is split into four parts, one per team member. Each member doc lists the files of that
part, the key code, the commits that built it and an explanation of how it works. Read your own doc
first, then skim the others so you can answer questions about the whole service.

| Member | Doc | Part | Main files |
| --- | --- | --- | --- |
| Member 1 | [member-1.md](member-1.md) | Server, input validation and project setup | `src/server.ts`, `src/validate.ts`, `src/json.ts`, `src/time.ts`, `Dockerfile`, `README.md` |
| Member 2 | [member-2.md](member-2.md) | Night state, ordering, ledger and the database backup | `src/session.ts`, `src/store.ts` |
| Member 3 | [member-3.md](member-3.md) | Rule engine, facts and testing | `src/rules/engine.ts`, `src/features.ts`, `test/replay.ts`, `test/scenarios.ts`, `test/edge.ts` |
| Member 4 | [member-4.md](member-4.md) | English rule parser, compiler and AI fallback | `src/rules/parser.ts`, `src/rules/compile.ts`, `src/rules/llm.ts`, `test/parse.ts` |

## How a request flows through the parts

1. **Member 1**: `POST /decide` parses and validates the event and finds its night.
2. **Member 2**: the night puts the event in `seq` order, handles duplicates and runs the decision
   pipeline (money in, frozen, funds, rules, hold capacity, freeze, apply), then backs it up.
3. **Member 3**: during the rules step, the engine evaluates each compiled rule using the facts.
4. **Member 4**: those compiled rules came from the English sentences in `SESSION_START` and
   `RULES_UPDATE`, through the parser and, only when needed, the AI fallback.

## Pushing your part

1. Start from the latest main:
   ```
   git checkout main
   git pull
   git checkout -b member-1      # use your own number
   ```
2. Change only the files of your own part (your doc in `docs/`, and your own source files if you must).
   Staying inside your own files means the four branches merge without conflicts.
3. Commit with a clear, descriptive message that says what changed and why, then push:
   ```
   git add docs/member-1.md
   git commit -m "Describe what you changed and why"
   git push -u origin member-1
   ```
4. Tell the team lead your branch is pushed.

Please don't push straight to `main`. Every push to `main` redeploys the live service on Railway.

## Merging

When all four branches are pushed, the team lead asks for the merge. The branches are merged into
`main` together, in one push, so Railway redeploys only once. After that the live service is checked
(`/health`, `/status` and the Night 0 replay).

If a branch changes code, run the tests before pushing it (`npm run build`, then
`npx tsx test/parse.ts`, and the replay, scenario and edge tests against a local server, see the main
README). A branch that breaks a test won't be merged.

## Deadline

Submissions lock at **10:00 PM Dhaka time on 10 Dec 2026**. Nothing can be pushed or redeployed after
that, and the service has to stay up until 12 Dec, 10:00 PM. So:

- push your branch by **9:15 PM**,
- the merge into `main` happens by **9:30 PM**, which leaves time to check the redeploy,
- after 10 PM, don't push anything to any branch of this repo.
