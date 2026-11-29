# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Tuverzze/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Tuverzze/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for protocols that have real traction but no token yet. It reads a sealed DefiLlama snapshot (758 protocols at $5M+ TVL) and ranks 220 pre-token protocols by implied token value. The value model is a peer multiple: for each category it takes the median market-cap/TVL ratio of protocols whose token already trades, then adjusts each protocol's TVL by 7-day momentum, track record (time since listing) and chain reach — no protocol is ever special-cased by name. Every row on the board carries a concrete farm plan (position size, gas budget, qualifying window) generated from that protocol's own record, and the static dashboard renders the whole board offline with sortable columns, search, category/chain/value filters and a per-protocol detail view showing the full model breakdown.

## Run it

```sh
node main.ts
# In the grading harness the sealed snapshot is mounted at /input and output goes to /output.
# Locally: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
