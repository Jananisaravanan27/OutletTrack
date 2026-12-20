# AI usage

## Tools
- **Claude (Anthropic), chat with code execution and file access.** Used for the whole task. No other AI tool.

## What I had it do
- **Explain the brief** in plain language and turn it into a list of questions for the one allowed email.
- **Profile and audit the four CSVs** (script runs, not guesses): spellings, duplicates, impossible visits, how visits relate to billing.
- **Write the cleaning pipeline** (`pipeline/clean.py`) and the Node app (API, priority score, plan, visit flow, dashboards, front end, tests).
- **Draft this README.** I reviewed the numbers in it against the app's output.

## What I decided myself
- The goal: a trustworthy picture of visits, built around the BDM first.
- Which five questions to send, and the wording of the reasons.
- Using the billing data, not outlet type, to decide importance.
- Keeping SQLite and simulating the owner's SMS code in the prototype.

## Where the AI was wrong, and how it was caught
**It overstated the "shared wall" evidence.** While profiling, the AI reported that 40 outlets share exact map coordinates and treated that as support for the owner-code design. After the cleaning step merged 20 duplicate outlet records (OA0801 to OA0820), I re-ran the count: only **4** outlets still shared coordinates. Most of the 40 were the same shop entered twice, not neighbours. I caught it because the number changed after cleaning, and the README now says the data only faintly shows the shared-wall problem. The owner code is still the right proof, for a different reason: phone location cannot be trusted.

Other mistakes, caught by running things:
- It first said one outlet (OA0814) had no duplicate. Printing both rows showed the same name, owner, type, town, onboarding date and credit terms, with only the phone different. Merged.
- The first manager table compared one week of app visits with four weeks of old-log visits, which made the old log look better. I noticed it in a screenshot, and the comparison now uses one week for both.
- The first version of the front end showed a blank page (a function calling itself forever). A browser test showed it.
