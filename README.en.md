# DRV Terminal

English · [简体中文](README.md)

DRV Terminal runs locally and opens the HYPE options chain with Derive V3 mainnet prices and a paper trading account. The environment selector controls both the market data source and where orders go. Use **English / 中文** in the upper-right corner to switch languages. The terminal preserves the selected contract, order form and preview, and remembers the language in this browser.

## Run locally

Simple trading accepts an optional exact listed strike and a maximum premium per unit. The buy limit rounds down to the contract tick, and the preview counts only offers within that limit. Leave either field blank for automatic pricing. Use Pro trading to place a resting limit order.

Simple trading keeps the amount, asset and date in one card. View quotes to see the first matching plan, expand Compare other quotes for alternatives, or open Orders and positions to see account activity.

The terminal opens in Simple trading. Choose a rise, a fall or protection for existing holdings, then enter a budget or the amount to protect. Each plan shows the total cost and maximum loss. Directional plans also show the estimated break-even at expiry. Select Pro trading for the full option chain.

Use Node.js 22.9 or newer. This deployment was tested with Node.js 24. The app uses built-in HTTP, Fetch and WebSocket support and native browser ES modules. It has no runtime packages to install.

```powershell
git clone https://github.com/cianmanrun/drv.git
cd drv
Copy-Item .env.example .env
npm.cmd start
```

Open the [local terminal](http://127.0.0.1:4173). From an existing checkout, run `npm.cmd start`. To change the default port of 4173, set `PORT` in `.env` and restart. The HTTP service binds to the loopback address. Stop it with Ctrl+C in the launch terminal or by stopping its Node process.

## Environments

| Environment | Market data | Orders and accounts |
| --- | --- | --- |
| Mainnet | Derive mainnet public REST and WebSocket feeds | Paper orders stay in the browser. Connect a wallet to read a Derive subaccount in the account tab. |
| Demo | Generated prices with fixed spreads and depth, and expiries relative to the current date | Paper trading works offline. |
| Testnet | Derive testnet public REST and WebSocket feeds | Connect a browser wallet to an existing testnet subaccount to sign, inspect and cancel test orders. |

The browser and local service both disable mainnet order placement and cancellation. Connect an EIP-1193 wallet extension on Ethereum Mainnet or Sepolia Testnet as appropriate for the selected environment. The wallet signs a timestamp to authenticate read access and signs each testnet order using EIP-712. Select a Derive subaccount in the risk universe of the asset you want to trade. The local service forwards an allowlist of API requests. The wallet holds the keys, and the app keeps signatures out of logs and browser storage.

## Trading and pricing

- **Professional mode.** Select a call or put in the chain, or expand the strike to inspect both contracts. The terminal walks the asks for a buy and the bids for a sell. It shows how much can fill, the average execution price and the estimated fee. A buy limit caps the price paid and a sell limit sets the lowest acceptable price. Opening the order preview fetches a fresh snapshot and checks its timestamp. Paper orders match against the confirmed snapshot. For testnet orders, the exchange receipt reports actual execution.
- **Simple mode.** Choose a direction, underlying, expiry and budget. The terminal checks available depth and shows up to three long-option plans. It considers expiry, available quotes and distance from the underlying price. The budget covers the premium at the limit and the fee cap. Review the quantity, estimated execution price and limit before confirming.
- **Position protection.** The target date runs through the end of that day in UTC. Each proposed put must cover that time. Plans show the actual expiry, strike and quantity supported by the asks. Expiry scenarios add the put payout to the spot position’s value and subtract estimated protection costs. Selling the option before expiry requires a bid at the time of sale.
- **Quote status.** An empty side means the exchange returned zero orders. A dash indicates missing data. A clock symbol marks a quote older than 30 seconds, and stale books block submission. Mainnet and testnet require internet access. Select Demo for offline use. The main view refreshes approximately every 12 seconds, with extra time for network requests. Tables scroll horizontally on narrow screens.
- **Fees.** Demo fills use a fee of 0.5% of the traded premium. With exchange data, estimates use each contract’s fee schedule, index price, premium fee cap and base fee. Account discounts and final exchange fees may differ. The testnet confirmation also shows the maximum authorized fee per unit and for the whole order.
- **Paper accounts.** Each account starts with 10,000 USDC. The browser stores paper orders, cash and positions separately by environment, wallet and subaccount. While the page is open in the foreground, it checks resting orders for subsequent fills. Cancelling preserves any previous fills. Short opening orders use a simplified local margin model. Resting orders expire at contract expiry. Expired positions stay in the ledger pending support for automatic settlement. Use one browser tab per paper trading session.
- **Receipts.** Refresh the account after a testnet submission to check order status. If the connection drops during submission, check the order history before deciding whether to retry.

## Integration status

| Capability | Verification |
| --- | --- |
| Public markets, HYPE option chain and order books on both networks | Live checks through the local HTTP service returned active contracts and exchange-timestamped books on both networks. |
| Paper trading and simple plans | Browser checks covered buying, closing, resting and cancelling an order, budget plans, protection previews and the mobile trading drawer. |
| Partial fills, repeated snapshots and balance or position limits | Covered by automated tests. |
| Wallet signatures, subaccount changes, preview invalidation and mainnet write protection | Automated tests cover signature construction, account changes and server-side write rejection. |
| Reading an existing wallet subaccount and receiving testnet fill, cancellation or close receipts | Implemented. End-to-end verification with a funded wallet is pending. |
| Mainnet order submission | Disabled. |

## Verification

```powershell
npm.cmd test
```

The browser smoke test uses a dedicated Chromium debugging profile and a local paper account. Enable a loopback debugging port on a separate Edge or Chrome test profile, start the terminal and run `node scripts/smoke.mjs`. The default debugging port is 9311. Set `BROWSER_DEBUG_PORT` to change it, or `PORT` to select another terminal port.

The exchange documents its public REST and WebSocket feeds, authentication and order signing in the [Derive API documentation](https://docs.derive.xyz/). For signed order fields and receipt details, see [private/order](https://docs.derive.xyz/api-reference/orderbook/privateorder).
