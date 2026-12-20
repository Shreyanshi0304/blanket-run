# Blanket Run

A dispatch board for volunteer groups that turn donated blankets and jackets into deliveries for night shelters.

- **Stock:** what each collection point holds, as bundles you can tap.
- **Shelter requests:** what each shelter asked for, split into received, on the way, and still needed.
- **Runs:** who has claimed which bundles, where they're taking them, and how far along they are.

Built for WeMakeDevs × AWS **Winter Hacks** (Blanket Run problem statement) on **AWS Lambda, API Gateway (HTTP API), DynamoDB, EventBridge Scheduler and Amplify Hosting**, deployed with **AWS SAM**.

## The hard part: keeping stock honest

| Situation | What happens |
|---|---|
| Two volunteers tap the same bundle at the same moment | Each claim is one DynamoDB `TransactWriteItems` call with the condition `status = available` on every bundle. DynamoDB lets exactly one through. The other volunteer sees *"Bundle B-104 was just claimed by Asha"* and the tag flashes on their screen. |
| Two runs would together send more than a shelter asked for | Each need stores `open = requested − received − pledged` as a number, so the claim transaction can require `open >= qty`. The second run is refused with *"That shelter now needs only 5 more blankets"*. |
| A claim covers several bundles and one of them is taken | The whole transaction is cancelled. No bundle is left half-claimed. |
| A shelter lowers its request while runs are on the road | `open` goes negative. The newest runs heading there are flagged (first come keeps its delivery), with the smallest set of bundles to divert and the nearest shelters that still need them. One tap splits the run and reroutes those bundles in a single transaction. |
| Two coordinators edit the same request | Requests carry a `requestVersion`. A stale edit is refused with the number the other person saved, never silently overwritten. Claims landing at the same moment are absorbed by an internal retry on `version`. |
| A volunteer claims and never shows up | Claims are held for 30 minutes. A scheduled Lambda puts unpicked bundles back in stock. If pickup and expiry happen at the same instant, conditional writes make sure only one wins. |

These rules are covered by `tests/stock.test.js`. The tests run real concurrent requests against a store with random latency, then check the books after each scenario: every bundle is in at most one active run, `pledged` equals the sum of active runs, and `open` matches its formula.

## Architecture

```
 Amplify Hosting (frontend/: static HTML, CSS, JS, no build step)
        │  fetch every 3 s
        ▼
 API Gateway HTTP API ──► ApiFunction (Lambda, Node 20, arm64)
                                 │  TransactWriteItems + ConditionExpressions
                                 ▼
                          DynamoDB table (single-table, on-demand, TTL on activity log)
                                 ▲
 EventBridge Scheduler (2 min) ──► SweeperFunction: releases expired holds
```

Single-table design:

| pk | sk | item |
|---|---|---|
| `POINT#<id>` | `META` | collection point |
| `BUNDLE#<id>` | `META` | bundle: itemType, qty, status, claimId, claimedBy |
| `SHELTER#<id>` | `META` | shelter |
| `SHELTER#<id>` | `NEED#<itemType>` | requested, received, pledged, open, version, requestVersion |
| `CLAIM#<id>` | `META` | run: volunteer, shelterId, bundleIds, qtyByType, status, holdUntil |
| `EVENTS` | `<iso time>#<rand>` | activity log entry (expires via TTL) |

The domain code (`backend/src/core.js`) describes writes as plain condition/update objects. `store/dynamo.js` turns them into DynamoDB expressions. `store/memory.js` applies the same rules in memory for local runs and tests.

## Run it locally (no AWS account, no npm install)

```bash
npm start          # http://localhost:3000
npm test           # 11 concurrency and stock tests
```

Needs Node 20 or newer. There are no dependencies.

Try this:
1. Enter a name, tap two bundles, pick a shelter, and choose **Claim run**.
2. Choose **Test a double claim**. Two claims for the same bundle are fired at the same instant; one wins, and the other gets a clear refusal.
3. On your run, choose **Mark picked up**. Then, on that shelter, choose **Change request** and lower it below what's on the way. Your run turns red with a divert suggestion. Choose **Divert** to split and reroute it.

Run `LATENCY=150 npm start` to make the store slower, which makes races easier to provoke by hand from two browser windows.

## Deploy to AWS

Prerequisites: AWS CLI configured, AWS SAM CLI.

```bash
sam build
sam deploy --guided            # accept defaults; note the ApiUrl output
aws lambda invoke --function-name <SeedFunctionName output> /dev/stdout   # load sample data
```

Then point the frontend at the API:

```js
// frontend/config.js
window.BLANKET_API = 'https://<id>.execute-api.<region>.amazonaws.com';
```

Host `frontend/` on **Amplify Hosting**: either connect the repo (the included `amplify.yml` serves `frontend/` as-is) or use *Deploy without Git* and drag in a zip of the `frontend` folder.

For real use, deploy with `--parameter-overrides AllowReset=false` so nobody can wipe the board.

## Project layout

```
backend/src/core.js         domain rules: claim, pick up, deliver, release, reroute, change request, expiry
backend/src/handler.js      Lambda entry points: HTTP API router, sweeper, seeder
backend/src/store/          dynamo.js (TransactWriteItems), memory.js (local/tests), ops.js (shared types)
backend/src/seed.js         sample Delhi data
frontend/                   static UI for Amplify Hosting
local/server.js             zero-dependency dev server using the same handler
tests/stock.test.js         race and invariant tests
template.yaml               SAM: DynamoDB, HTTP API, 3 Lambdas, schedule
```

## Next steps

- Sign-in with Amazon Cognito so a run's owner is verified, not typed.
- Push updates over API Gateway WebSockets instead of polling.
- SMS a volunteer through Amazon SNS when their run is flagged for diversion.
