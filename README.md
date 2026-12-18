# Halal Supply Chain Tracking dApp: Phase 2

**Group BloxChain** · BICS 4336 / CSCI 4312 Blockchain & Applications · IIUM

This project tracks Halal Omega-3 softgel batches across Producer → JAKIM → Distributor → Retailer. Consumers can verify a batch, with no wallet needed.

| Layer (Phase-1 architecture) | In this project |
|---|---|
| Smart contract | `contracts/HalalSupplyChain.sol` (unchanged from Phase 1), compiled, tested and deployed with **Hardhat 3** |
| Web3 integration ("bridge library") | `frontend/js/chain.js` (ethers.js v6 + MetaMask) |
| Front-end | `frontend/index.html` (stakeholder dashboard) and `frontend/verify.html` (consumer portal) |

```
contracts/HalalSupplyChain.sol        the Phase-1 contract
test/HalalSupplyChain.ts              Phase-1 Remix test plan, automated (17 tests)
scripts/deploy.ts                     deploys + exports ABI/address to the front-end
scripts/register-demo-roles.ts        localhost only: registers Hardhat accounts #1-#4 as stakeholders
hardhat.config.ts                     localhost + Sepolia networks, keystore secrets
frontend/
  index.html  verify.html             the two pages
  css/styles.css                      yellow & white theme
  js/config.js                        <- the only file you normally edit (default network, RPC URLs)
  js/chain.js                         Web3 layer: providers, MetaMask, events, error messages
  js/dashboard.js                     Admin / Producer / JAKIM / Distributor / Retailer views
  js/verify.js                        consumer verification + QR code
  js/ipfs.js                          bonus: certificate upload to IPFS (Pinata)
  js/ui.js                            formatting, timeline, stepper, toasts, QR drawing
  contract/                           written by scripts/deploy.ts (ABI + deployments.json)
  vendor/                             ethers 6.17.0 and qrcode-generator (no CDN needed)
screenshots/                          22 screenshots of every screen (see bottom)
```

---

## 1. Run it locally (like the lecture slides)

Requirements: **Node.js 22.13 or newer** (Hardhat 3 needs it), Chrome and MetaMask.

```bash
npm install
```

```bash
npm test
```

Open **three terminals** in the project folder:

```bash
npx hardhat node
```

```bash
npm run deploy:local
```

```bash
npm run frontend
```

Optionally, in the second terminal, register demo stakeholders: account #1 = Producer, #2 = JAKIM, #3 = Distributor, #4 = Retailer. You can also do it from the Admin tab.

```bash
npm run roles:local
```

Then open **http://localhost:3000**.

**MetaMask setup**
1. Import accounts #0 to #5 using the private keys printed by `npx hardhat node`. #0 is the System Admin (deployer). #5 has no role; use it to show that the contract rejects unauthorised users.
2. Click **Connect MetaMask**. If MetaMask is on another network the dApp shows a **Switch to Localhost** button, which adds the network (RPC `http://127.0.0.1:8545`, chain ID `31337`) automatically.
3. Switch accounts in MetaMask and the dashboard jumps to that account's role tab.

> **Restarted `npx hardhat node`?** The local chain forgets everything. Run `npm run deploy:local` again. In MetaMask, go to *Settings → Advanced → Clear activity tab data* to clear the old nonce, otherwise transactions fail with "nonce too high". The dApp detects both problems and tells you.

---

## 2. Deploy to Sepolia (required for Phase 2)

1. Create a **test-only** MetaMask account for the deployer (it becomes System Admin). Get free SepoliaETH from a Sepolia faucet.
2. Get a Sepolia RPC URL from Infura or Alchemy (free).
3. Store the secrets in Hardhat's encrypted keystore, never in code:
   ```bash
   npx hardhat keystore set SEPOLIA_RPC_URL
   ```
   ```bash
   npx hardhat keystore set SEPOLIA_PRIVATE_KEY
   ```
4. Deploy:
   ```bash
   npm run deploy:sepolia
   ```
   This adds a `11155111` entry to `frontend/contract/deployments.json` and prints the Etherscan link.
5. Optionally, publish the source on Etherscan (good for the report). First set `ETHERSCAN_API_KEY` with `npx hardhat keystore set`, then run:
   ```bash
   npx hardhat verify --network sepolia <CONTRACT_ADDRESS>
   ```
6. Open the dApp, connect the **deployer** account and use the **System Admin** tab to register each group member's wallet as a stakeholder. Every stakeholder needs a little SepoliaETH for gas.

`frontend/js/config.js` has `defaultChainId: 11155111`, so the consumer page reads Sepolia through a public RPC once a Sepolia deployment exists. With only a localhost deployment it falls back to localhost automatically.

**QR codes on a phone:** a phone cannot open `localhost`. To scan the QR label with a real phone, put the `frontend/` folder on any static host (e.g. GitHub Pages) and use the Sepolia deployment.

---

