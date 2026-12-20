# Blanket Run: writeup

## The problem
Every winter, volunteer groups collect blankets and jackets at a few drop points and drive them to night shelters. Coordination usually happens in a WhatsApp group. Two people grab the same pile, three cars arrive at one shelter while another goes without, and when a shelter says "we're covered now," the cars already on the road don't find out.

## Who it's for
- **Volunteers** with a phone and a vehicle, who need to know what to pick up and where to take it.
- **Shelter coordinators**, who need to say what they still need and change it as donations arrive.
- **Collection-point leads**, who log new donations as bundles.

## What it does
- Shows every collection point's bundles as tags. Tap to load a run, then pick a shelter. Shelters are sorted by distance, and any shelter that can't take the load is disabled.
- Shows each shelter's requests as a bar split into received, on the way, and still needed.
- Tracks each run through claimed → picked up → delivered, with a 30-minute pickup hold.
- Handles the hard part:
  - **Double claims.** The DynamoDB transaction requires `status = available`, so exactly one volunteer wins and the other is told who got it.
  - **Over-filling a shelter.** Each need keeps a stored `open` count, and a claim requires `open >= qty`.
  - **Needs changing mid-route.** The newest runs are flagged, with the exact bundles to divert and the nearest shelter that still needs them. One tap splits and reroutes the run atomically.
  - **Stale edits.** Two coordinators can't silently overwrite each other's numbers.
  - **No-shows.** A scheduled Lambda returns unpicked bundles to stock.

## Where AWS fits
- **DynamoDB** is the source of truth. `TransactWriteItems` with `ConditionExpression`s makes every claim, delivery, release and reroute all-or-nothing, which is what keeps stock accurate under races.
- **Lambda + API Gateway HTTP API** serve the API. Concurrent Lambdas are where real races happen, and the conditions settle them.
- **EventBridge Scheduler** runs the sweeper Lambda every 2 minutes to expire holds.
- **Amplify Hosting** serves the static frontend.
- **AWS SAM** defines and deploys all of it from `template.yaml`.

## How we know it works
`npm test` runs 11 tests that fire concurrent claims, need changes, reroutes, deliveries and expiries against the same rules, with random store latency. After each test it checks the books: no bundle in two runs, `pledged` equals active runs, and `open = requested − received − pledged`.

## What's next
Cognito sign-in, WebSocket push instead of polling, and SNS texts when a run needs diverting.
