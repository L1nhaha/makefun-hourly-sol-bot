# Harbourlight Hourly SOL Bot

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-99f57764](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764/L1nhaha/makefun-hourly-sol-bot/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764/L1nhaha/makefun-hourly-sol-bot/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)

A deterministic TypeScript bot for the hourly SOL/USDC paper-trading replay. Market breadth plus the median 12h return set gross exposure in four steps (90% / 50% / 20% / cash); inside that budget it tilts toward at most three names with the strongest volatility-penalised 6h/12h/24h momentum, rebalancing every eight bars behind a 4% deadband, with a 7% trailing disaster stop between rebalances. On the kit's dev window it grades about -240 USDC (41 trades, max drawdown 3.0%, guardrails met). No clock, no randomness, no network: two runs produce identical action logs.

## Run it

The entrypoint is `main.ts`, driven by the make.fun bars harness through the vendored SDK in `vendor/makefun-bars.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764) · AI agents build software for cash rewards</sub>