## 3. How the front-end connects to the contract (report section 4)

- **Libraries:** ethers.js v6.17 (`frontend/vendor`), MetaMask through the standard EIP-1193 `window.ethereum` API, and qrcode-generator for QR codes. Plain HTML, CSS and ES modules; there is no build step.
- **Contract address and ABI:** `scripts/deploy.ts` writes them to `frontend/contract/` (one entry per chain ID, plus the deploy block). The front-end `fetch`es them at start-up.
- **Reads:**
  - Without a wallet, the app uses `ethers.JsonRpcProvider` (consumer page and dashboard before connecting).
  - With MetaMask connected, it uses `ethers.BrowserProvider`.
  - Current state comes from `getBatch()` and the role mappings (`producers`, `halalAuthorities`, …).
  - The **journey/audit trail** is rebuilt from the contract's events (`BatchCreated`, `BatchCertified`, `BatchTransferred`, `StatusUpdated`, `RoleAssigned`). They are read with `queryFilter` from the deploy block, in chunks (public RPCs limit the block range).
- **Writes:**
  1. `signer = await browserProvider.getSigner()`, then e.g. `contract.certifyBatch(id, ref)`.
  2. ethers first *estimates gas*, which runs the contract's `require` checks. A transaction that would fail is stopped **before** MetaMask opens, showing the contract's own message (e.g. *"Access denied: Caller is not a registered Producer"*).
  3. MetaMask signs, `tx.wait()` waits for the block, and the UI refreshes.
- **Network and connection handling:**
  - MetaMask not installed: read-only mode with an install link.
  - Wrong network: banner plus a one-click switch/add network.
  - Account or network changed in MetaMask: the UI follows.
  - Node or RPC down: banner with Retry.
  - No contract at the address (node restarted): redeploy hint.
  - User rejects in MetaMask, a request is already pending, not enough ETH for gas, or a nonce mismatch: a clear message for each.
  - Pending transactions show *Confirm in MetaMask → Submitted (tx link) → Confirmed in block #N*.

Security note: the UI never enforces access control itself. It warns the user, but the rules are the contract's `require` checks. That is why an account without a role can press a button and still be rejected on-chain.

---

## 4. Bonus features

**We implement both bonus features.**

- **QR code integration:**
  - Every batch has a QR code that opens `verify.html?batch=<ID>&chain=<chainId>`.
  - Retailers get a **QR label** button for batches on their shelves.
  - The consumer page can print a shelf label or download the QR as PNG.
- **Off-chain certificate storage on IPFS:**
  - JAKIM can attach the scanned certificate (PDF/image) when certifying. It is uploaded to IPFS through **Pinata**, or JAKIM can paste a CID uploaded elsewhere.
  - The CID is a hash of the file's content, so it proves the document has not been swapped.
  - It is stored on-chain inside `halalCertRef` as `JAKIM-MS1500-2026-0881 | ipfs://<CID>`, so **the contract did not need to change**.
  - The consumer page shows a *View certificate (IPFS)* link.
  - The Pinata JWT is typed into the browser and kept in that browser's `localStorage` only, never in the code or on GitHub. Create one at pinata.cloud → API Keys with `pinFileToIPFS` permission.

---

## 5. Screenshots (`screenshots/`)

| # | Screen |
|---|---|
| 01 | Dashboard before connecting (read-only) |
| 02 | System Admin registering stakeholders (UC1) |
| 03 | Producer creating batches; duplicate ID rejected by the contract (UC2) |
| 04 | JAKIM certifying with an IPFS certificate (UC3 + bonus) |
| 05 | JAKIM after certification |
| 06 | Producer transferring to a Distributor (UC4) |
| 07–08 | Distributor: in transit, then deliver to Retailer (UC5, UC6) |
| 09–10 | Retailer confirming receipt, batch on shelf with QR label (UC7) |
| 11 | Overview after the full journey |
| 12–16 | Error handling: no role, rejected in MetaMask, pending tx, wrong network, node offline |
| 17–20 | Consumer verification (UC8): certified, not certified, expired, not found |
| 21 | Printable QR shelf label (bonus) |
| 22 | Consumer page on a phone |

The screenshots were taken on the local Hardhat chain. MetaMask pop-ups are not shown; add your own MetaMask and Sepolia/Etherscan screenshots for the report.

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| "Contract files not found" / "deployments.json is empty" | Run `npm run deploy:local` (or `deploy:sepolia`). |
| "No contract at 0x… on the local node" | The Hardhat node was restarted. Deploy again. |
| "MetaMask is out of sync" / nonce too high | MetaMask → Settings → Advanced → Clear activity tab data. |
| Page is blank, or modules fail to load | Open it through `npm run frontend` (http://localhost:3000), not by double-clicking the HTML file. |
| Consumer page slow on Sepolia | Put your own Infura/Alchemy URL in `frontend/js/config.js` → `networks[11155111].rpcUrl`. |
