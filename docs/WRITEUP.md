# Blanket Run

**Team:** _add your names_  ·  **Live app:** _add your Amplify URL_  ·  **Repo:** _add your GitHub URL_

## The problem
Every winter, volunteer groups collect blankets and jackets at a few drop points and drive them to night shelters. Coordination usually happens in a chat group, so three things go wrong:
- Two volunteers grab the same pile.
- Three cars reach one shelter while another gets nothing.
- When a shelter says "we're covered now," the cars already on the road never hear about it.

## Who it's for
- **Volunteers** with a phone and a vehicle, who need to know what to pick up and where to take it.
- **Shelter coordinators**, who need to say what they still need and change it as donations arrive.
- **Collection-point leads**, who log new donations as bundles.

## What it does
- **Stock as tags.** Every collection point's bundles appear as tappable tags. **Suggest a run** picks the bundles that best fill the nearest shelter's open requests without overfilling it.
- **Shelter requests as bars**, split into received, on the way, and still needed. Coordinators can change a number at any time.
- **A live route map** of every run: claimed, picked up, needs diverting, delivered.
- **Runs** move from claimed to picked up to delivered. A claim is held for 30 minutes, and then the bundles go back in stock.

## The hard part, solved
- **Double claims.** Every claim is a single DynamoDB transaction conditioned on `status = available`. Exactly one volunteer wins, and the other is told who got it.
- **Overfilling a shelter.** Each request keeps a stored `open` count, and a claim must satisfy `open >= qty`.
- **Needs changing mid-route.** The newest runs are flagged with the exact bundles to divert and the nearest shelter that still needs them. One tap splits and reroutes the run atomically.
- **Stale edits.** Two coordinators can't silently overwrite each other's numbers.
- **No-shows.** A scheduled Lambda returns unpicked bundles to stock.

## Where AWS fits
- **Amazon DynamoDB** is the source of truth. `TransactWriteItems` with `ConditionExpression`s makes every claim, delivery, release and divert all-or-nothing, which is what keeps stock accurate under races.
- **AWS Lambda (Node.js 22) + API Gateway HTTP API** serve the API. Concurrent Lambda invocations are where real races happen, and the conditions settle them.
- **Amazon EventBridge Scheduler** runs a sweeper Lambda every 2 minutes to expire holds.
- **AWS Amplify Hosting** serves the React app.
- **AWS SAM** defines and deploys the whole backend from one template.

## How we know it works
`npm test` runs 12 tests. They fire concurrent claims, request changes, diverts, deliveries and expiries with random delays, then check that the books balance after each one. One test drives the Lambda handler with real API Gateway event payloads.

## What's next
Cognito sign-in, WebSocket push instead of polling, and SNS texts when a run needs diverting.
