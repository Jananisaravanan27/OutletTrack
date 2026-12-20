# BDM Visit Tool

A phone-first web app for the 12 BDMs, plus a read-only manager view. It does three jobs:

1. **Tells each BDM which outlets matter this week**, grouped into five sensible daily routes.
2. **Briefs the BDM before the door** (sales trend, what to ask, what was said last time) and walks them through a 5-item checklist for that outlet type.
3. **Proves the visit happened** by having the shop owner confirm it with a one-time code, so the manager sees confirmed visits and priority coverage, not a self-reported count.

## Run it

You need Node 22.13 or newer. Nothing else (no database server, no Python).

```bash
npm install
npm start          # http://localhost:3000
```

First start loads the cleaned data into a local SQLite file (about 2 seconds). Pick a BDM on the login screen, or choose "Manager view".
`npm test` runs the 6 API tests. `npm run reseed` resets the database.
Docker: `docker build -t bdm . && docker run -p 3000:3000 bdm`.

**Live link:** _add yours here after deploying (any host that runs a Dockerfile, e.g. Render or Fly.io; keep a persistent disk at `/app/db` if you want visits to survive restarts)._

**Demo clock.** The data ends 31 Jul 2026, so the app treats "today" as Friday 7 Aug 2026 (`APP_TODAY` in `lib/config.js`). **Demo visits:** so the manager view is not empty, the first run generates 4 days of sample app visits (Mon 3 to Thu 6 Aug) tagged `source='demo'`. The manager screen says so. They are made up. Only the "Old log" column and the "Old visit log audit" page are real data.
**Owner code is simulated.** The code appears in a yellow "demo only" box standing in for the owner's phone. Set `DEMO_MODE=0` to hide it. In production this is one SMS or WhatsApp call.

## What the boss asked for, and where it is

| Need | How it is handled |
|---|---|
| Did the visit really happen, and in which shop? | Owner confirms with a 4-digit code sent to **that outlet's** owner phone. Works for shops sharing a wall, because the code goes to one specific owner. Phone location is only a soft check. |
| Did a real conversation happen? | Per-type checklist of at most 5 tap answers, plus the outcome (order, collection, follow-up). A visit is "productive" only with 3+ checklist items and an outcome. |
| Is the time going to outlets that matter? | Priority score per outlet. Manager sees how many of each BDM's top-20 outlets were visited this week, and any priority outlet a BDM skipped, with the reason they typed. |
| Will BDMs actually use it? | It is built around their day: the plan is made for them, the brief replaces a blank conversation, answers are taps. They can skip or add outlets, which are recorded rather than punished. Unconfirmed visits are allowed with a reason (owner away). |

## What the old visit log shows (why it cannot be trusted)

From `data/clean/CLEANING_REPORT.md` and the "Old visit log audit" screen:

- Visits ignore importance: correlation between visits and billing is **-0.04**. The top 10% of outlets by billing get **9.7%** of visits.
- About **40% of visits** went to outlets that billed nothing in the six months. 
- **39% of visits** (2,330 of 5,904) carry at least one red flag: duplicates, outside the BDM's territory, Sundays, odd hours, 12+ visits in a day, "shop closed" with 15+ minutes logged, missing fields.
- **0 visits** have any proof.

## How the priority score works (`lib/priority.js`)

`score = 100 × (0.40 × size + 0.35 × state + 0.25 × overdue)`

- **size**: percentile of the outlet's six-month billing among outlets that bought.
- **state**: Falling (July billing under 70% of Feb–Apr average) = 1.0, recently stopped (last billed Apr–Jun) = 0.9, buying normally = 0.5, quiet since Feb/Mar = 0.3, never billed = 0.1.
- **overdue**: days since the last *real* visit, reaching 1.0 at 30 days. A "shop closed" or "owner not available" visit is not a conversation and does not reset the clock.

Outlet *type* decides the checklist, not the priority. Weights live in `lib/config.js`.
**Weekly plan:** top 25 by score for the BDM's territory, scored at the start of the week so it does not shift. Ordered by nearest neighbour into five days, most important day first. Outlets with no map pin are spread across days and labelled. Skipping needs a reason, and the next outlet takes the slot.

## Data cleaning (`pipeline/clean.py`, raw files untouched)

40 town spellings to 12; 7 status spellings to 5; credit days to numbers; three date formats to one; phones to 10 digits (89 outlets have none usable); the last 20 outlet codes (OA0801 to OA0820) repeat earlier outlets, so they are merged into the originals and their billing and visits re-pointed (820 outlets become 800); 41 zero billing rows dropped. Blanks stay blank: 108 missing map pins and 106 missing credit terms are not guessed. Visit rows are **never deleted**, only flagged. Full list: `data/clean/CLEANING_REPORT.md`. Re-run with `python3 pipeline/clean.py` (needs pandas); the app only needs the cleaned CSVs in `data/clean/`.

## Assumptions I made (I could not wait for answers on all of these)

1. **Checklists are mine.** Five items per outlet type (`lib/config.js`).
2. **Importance = billing size, billing trend, and neglect.** Not outlet type.
3. **"Billing" is sales, not payments.** There is no dues data, so the brief shows credit terms and says "ask the owner"; the BDM types in what was collected.
4. **BDM territory = town** (12 of each, matching exactly). A BDM cannot start a visit outside their town.
5. **A BDM picks any outlet in their territory** and it counts as unplanned; the manager sees plan vs actual.
6. **Owner confirmation is a 4-digit code**, valid 15 minutes, 3 tries, then "could not confirm" with a reason.
7. **Demo login has no password.** Header `x-user` identifies the person.

## Left out on purpose

Real SMS/WhatsApp; real login; offline mode; photo capture for unconfirmed visits; Tamil; payments/dues; editing outlet data; exports and alerts; a ranking of BDMs (deliberately: the manager view lists things to look at, not scores to compare).

## What I would do next

1. Send real codes (MSG91 or WhatsApp Business) and add real login with phone OTP.
2. Make the app work offline and sync (field network is unreliable).
3. Get a dues feed so the brief can say what is owed and collections can be checked against it.
4. Photo of the shop board for unconfirmed visits.
5. Check whether the score predicts anything: do outlets visited when "falling" recover in next month's billing? Tune weights with real results.
6. Add a QR sticker at the counter as a second proof for shops with no phone.
7. Tamil UI.

## Layout

```
server.js            API + static files
lib/priority.js      score, plan, brief text
lib/config.js        every assumption in one file
lib/db.js demo.js    schema, loading, demo week
public/              the app (plain JS, no build step)
pipeline/clean.py    raw CSV -> clean CSV
data/raw, data/clean the given files and the cleaned files
test/flow.test.js    API tests
```
