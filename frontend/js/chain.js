/**
 * Web3 integration layer ("bridge library") between the UI and HalalSupplyChain.sol.
 * No DOM code in here - only ethers.js, MetaMask (EIP-1193) and data shaping.
 */
import { ethers } from "../vendor/ethers-6.17.0.min.js";
import { APP_CONFIG } from "./config.js";

export { ethers };

// ---------------------------------------------------------------------------------------
// Contract metadata (written by scripts/deploy.ts)
// ---------------------------------------------------------------------------------------

/** Mirrors `enum BatchStatus` in the contract (same order). */
export const STATUS = [
  { key: "Created", label: "Created", hint: "Registered by the Producer, awaiting JAKIM certification" },
  { key: "Certified", label: "Halal Certified", hint: "Certified by the Halal Authority (JAKIM)" },
  { key: "TransferredToDistributor", label: "With Distributor", hint: "Custody handed to the Distributor" },
  { key: "InTransit", label: "In Transit", hint: "Being transported by the Distributor" },
  { key: "TransferredToRetailer", label: "Delivered to Retailer", hint: "Custody handed to the Retailer" },
  { key: "AtRetailer", label: "At Retailer", hint: "Received by the pharmacy and available for sale" },
];

/** Stakeholder roles. `event` is the string emitted in RoleAssigned / RoleRevoked(role, account). */
export const ROLES = {
  admin: { label: "System Admin", short: "Admin", event: null },
  producer: { label: "Producer", short: "Producer", event: "Producer", register: "registerProducer", revoke: "revokeProducer" },
  authority: { label: "Halal Authority (JAKIM)", short: "JAKIM", event: "HalalAuthority", register: "registerHalalAuthority", revoke: "revokeHalalAuthority" },
  distributor: { label: "Distributor", short: "Distributor", event: "Distributor", register: "registerDistributor", revoke: "revokeDistributor" },
  retailer: { label: "Retailer (Pharmacy)", short: "Retailer", event: "Retailer", register: "registerRetailer", revoke: "revokeRetailer" },
};
/** Stakeholder role keys (everything except the admin). */
export const STAKEHOLDER_ROLES = ["producer", "authority", "distributor", "retailer"];
export const ROLE_BY_EVENT = Object.fromEntries(
  Object.entries(ROLES).filter(([, r]) => r.event).map(([k, r]) => [r.event, k]),
);

