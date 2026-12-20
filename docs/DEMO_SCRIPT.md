# Demo video script (under 3 minutes)

**0:00–0:20 Problem.** "Winter relief groups coordinate on chat. Two volunteers grab the same pile of blankets, and when a shelter says it's covered, cars already on the road don't find out. Blanket Run fixes that."

**0:20–0:50 Tour.** Show the board. Left: collection points with bundles as tags. Middle: shelter requests, with bars for received, on the way, and still needed. Right: runs and the activity log.

**0:50–1:15 Claim a run.** Type a name. Tap two bundles. The tray lists shelters by distance, and shelters that can't take the load are disabled. Choose **Claim run**. The bundles grey out and the shelter's bar fills with the hatched "on the way" colour.

**1:15–1:45 Double claim.** Choose **Test a double claim**. Two requests for the same bundle hit Lambda at the same instant, and one wins. Read out the loser's message. Optional: open two browser windows side by side and tap the same tag in both.

**1:45–2:25 Need changes mid-route.** Choose **Mark picked up** on your run. On that shelter, choose **Change request** and lower it. The bar shows red overflow, your run turns red, and the banner says to divert one specific bundle to the nearest shelter that still needs it. Choose **Divert**. The run splits, and both shelters' bars update.

**2:25–2:50 AWS.** Show `template.yaml` and one claim's transaction in `core.js`. "Every write is a DynamoDB transaction with conditions. Lambda behind an HTTP API, a scheduled Lambda that expires no-shows, and Amplify hosting the frontend." Flash `npm test` passing.

**2:50–3:00 Close.** "Blanket Run: every blanket claimed once, and every shelter gets what it actually needs."
