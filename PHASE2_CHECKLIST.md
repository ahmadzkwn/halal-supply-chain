# Phase 2: what we need to do

Due **Monday 21 December 2026, 5:00 PM** · 20% of the course · same group as Phase 1.

Legend: ✅ done in this project · ⬜ the group still has to do it

## A. Build (graded by the rubric)

| Requirement (spec section E) | Status |
|---|---|
| All Phase-1 requirements still hold (roles, validation, events) | ✅ 39 Hardhat tests: the Phase-1 test plan plus the new role-management features |
| Extra: revoke roles, remove wallets, recover stranded batches, two-step admin handover | ✅ contract + System Admin tab (README section 4) |
| Move from Remix to **Hardhat** | ✅ Hardhat 3 project (`hardhat.config.ts`, `test/`, `scripts/`) |
| Front-end for **every actor in the use-case diagram** (Admin, Producer, JAKIM, Distributor, Retailer, Consumer) | ✅ `index.html` (5 stakeholder tabs) + `verify.html` (consumer) |
| Connect with **MetaMask**; view movements and status of the batch | ✅ connect, role detection, timeline built from events |
| Consumer verification page | ✅ no wallet needed |
| Deploy to **Sepolia** and use it from the front-end | ⬜ **redeploy**: the contract changed, so the current Sepolia deployment is the old version. Run `npm run deploy:sepolia` (README section 2), register members' wallets again, test the full flow on Sepolia |
| Handle network and connection issues | ✅ wrong network, no MetaMask, node down, rejected tx, nonce, gas (screenshots 12–16) |
| Bonus (optional, max 3 marks): QR code and/or IPFS | ✅ both built. ⬜ make a Pinata account and do **one real upload** before the demo |

## B. Final report (~10 pages, updates the Phase-1 report)

| Section | What to write | Status |
|---|---|---|
| 1. Introduction | short recap of scenario and objectives | ⬜ reuse Phase 1 |
| 2. System design | actors and use cases (Phase 1), plus an architecture diagram: backend / bridge library / frontend | ⬜ update the Phase-1 diagram: ethers.js + MetaMask + Sepolia + IPFS |
| 3. Smart contract summary | structs, roles, functions; **changes after Phase 1** | ⬜ moved to Hardhat (optimizer on); CID stored inside `halalCertRef`; added role revocation, `removeStakeholder`, `reassignCustody`, two-step `transferAdmin`/`acceptAdmin`, duplicate-registration check (README section 4) |
| 4. Front-end & Web3 integration | screens per role, plus how it connects (libraries, network, contract address) | ⬜ use `screenshots/` and README section 3 |
| 5. Bonus features | **must state whether you did any** | ⬜ "Yes: QR code + IPFS" (README section 5) |
| 6. Discussion & reflection | how it supports halal integrity in real life; technical and organisational limitations | ⬜ |
| 7. Individual contributions | 1–2 paragraphs per member | ⬜ |
| 8. AI tool used | name the tool and which parts it helped with | ⬜ |
| 9. Appendices | App. 1: smart contract · App. 2: config & deployment files (`hardhat.config.ts`, `scripts/deploy.ts`, `package.json`). Front-end code is **not** needed | ⬜ |

Ideas for limitations (section 6): the System Admin is still one key (it can be handed over, but not shared); revoking a stolen JAKIM key stops new certificates but does not cancel ones made with it before the revocation; one Halal Authority key is a single point of trust; batch IDs are strings, so reading history means scanning all events; dates are unchecked strings; the blockchain cannot prove what is physically inside the capsule; the IPFS file must stay pinned; and students hold all the keys in a prototype.

## C. Demo (date on Telegram)

- 15 marks are **individual**. Each member demos and explains the part they built, and answers questions about the whole system.
- Rehearse the end-to-end flow on Sepolia: Admin registers roles → Producer creates → JAKIM certifies (+IPFS) → Producer transfers → Distributor marks in transit → delivers → Retailer confirms → consumer scans the QR.
- Also show one rejection, e.g. the no-role account (#5) tries to create a batch.
- Each member should have their own MetaMask account with SepoliaETH, registered as one stakeholder.
- Have a localhost backup ready in case the Sepolia RPC or the campus Wi-Fi is slow.
- No "passengers": there may be anonymous peer ratings.