/** Role that must hold custody of a batch at each status (mirrors _custodyRole in the contract). */
export function custodyRole(status) {
  if (status <= 1) return "producer";
  if (status <= 3) return "distributor";
  return "retailer";
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export async function loadContractInfo() {
  const bust = `?v=${Date.now()}`;
  const [depRes, abiRes] = await Promise.all([
    fetch(`contract/deployments.json${bust}`),
    fetch(`contract/HalalSupplyChain.abi.json${bust}`),
  ]);
  if (!depRes.ok || !abiRes.ok) {
    throw new Error("Contract files not found. Run the deploy script first (npm run deploy:local).");
  }
  const deployments = await depRes.json();
  const abi = await abiRes.json();
  if (Object.keys(deployments).length === 0) {
    throw new Error("No contract deployed yet. Run \"npm run deploy:local\" (or \"npm run deploy:sepolia\") and reload this page.");
  }
  return { deployments, abi };
}

/** Chooses which chain to read from: the preferred one if deployed there, else Sepolia, else any. */
export function pickChainId(deployments, preferred) {
  const ids = Object.keys(deployments).map(Number);
  if (preferred && ids.includes(Number(preferred))) return Number(preferred);
  if (ids.includes(APP_CONFIG.defaultChainId)) return APP_CONFIG.defaultChainId;
  if (ids.includes(11155111)) return 11155111;
  return ids[0];
}

const OTHER_CHAINS = { 1: "Ethereum Mainnet", 17000: "Holesky Testnet", 560048: "Hoodi Testnet", 137: "Polygon", 56: "BNB Smart Chain", 8453: "Base", 42161: "Arbitrum One", 10: "OP Mainnet" };

export function networkInfo(chainId) {
  const id = Number(chainId);
  const name = OTHER_CHAINS[id] ?? `Unknown network (chain ${id})`;
  return APP_CONFIG.networks[id] ?? { name, shortName: name, rpcUrl: null, explorer: null };
}

export function txUrl(chainId, hash) {
  const ex = networkInfo(chainId).explorer;
  return ex ? `${ex}/tx/${hash}` : null;
}

export function addressUrl(chainId, address) {
  const ex = networkInfo(chainId).explorer;
  return ex ? `${ex}/address/${address}` : null;
}

// ---------------------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------------------

/** Read-only provider (no wallet) - used by consumers and before MetaMask is connected. */
export function makeReadProvider(chainId) {
  const net = networkInfo(chainId);
  if (!net.rpcUrl) throw new Error(`No RPC URL configured for chain ${chainId} in js/config.js`);
  // staticNetwork: fail fast instead of retrying forever when the node is down
  return new ethers.JsonRpcProvider(net.rpcUrl, Number(chainId), { staticNetwork: true });
}

/** Throws a friendly error if the RPC is unreachable or no contract exists at the address. */
export async function assertContractReachable(provider, deployment, chainId) {
  let code;
  try {
    code = await provider.getCode(deployment.address);
  } catch (err) {
    const net = networkInfo(chainId);
    const e = new Error(
      chainId === 31337
        ? `Cannot reach the local blockchain at ${net.rpcUrl}. Is "npx hardhat node" running?`
        : `Cannot reach ${net.name}. Check your internet connection or the RPC URL in js/config.js.`,
    );
    e.kind = "rpc";
    e.cause = err;
    throw e;
  }
  if (code === "0x") {
    const e = new Error(
      chainId === 31337
        ? `No contract at ${deployment.address} on the local node. The Hardhat node was probably restarted (it forgets everything) - run "npm run deploy:local" again.`
        : `No contract at ${deployment.address} on ${networkInfo(chainId).name}. Check frontend/contract/deployments.json.`,
    );
    e.kind = "nocontract";
    throw e;
  }
}

// ---------------------------------------------------------------------------------------
// MetaMask / EIP-1193 wallet
// ---------------------------------------------------------------------------------------

export const wallet = {
  get available() {
    return typeof window !== "undefined" && !!window.ethereum;
  },
  async accounts() {
    return window.ethereum.request({ method: "eth_accounts" });
  },
  async connect() {
    return window.ethereum.request({ method: "eth_requestAccounts" });
  },
  async chainId() {
    return Number(await window.ethereum.request({ method: "eth_chainId" }));
  },
  on(event, handler) {
    window.ethereum.on?.(event, handler);
  },
  /** Asks MetaMask to switch network; adds the network first if MetaMask does not know it. */
  async switchTo(chainId) {
    const hexId = ethers.toQuantity(chainId);
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
    } catch (err) {
      const code = err?.code ?? err?.data?.originalError?.code;
      if (code !== 4902) throw err;
      const net = networkInfo(chainId);
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: hexId,
            chainName: net.name,
            rpcUrls: [net.rpcUrl],
            nativeCurrency: net.currency,
            blockExplorerUrls: net.explorer ? [net.explorer] : undefined,
          },
        ],
      });
    }
  },
};

// ---------------------------------------------------------------------------------------
// Reading contract state and the event history
// ---------------------------------------------------------------------------------------

/** Converts the Solidity Batch struct (ethers Result) into a plain object. */
export function toBatch(b) {
  return {
    batchId: b.batchId,
    productName: b.productName,
    manufacturingDate: b.manufacturingDate,
    expiryDate: b.expiryDate,
    producer: b.producer,
    currentOwner: b.currentOwner,
    isCertified: b.isCertified,
    halalCertRef: b.halalCertRef,
    certifiedBy: b.certifiedBy,
    status: Number(b.status),
    createdAt: Number(b.createdAt),
    exists: b.exists,
  };
}

/** getBatch() wrapper: returns null when the contract says the batch does not exist. */
export async function fetchBatch(contract, batchId) {
  try {
    return toBatch(await contract.getBatch(batchId));
  } catch (err) {
    if (/does not exist/i.test(findRevertReason(err) ?? "")) return null;
    throw err;
  }
}

