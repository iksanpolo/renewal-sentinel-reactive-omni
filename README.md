# Renewal Sentinel

Personal automation for Reactive Omni's [Set It and Forget It track](https://blog.reactive.network/reactive-omni-buildathon-thirty-days-to-find-out-what-one-second-buys/). An account owner records a subscription renewal quote. If it exceeds the cap saved with that quote, Reactive Omni requests an authenticated callback that flags it in the account's inbox. The contract neither holds subscription payments nor pays merchants. The quote is recorded manually in this prototype.

## How it works

1. On Sepolia, the inbox attaches the current cap to each renewal quote and emits `RenewalQuoted`.
2. On Reactive Lasna, Sentinel subscribes to that inbox and event. It asks Omni to deliver a callback for over-cap quotes, once per quote.
3. On Sepolia, the inbox verifies both the official callback proxy and the original Sentinel address. It checks the quote and cap again before emitting `RenewalFlagged`. Changing the cap affects later quotes.

Local tests use a simulated Omni system and callback proxy. They cover exact subscription matching, access control, quote-time caps, equal and lower quotes, an over-cap flag with repeat delivery, authorized `pay()` fee transfers, and owner-only `withdraw()`. The current deployment and a live testnet loop are documented below.

## Current testnet deployment (2 December 2026)

This pair was deployed from the current source, including owner-only `withdraw(uint256)`. Both contracts are owned by the project wallet. The inbox is bound to the Sentinel, and the Sentinel subscribes to the inbox's `RenewalQuoted` event.

