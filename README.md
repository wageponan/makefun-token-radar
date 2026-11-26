# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/wageponan/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wageponan/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads the sealed DeFiLlama snapshot, works out which protocols still record no token, and ranks 177 of them by implied launch value with a stated model (TVL times a shrunk category peer multiple, adjusted for 7-day growth, protocol age and chain reach). The dashboard is sortable and filterable, every protocol has a detail view showing the model's arithmetic and peer count, and every board row carries a concrete farm plan with costs and time. Already-tokenized protocols are set aside in their own tab.

## Model notes (radar-2)

- **Launch odds.** Every row carries a token-launch probability: the share of the protocol's category that already trades a token, shrunk toward the snapshot-wide launch rate for small categories, adjusted for the protocol's age, 7-day activity and chain reach.
- **Held-out validation.** Before ranking, the program refits the same valuation model on the snapshot's tokenised protocols and tests it on ones the fit never saw: a split-half pass, a leave-one-category-out pass and a leave-one-protocol-out pass. The dashboard's model notes section publishes all three (protocols tested, typical error multiplier, share predicted within 2x of the actual market cap).
- **Range honesty.** No row shows a bare point estimate. The implied value is published as a low / base / high range whose half-width is the split-half typical error from that validation, so the width is measured, not chosen.
- **Costed farm verdicts.** Every farm plan is priced step by step (cost and time per step) and as a whole: fees, locked capital, active hours, and an expected value per hour (launch odds times a stated reward assumption, minus fees) with a verdict label from Strong EV down to Negative EV.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=0jz5zspm&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