export async function getRoles(contract, address) {
  const [admin, pendingAdmin, producer, authority, distributor, retailer] = await Promise.all([
    contract.admin(),
    readPendingAdmin(contract),
    contract.producers(address),
    contract.halalAuthorities(address),
    contract.distributors(address),
    contract.retailers(address),
  ]);
  return {
    admin: admin.toLowerCase() === address.toLowerCase(),
    pendingAdmin: !!pendingAdmin && pendingAdmin.toLowerCase() === address.toLowerCase(),
    producer,
    authority,
    distributor,
    retailer,
  };
}

/**
 * pendingAdmin(), or undefined when the contract at this address is the older version
 * that cannot revoke roles or hand over the admin role (deployed before this feature).
 */
async function readPendingAdmin(contract) {
  try {
    const a = await contract.pendingAdmin();
    return a === ZERO_ADDRESS ? null : a;
  } catch (err) {
    if (err?.code === "CALL_EXCEPTION" || err?.code === "BAD_DATA") return undefined;
    throw err;
  }
}

/**
 * Status of the wallet that certified a batch:
 *   { current: still a Halal Authority, revokedAt: unix time of its last revocation (0 = never) }
 */
export async function certifierStatus(contract, address) {
  const [current, revokedAt] = await Promise.all([
    contract.halalAuthorities(address),
    contract.authorityRevokedAt(address).catch(() => 0n), // older contract version: no such mapping
  ]);
  return { current, revokedAt: Number(revokedAt) };
}

/** Reads every event of the contract between two blocks, in chunks (RPCs limit the range). */
async function queryAllEvents(contract, fromBlock, toBlock) {
  const out = [];
  let start = fromBlock;
  let size = APP_CONFIG.logChunkSize;
  while (start <= toBlock) {
    const end = Math.min(start + size - 1, toBlock);
    try {
      out.push(...(await contract.queryFilter("*", start, end)));
      start = end + 1;
    } catch (err) {
      if (size <= 100) throw err;
      size = Math.max(100, Math.floor(size / 4)); // range too large for this RPC - retry smaller
    }
  }
  return out;
}

function normalizeEvent(log) {
  if (!log.fragment) return null; // not one of our events
  const a = log.args;
  const base = {
    name: log.fragment.name,
    blockNumber: log.blockNumber,
    txHash: log.transactionHash,
    logIndex: log.index,
  };
  switch (base.name) {
    case "RoleAssigned":
    case "RoleRevoked":
      return { ...base, role: a.role, account: a.account };
    case "AdminTransferStarted":
      return { ...base, actor: a.currentAdmin, account: a.pendingAdmin };
    case "AdminTransferCancelled":
      return { ...base, actor: a.currentAdmin, account: a.cancelledAdmin };
    case "AdminTransferred":
      return { ...base, actor: a.previousAdmin, account: a.newAdmin };
    case "CustodyReassigned":
      return { ...base, batchId: a.batchId, actor: a.admin, from: a.from, to: a.to, timestamp: Number(a.timestamp) };
    case "BatchCreated":
      return { ...base, batchId: a.batchId, productName: a.productName, actor: a.producer, timestamp: Number(a.timestamp) };
    case "BatchCertified":
      return { ...base, batchId: a.batchId, halalCertRef: a.halalCertRef, actor: a.authority, timestamp: Number(a.timestamp) };
    case "BatchTransferred":
      return { ...base, batchId: a.batchId, actor: a.from, to: a.to, newStatus: Number(a.newStatus), timestamp: Number(a.timestamp) };
    case "StatusUpdated":
      return { ...base, batchId: a.batchId, actor: a.updatedBy, newStatus: Number(a.newStatus), timestamp: Number(a.timestamp) };
    default:
      return null;
  }
}

/**
 * Everything the UI shows, rebuilt from the blockchain:
 *  - events      : full audit trail (the contract's emitted events)
 *  - batches     : Map batchId -> Batch struct (from getBatch)
 *  - stakeholders: Map address(lowercase) -> Set of role keys currently held
 *                  (RoleAssigned adds a role, RoleRevoked removes it, replayed in order)
 * Refreshes are incremental: only blocks not read yet are queried.
 */