| Component | Network | Address | Deployment transaction |
| --- | --- | --- | --- |
| RenewalInbox | Ethereum Sepolia | [`0xdd82661bAC9e131158335ceF1dAE7d8DfDF9bfAd`](https://sepolia.etherscan.io/address/0xdd82661bAC9e131158335ceF1dAE7d8DfDF9bfAd) | [Transaction](https://sepolia.etherscan.io/tx/0x81dd631fcad7cf418eaf263515d9aef76a3f35cc4f41ca69ab8f0035947d9887) |
| RenewalSentinel | Reactive Lasna | [`0xac9cb37F57B4735B11b5Be7A84FeC74366e98e19`](https://lasna.reactscan.net/address/0xac9cb37F57B4735B11b5Be7A84FeC74366e98e19) | [Transaction](https://lasna.reactscan.net/tx/0x0bac8c08a74971b33e923ec88547a7b32f78dbba20fb8a85f6b685030317790e) |

The [binding transaction](https://sepolia.etherscan.io/tx/0x339156920fac3733b548bdd55b59dee7f063709120f053b3e3baf93116ac32ec) succeeded. With a 1,200-cent cap, [quote 1 for 1,100 cents](https://sepolia.etherscan.io/tx/0xce4b6312a4e8aaa015c45da2715a4a1b75d24a0b3a6ad835a4dac27b53fa1691) remained unflagged. [Quote 2 for 1,500 cents](https://sepolia.etherscan.io/tx/0x07a84ebcb933d7197638fbdbfc4df7929f7d5a90e4ee7b2869ab602b9150e779) produced a [successful callback](https://sepolia.etherscan.io/tx/0xb74820ef01b750d51dcf6a075ec0e27b52d7e70fe2731850cf6918a5d676fa0e); the inbox reports `quotes(2).flagged == true` and `alertCount == 1`, and the Sentinel reports `requested(2) == true`.

Read-only `eth_call` checks on both new contracts confirm that `withdraw(0)` succeeds from the owner and reverts for an unrelated caller. No funds were withdrawn during this check.

## Earlier testnet evidence (1 December 2026)

[Watch the 88-second demo](https://github.com/iksanpolo/renewal-sentinel-reactive-omni/blob/main/renewal-sentinel-demo.mp4). It is an edited Remotion recap with explorer screenshots and verified transaction links, not a continuous live recording. Quote input is manual.

| Component | Network | Address |
| --- | --- | --- |
| RenewalInbox | Ethereum Sepolia | [`0xac9cb37F57B4735B11b5Be7A84FeC74366e98e19`](https://sepolia.etherscan.io/address/0xac9cb37F57B4735B11b5Be7A84FeC74366e98e19) |
| RenewalSentinel | Reactive Lasna | [`0xA34E6EC8301CD9ee749bEBcDF94729AEdC993A67`](https://lasna.reactscan.net/address/0xA34E6EC8301CD9ee749bEBcDF94729AEdC993A67) |

The cap was 1,200 cents. [Quote 1 for 1,100 cents](https://sepolia.etherscan.io/tx/0xf47e77aea669583b753500915d8a9046ab8893c8279472720f77599c9afaef8c) produced a [Lasna reaction](https://lasna.reactscan.net/tx/0xcf99b1bf1b347882f8a42702b9477545a593c701c0affab1f147f1ef79f81b21) with no callback and remained unflagged. [Quote 2 for 1,500 cents](https://sepolia.etherscan.io/tx/0xe634a1ae36bde32c988c92d12a81cb337599fba4b0c2c23b627e45f932fea60d) triggered the [Lasna reactive transaction](https://lasna.reactscan.net/tx/0xabf5194fba8fbe1658450daf28f374d9be3426d451754240d5f308182ae60a1e) and the [Sepolia callback](https://sepolia.etherscan.io/tx/0xf206a68d882ad7d18e3d30f94f8c4edd46ee557bb057ac02e6cbc2435c6fe6a6). Both chain receipts succeeded; `quotes(2).flagged` is true and `quotes(1).flagged` is false. The origin and callback block timestamps are 14:49:48 and 14:50:00 UTC, 12 seconds apart. This is testnet evidence, not a latency guarantee.

Deployment and binding transactions: [Inbox](https://sepolia.etherscan.io/tx/0xd49d3306d3ffe8501b675ce556a466a43a84d3d08e590a34198ce51b0da95a2a), [Sentinel](https://lasna.reactscan.net/tx/0xdbe8ae6d516e8bffe936e5406c9d90f45b89ab2bc523255d2d81a815af13c2c7), [binding](https://sepolia.etherscan.io/tx/0x89104b15969313513060ead67056268747f468e2e1ab0eb696c3bfa06f205d35).

## Reproduce

```sh
npm ci
npm test
node testnet.mjs status
```

Requires Node.js 22+. `TESTNET_KEY_FILE` points to a dedicated testnet key file outside the project. The deployment script checks the chain IDs. See Reactive's [network and faucet docs](https://dev.reactive.network/reactive-mainnet).

After funding the project wallet on Sepolia and Lasna, deploy and link the pair:

The deploy commands reserve 0.005 Sepolia ETH in the inbox and 0.5 lREACT in the Sentinel by default for service fees. If either service reports debt, top up through its official `depositTo(address)` method (Sepolia CallbackProxy for the inbox, Lasna System for the Sentinel); a direct transfer does not clear debt. Both contracts include an owner-only `withdraw(uint256)` method to reclaim unused service balance (added after the 1 December 2026 testnet deployment above, which predates `withdraw`).

```sh
node testnet.mjs deploy-inbox 1200
node testnet.mjs deploy-sentinel INBOX_ADDRESS
node testnet.mjs link INBOX_ADDRESS SENTINEL_ADDRESS
node testnet.mjs quote INBOX_ADDRESS 1100
node testnet.mjs quote INBOX_ADDRESS 1500
node testnet.mjs verify INBOX_ADDRESS 2 ORIGIN_BLOCK
```

Record the confirmed addresses and transaction links after each command. For the over-cap quote, use [Reactscan](https://lasna.reactscan.net/) to connect the origin transaction to the reactive transaction and callback. This prototype records quotes manually; it does not ingest subscription bills automatically or move subscription funds.
