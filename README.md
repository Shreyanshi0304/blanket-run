# Blanket Run

A live dispatch board that helps volunteer groups turn donated blankets and jackets into deliveries to night shelters.

- **Stock:** each collection point's bundles appear as tags. Tap them to load a run, or choose **Suggest a run** and the app picks bundles for the nearest shelter that needs them.
- **Shelter requests:** each request is a bar showing received, on the way, and still needed.
- **On the road:** a live route map of every run, plus run cards that go from claimed to picked up to delivered.

**Stack:** React (Vite) frontend on **AWS Amplify Hosting**. Node.js API on **AWS Lambda** behind **API Gateway**. **Amazon DynamoDB** for stock. **EventBridge Scheduler** for hold expiry. Everything is defined in one **AWS SAM** template.

Built for WeMakeDevs × AWS Winter Hacks, *Blanket Run* problem statement.

---

## Start it on your laptop (about 5 minutes)

You need **Node.js 18 or newer**. The 22 LTS from https://nodejs.org is recommended. Check with `node -v`.

1. Extract `blanket-run-v2.zip`. Open folders until you see `package.json`, `README.md`, `frontend` and `backend` together. Windows' *Extract All* adds an extra folder level.
2. Open a terminal **in that folder**. On Windows, click the File Explorer address bar, type `cmd` and press Enter.
3. Run:

```bash
npm run setup      # first time only: installs React and Vite (needs internet)
npm run dev        # starts the API and the React app
```

4. Open **http://localhost:5173**. The API runs on port 3000 with sample data in memory. Press `Ctrl + C` to stop.

Run the tests:

```bash
npm test           # 12 tests: race conditions, stock rules, Lambda handler
```

### If something goes wrong

| You see | Fix |
|---|---|
| `Missing script: "setup"` | The terminal is in the wrong folder, or in an older copy of the project. Run `npm run`: you should see `setup`, `dev`, `build`, `start` and `test`. If you don't, `cd` into the folder that has `README.md` and `frontend`. If you're inside `frontend`, run `cd ..`. |
| `Could not read package.json` | Same cause: go one folder deeper or higher, to the one with `README.md`. |
| `needs Node.js 18 or newer` | Install the LTS from nodejs.org, close the terminal, and open a new one. |
| `Port 3000 is already in use` | Another copy is still running. Close that terminal, or press `Ctrl + C` in it. |
| The page says it can't reach the API | Run `npm run dev` from the main folder (the one with `README.md`), not from inside `frontend`. Only the main folder's command starts the API too. |

### Try the three things that matter

1. **Claim a run.** Type your name at the top. Choose **Suggest a run** on any collection point, then **Claim run**. The bundles grey out, the shelter's bar fills with "on the way", and a dashed line appears on the map.
2. **Double claim.** Choose **Test a double claim**. Two volunteers claim the same bundle at the same instant. One wins, and the other is told who got it. You can also open two browser windows and tap the same tag in both.
3. **Need changes mid-route.** On your run, choose **Mark picked up**. On that shelter, choose **Change request** and lower the number. Your run turns red and tells you exactly which bundle to divert, and where. Choose **Divert**.

---

## Put it on AWS (about 20 minutes, no installs needed)

### 1. Deploy the backend from AWS CloudShell

1. Sign in to the AWS console and switch the region to **Asia Pacific (Mumbai) ap-south-1**, top right.
2. Open **CloudShell**: the `>_` icon in the top bar.
3. Choose **Actions → Upload file** and upload `blanket-run-v2.zip`.
4. Run:

   ```bash
   unzip -q blanket-run-v2.zip && cd blanket-run-v2
   sam deploy --guided
   ```

5. Answer the prompts:
   - Stack name: `blanket-run`
   - Region: `ap-south-1`
   - Press Enter for the other questions.
   - When it asks whether it's okay that **ApiFunction** has no authentication or authorization (`[y/N]`), type **`y`**. If you don't, the deploy stops.
6. When it finishes, copy the **ApiUrl** from the Outputs. It looks like `https://abc123.execute-api.ap-south-1.amazonaws.com`.

### 2. Build the React app with your API URL (on your laptop)

Create a file `frontend/.env.production` containing one line:

```
VITE_API_URL=https://abc123.execute-api.ap-south-1.amazonaws.com
```

