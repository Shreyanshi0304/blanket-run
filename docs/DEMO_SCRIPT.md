# Demo video script (aim for 2:45; the limit is 3:00)

Record the **deployed** app (the Amplify URL), so the header says **Live on AWS (ap-south-1)**. Use a browser window around 1440 px wide. Choose **Reset sample data** just before you start.

**0:00–0:20 The problem.**
"Every winter, volunteers drive donated blankets to night shelters. They coordinate on chat, so two people grab the same pile, and when a shelter says it's covered, cars already on the road don't find out. Blanket Run fixes that."

**0:20–0:45 The board.**
Type your name. Point at the three columns: stock as tags at each collection point, shelter requests as bars (received, on the way, still needed), and the live route map of runs.

**0:45–1:10 Plan and claim a run.**
Choose **Suggest a run** on Hauz Khas. "It picks the bundles that fill the most need for the shortest drive, without overfilling anyone." The preview line appears on the map. Choose **Claim run**. The tags grey out, the shelter's bar fills with "on the way", and the map shows the run.

**1:10–1:35 The double claim.**
Choose **Test a double claim**. "Two volunteers tap the same bundle at the same instant. Both requests hit Lambda together, and DynamoDB lets exactly one through." Read the loser's message out loud.
Optional, and stronger: two browser windows side by side, tapping the same tag in both.

**1:35–2:15 The shelter changes its mind mid-route.**
On your run, choose **Mark picked up**. On that shelter, choose **Change request** and lower it. "The shelter just got a direct donation." Point at the red overflow on the bar, the red line on the map, and the banner. The app names the exact bundle to divert and the nearest shelter that still needs it. Choose **Divert**. Both bars update, and the map shows the new route. Then choose **Mark delivered**, and the items delivered counter goes up.

**2:15–2:40 Built on AWS.**
Show `template.yaml` briefly, then the claim transaction in `backend/src/core.js`. "React on Amplify, Node.js on Lambda behind API Gateway, and DynamoDB transactions with conditions for every write. A scheduled Lambda frees claims nobody picked up. All deployed with SAM." Flash `npm test` passing: 12 tests.

**2:40–2:50 Close.**
"Blanket Run: every bundle claimed once, and every shelter gets what it actually needs."