export class SupplyChainData {
  constructor({ abi, deployment, chainId, provider }) {
    this.abi = abi;
    this.deployment = deployment;
    this.chainId = Number(chainId);
    this.events = [];
    this.batches = new Map();
    this.stakeholders = new Map();
    this.admin = null;
    this.pendingAdmin = null;
    this.legacy = false; // true = older contract without revocation / admin handover
    this.latestBlock = null;
    this.nextBlock = Number(deployment.deployBlock ?? 0);
    this.setProvider(provider);
  }

  setProvider(provider) {
    this.provider = provider;
    this.contract = new ethers.Contract(this.deployment.address, this.abi, provider);
  }

  async refresh() {
    const latest = await this.provider.getBlockNumber();
    if (latest >= this.nextBlock) {
      const logs = await queryAllEvents(this.contract, this.nextBlock, latest);
      this.events.push(...logs.map(normalizeEvent).filter(Boolean));
      this.events.sort((x, y) => x.blockNumber - y.blockNumber || x.logIndex - y.logIndex);
      this.nextBlock = latest + 1;
    }
    this.latestBlock = latest;
    // The admin can change hands (transferAdmin / acceptAdmin), so read it every time
    const [admin, pendingAdmin] = await Promise.all([this.contract.admin(), readPendingAdmin(this.contract)]);
    this.admin = admin;
    this.legacy = pendingAdmin === undefined;
    this.pendingAdmin = pendingAdmin ?? null;

    this.stakeholders = new Map();
    for (const ev of this.events) {
      if (ev.name !== "RoleAssigned" && ev.name !== "RoleRevoked") continue;
      const key = ev.account.toLowerCase();
      const role = ROLE_BY_EVENT[ev.role] ?? ev.role;
      if (!this.stakeholders.has(key)) this.stakeholders.set(key, new Set());
      if (ev.name === "RoleAssigned") this.stakeholders.get(key).add(role);
      else this.stakeholders.get(key).delete(role);
    }
    for (const [key, roles] of this.stakeholders) if (!roles.size) this.stakeholders.delete(key);

    const ids = this.batchIds();
    const structs = await Promise.all(ids.map((id) => this.contract.getBatch(id)));
    this.batches = new Map(ids.map((id, i) => [id, toBatch(structs[i])]));
  }

