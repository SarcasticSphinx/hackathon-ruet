# Team guide: how to use these docs

We submit in the team repo **[mirzawajihali/bytecity-hackathon-preli](https://github.com/mirzawajihali/bytecity-hackathon-preli)**.
**SarcasticSphinx/hackathon-ruet** (this repo) is the complete, tested reference project and the one
running live on Railway. Each member builds their part in the team repo by taking files from this
reference, commits them with their own name, and pushes their own branch.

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

## Order of work

1. **Member 1 goes first.** Member 1's Step 1 is the project setup (package files and tsconfig). It is
   committed straight to `main` of the team repo and pushed, and Member 1 tells the team.
2. **Members 2, 3 and 4** then clone the team repo, pull `main` and create their branch from it.
   Member 1 carries on with the rest of their steps on `feature/server-validation`.
3. Everyone follows their doc from top to bottom: one commit per step, with the exact `git add` and
   `git commit` lines given. Files are taken from the reference project with
   `git checkout ruet/main -- <file>` (the doc shows how to add the `ruet` remote), or pasted from the
   code in the doc. Either way the file must end up exactly the same as in the reference.
4. Everyone pushes their branch to the team repo: `git push -u origin <your branch>` (the exact
   command is at the end of each doc).

| Member | Branch | Commits |
| --- | --- | --- |
| Member 1 | `main` (setup), then `feature/server-validation` | 1 + 5 |
| Member 2 | `feature/session-ledger` | 2 |
| Member 3 | `feature/rule-engine-facts` | 5 |
| Member 4 | `feature/rule-parser-ai` | 4 |

A branch on its own won't build, because the parts import each other. That's expected: the merged
`main` builds and passes the tests. The whole flow was tried out end to end (with an empty team repo
and with one that already has a README): the four branches merge cleanly and give exactly the files
of the reference project.

## Merging

When all four branches are pushed, the team lead asks for the merge. The branches are merged into
`main` of the team repo together. If a file in a branch differs from the reference (a typo while
pasting, say), the merge stops on it; copy the file again with `git checkout ruet/main -- <file>`,
commit and push.

The live service stays on this reference repo's Railway deployment, so nothing pushed to the team repo
changes it.

## Deadline

Submissions lock at **10:00 PM Dhaka time on 10 Dec 2026**. Nothing can be pushed after that, and the
live service has to stay up until 12 Dec, 10:00 PM. So:

- Member 1 pushes the setup commit to `main` right away,
- everyone pushes their branch by **9:15 PM**,
- the merge into `main` happens by **9:30 PM**,
- after 10 PM, don't push anything to either repo.
