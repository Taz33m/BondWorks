# Two-minute desk walkthrough

1. Sign in as Trader. Under **Bond universe**, select the 2036 Treasury or open **New RFQ** to load it by default.
2. Keep the $5 million buy and seven dealers. Set the time in force to 60 seconds and submit. This scenario has scripted spreads and delays.
3. Watch JPM arrive first, then Citi take the lead. Barclays arrives around 4.8 seconds and expires three seconds later. Deutsche Bank stays silent.
4. Once GS and Citi have quoted, choose JPM. The dialog previews the cost of taking its offer. Select **Faster response** and confirm the simulated fill.
5. Check the report. JPM ranks third. Citi offered 101.182641 and JPM offered 101.203878. The difference of 0.021237 per $100 face value costs $1,061.85 on $5 million.
6. Download the JSON evidence and open **Event replay**. Find the rationale, execution, trade and analytics events. Return to the report after the RFQ deadline and confirm the captured quotes are unchanged.
7. Search for `TX-2033` on Overview. Compare a buy and a sell with the same size and dealers. This instrument uses side-dependent inventory, so the best dealer changes.


## Inspect the benchmark

On a new trade, expand **Inspect the tape benchmark** under the dealer comparison. Pick the largest print and check its weight against the total face value. Compare its print time with its recorded time. The downloadable JSON keeps both times and the original prices. A historical report without those inputs only shows its stored summary.