Then run:

```bash
npm run build
```

This creates `frontend/dist`.

### 3. Host it on Amplify

1. Zip what's **inside** `frontend/dist`. `index.html` must be at the top of the zip, not inside a folder. On Windows: open `frontend/dist`, select everything, then right-click → *Send to* → *Compressed (zipped) folder*. On a Mac: select everything → right-click → *Compress*.
2. In the AWS console, open **Amplify → Create new app → Deploy without Git**.
3. Name it `blanket-run`, choose **Drag and drop**, drop the zip, then choose **Save and deploy**.
4. Open the URL Amplify gives you. The board starts empty, so choose **Reset sample data**. The header should say **Live on AWS (ap-south-1)**.

For real use, redeploy with `sam deploy --parameter-overrides AllowReset=false` so nobody can wipe the board.

---

## The hard part: keeping stock honest

| Situation | What happens |
|---|---|
| Two volunteers tap the same bundle at the same moment | Each claim is one DynamoDB `TransactWriteItems` call with the condition `status = available` on every bundle. Exactly one succeeds. The other volunteer sees *"Bundle B-104 was just claimed by Asha"* and the tag flashes red. |
| Two runs would together send more than a shelter asked for | Each request stores `open = requested − received − pledged`, so the claim can require `open >= qty`. The second run is refused with the number still needed. |
| A claim covers several bundles and one is taken | The whole transaction is cancelled, so nothing is half-claimed. |
| A shelter lowers its request while runs are on the road | `open` goes negative. The newest runs are flagged (first come keeps its delivery), with the smallest set of bundles to divert and the nearest shelters that still need them. **Divert** splits the run and reroutes it in one transaction. |
| Two coordinators edit the same request | Requests carry a `requestVersion`, so a stale edit is refused with the number the other person saved. |
| A volunteer claims and never shows up | Claims are held for 30 minutes, then a scheduled Lambda puts the bundles back. If pickup and expiry happen at the same instant, conditional writes make sure only one wins. |

`tests/stock.test.js` fires real concurrent requests with random delays. After every scenario it checks the books: no bundle in two runs, `pledged` matches active runs, and `open` matches its formula.

## Architecture

```
 React app (Vite)  ── Amplify Hosting
        │  polls GET /state every 3 s, writes with POST/PUT
        ▼
 API Gateway HTTP API ──► ApiFunction  (Lambda, Node.js 22, arm64)
                                 │  TransactWriteItems + ConditionExpressions
                                 ▼
                          DynamoDB table (single-table, on-demand, TTL on activity log)
                                 ▲
 EventBridge Scheduler (every 2 min) ──► SweeperFunction: releases expired holds
```

| pk | sk | item |
|---|---|---|
| `POINT#<id>` | `META` | collection point |
| `BUNDLE#<id>` | `META` | bundle: itemType, qty, status, claimId, claimedBy |
| `SHELTER#<id>` | `META` | shelter |
| `SHELTER#<id>` | `NEED#<itemType>` | requested, received, pledged, open, version, requestVersion |
| `CLAIM#<id>` | `META` | run: volunteer, shelterId, bundleIds, qtyByType, status, holdUntil |
| `EVENTS` | `<time>#<rand>` | activity log entry (expires via TTL) |

## Project layout

```
frontend/src/App.jsx              state, actions, layout
frontend/src/components/          Header, Stock, Shelters, Runs, RouteMap, ClaimTray, ActivityLog, Toasts
frontend/src/lib.js               distance, run suggestion, formatting
backend/src/core.js               stock rules: claim, pick up, deliver, release, divert, change request, expiry
backend/src/handler.js            Lambda entry points: HTTP API router, sweeper, seeder
backend/src/store/                dynamo.js (DynamoDB transactions), memory.js (local and tests)
local/server.js, scripts/dev.js   local API server and the `npm run dev` launcher
tests/                            race, stock and Lambda handler tests
template.yaml                     AWS SAM: DynamoDB, HTTP API, 3 Lambdas, schedule
```

## Next steps

- Sign-in with Amazon Cognito, so a run's owner is verified instead of typed.
- Push updates over API Gateway WebSockets instead of polling.
- Text volunteers through Amazon SNS when their run needs diverting.