  /** Waits until the read provider has seen a block (public RPCs can lag MetaMask's by a block). */
  async waitForBlock(blockNumber, timeoutMs = 30000) {
    const until = Date.now() + timeoutMs;
    while ((await this.provider.getBlockNumber()) < blockNumber && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  batchIds() {
    return this.events.filter((e) => e.name === "BatchCreated").map((e) => e.batchId);
  }

  batchList() {
    return [...this.batches.values()];
  }

  historyOf(batchId) {
    return this.events.filter((e) => e.batchId === batchId);
  }

  rolesOf(address) {
    if (!address) return [];
    const roles = [...(this.stakeholders.get(address.toLowerCase()) ?? [])];
    if (this.admin && this.admin.toLowerCase() === address.toLowerCase()) roles.unshift("admin");
    return roles;
  }

  addressesWithRole(roleKey) {
    return [...this.stakeholders.entries()]
      .filter(([, roles]) => roles.has(roleKey))
      .map(([addr]) => ethers.getAddress(addr));
  }

  /** Addresses that currently hold at least one stakeholder role. */
  stakeholderAddresses() {
    return [...this.stakeholders.keys()].map((a) => ethers.getAddress(a));
  }

  /** Batches whose current holder is this address. */
  batchesHeldBy(address) {
    if (!address) return [];
    return this.batchList().filter((b) => b.currentOwner.toLowerCase() === address.toLowerCase());
  }

  /** Batches whose holder no longer has the role its stage needs: only the admin can move them on. */
  strandedBatches() {
    return this.batchList().filter((b) => !this.stakeholders.get(b.currentOwner.toLowerCase())?.has(custodyRole(b.status)));
  }

  /** Audit trail of every role / admin change. */
  roleEvents() {
    const names = ["RoleAssigned", "RoleRevoked", "AdminTransferStarted", "AdminTransferCancelled", "AdminTransferred"];
    return this.events.filter((e) => names.includes(e.name));
  }
}

// ---------------------------------------------------------------------------------------
// Error handling - turn ethers / MetaMask / RPC errors into messages people can act on
// ---------------------------------------------------------------------------------------

const ERROR_STRING_SELECTOR = "0x08c379a0"; // Error(string)

function walk(value, visit, depth = 0, seen = new Set()) {
  if (value == null || depth > 6) return;
  if (typeof value === "string") return visit(value);
  if (typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  for (const key of ["reason", "shortMessage", "message", "data", "error", "info", "cause", "revert", "body"]) {
    if (key in value) walk(value[key], visit, depth + 1, seen);
  }
}

/** Finds the require() message from a reverted call, wherever the wallet/RPC put it. */
export function findRevertReason(err) {
  if (!err) return null;
  if (typeof err.reason === "string" && err.reason && err.reason !== "require(false)") return err.reason;
  if (err.revert?.args?.[0]) return String(err.revert.args[0]);
  let found = null;
  walk(err, (s) => {
    if (found) return;
    if (s.startsWith(ERROR_STRING_SELECTOR) && s.length > 10) {
      try {
        found = ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + s.slice(10))[0];
      } catch {
        /* not ABI-encoded */
      }
      return;
    }
    if (s.trim().startsWith("{")) {
      try {
        walk(JSON.parse(s), (inner) => {
          if (!found) found = matchReasonText(inner);
        });
      } catch {
        /* not JSON */
      }
    }
    if (!found) found = matchReasonText(s);
  });
  return found;
}

function matchReasonText(s) {
  const m =
    s.match(/reverted with reason string ['"]([^'"]+)['"]/i) ??
    s.match(/execution reverted:\s*"?([^"\n]+?)"?\s*$/i) ??
    s.match(/execution reverted:\s*"([^"]+)"/i);
  return m ? m[1].trim() : null;
}

function allText(err) {
  const parts = [];
  walk(err, (s) => parts.push(s));
  return parts.join(" | ");
}

/** Returns { title, message } for showing in a toast. */
export function explainError(err) {
  const code = err?.code ?? err?.info?.error?.code ?? err?.error?.code;
  const text = allText(err);

  if (code === "ACTION_REJECTED" || code === 4001 || /user (rejected|denied)/i.test(text)) {
    return { title: "Cancelled", message: "You rejected the request in MetaMask. Nothing was sent to the blockchain." };
  }
  if (code === -32002 || /already pending/i.test(text)) {
    return { title: "MetaMask is waiting", message: "A MetaMask request is already open. Click the MetaMask icon to finish it." };
  }
  const reason = findRevertReason(err);
  if (reason) {
    return { title: "Rejected by the smart contract", message: reason };
  }
  if (code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(text)) {
    return {
      title: "Not enough ETH for gas",
      message: "This account cannot pay the transaction fee. On Sepolia, get free test ETH from a Sepolia faucet.",
    };
  }
  if (/nonce/i.test(text)) {
    return {
      title: "MetaMask is out of sync",
      message:
        "The account nonce does not match the chain (common after restarting npx hardhat node). In MetaMask: Settings > Advanced > Clear activity tab data, then try again.",
    };
  }
  if (err?.kind === "rpc" || code === "NETWORK_ERROR" || code === "SERVER_ERROR" || /failed to fetch|ECONNREFUSED|could not detect network|network changed/i.test(text)) {
    return { title: "Network problem", message: err?.kind === "rpc" ? err.message : "Could not reach the blockchain. Check your connection (or that the Hardhat node is running) and try again." };
  }
  if (code === "CALL_EXCEPTION") {
    return { title: "Transaction reverted", message: "The contract rejected the transaction without a reason." };
  }
  return { title: "Something went wrong", message: err?.shortMessage ?? err?.message ?? String(err) };
}
