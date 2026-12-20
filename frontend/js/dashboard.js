/**
 * Stakeholder dashboard (index.html): System Admin, Producer, Halal Authority,
 * Distributor and Retailer views. Reads work without a wallet; writes go through MetaMask.
 */
import { APP_CONFIG } from "./config.js";
import {
  ROLES,
  ROLE_BY_EVENT,
  STAKEHOLDER_ROLES,
  STATUS,
  SupplyChainData,
  addressUrl,
  assertContractReachable,
  custodyRole,
  ethers,
  explainError,
  getRoles,
  loadContractInfo,
  makeReadProvider,
  networkInfo,
  pickChainId,
  wallet,
} from "./chain.js";
import { composeCertRef, isCid, parseCertRef, pinataJwt, uploadToIpfs, ipfsUrl } from "./ipfs.js";
import {
  $,
  $$,
  addressHtml,
  copyText,
  esc,
  fmtDate,
  fmtTime,
  halalChip,
  icon,
  isExpired,
  setBusy,
  shortAddr,
  statusChip,
  toast,
  txLinkHtml,
  verifyUrl,
} from "./ui.js";

const TABS = ["overview", "admin", "producer", "authority", "distributor", "retailer"];

const state = {
  deployments: null,
  abi: null,
  chainId: null,
  deployment: null,
  data: null, // SupplyChainData
  browserProvider: null,
  account: null,
  walletChainId: null,
  signer: null,
  writeContract: null,
  roles: null,
  balance: null,
  problem: null, // { message, fatal? }
  tab: "overview",
};

const ctx = () => ({ data: state.data, chainId: state.chainId, me: state.account });
const isMe = (addr) => !!state.account && !!addr && addr.toLowerCase() === state.account.toLowerCase();
const walletOnDeployedChain = () => state.walletChainId != null && !!state.deployments?.[state.walletChainId];
const canSend = () => !!(state.account && walletOnDeployedChain() && state.writeContract && !state.problem);

// =======================================================================================
// Start-up, wallet connection and network handling
// =======================================================================================

async function boot() {
  bindHandlers();
  const fromHash = location.hash.slice(1);
  if (TABS.includes(fromHash)) state.tab = fromHash;
  showTab(state.tab);

  try {
    const info = await loadContractInfo();
    state.deployments = info.deployments;
    state.abi = info.abi;
  } catch (err) {
    state.problem = { message: err.message, fatal: true };
    renderAll();
    return;
  }

  if (wallet.available) {
    state.browserProvider = new ethers.BrowserProvider(window.ethereum);
    wallet.on("accountsChanged", onAccountsChanged);
    // MetaMask recommends reloading the page when the network changes
    wallet.on("chainChanged", () => location.reload());
    try {
      const [accounts, chainId] = await Promise.all([wallet.accounts(), wallet.chainId()]);
      state.account = accounts[0] ? ethers.getAddress(accounts[0]) : null;
      state.walletChainId = chainId;
    } catch (err) {
      console.warn("Could not read wallet state", err);
    }
  }
  await setupChain();
  if (state.account && !TABS.includes(fromHash)) autoSelectTab();
}

/** Decides which chain/provider to use and (re)creates the contract objects. */
async function setupChain() {
  const useWallet = !!state.account && walletOnDeployedChain();
  const chainId = useWallet ? state.walletChainId : pickChainId(state.deployments, APP_CONFIG.defaultChainId);
  const deployment = state.deployments[chainId];
  let provider;
  try {
    provider = useWallet ? state.browserProvider : makeReadProvider(chainId);
  } catch (err) {
    state.problem = { message: err.message, fatal: true };
    renderAll();
    return;
  }

  if (!state.data || state.data.chainId !== chainId) {
    state.data = new SupplyChainData({ abi: state.abi, deployment, chainId, provider });
  } else {
    state.data.setProvider(provider);
  }
  state.chainId = chainId;
  state.deployment = deployment;
  state.signer = useWallet ? await state.browserProvider.getSigner(state.account) : null;
  state.writeContract = state.signer ? new ethers.Contract(deployment.address, state.abi, state.signer) : null;
  await reload();
}

/** Re-reads everything from the chain and re-renders. */
async function reload() {
  try {
    await assertContractReachable(state.data.provider, state.deployment, state.chainId);
    await state.data.refresh();
    if (state.account) {
      [state.roles, state.balance] = await Promise.all([
        getRoles(state.data.contract, state.account),
        state.data.provider.getBalance(state.account).catch(() => null),
      ]);
    } else {
      state.roles = null;
      state.balance = null;
    }
    state.problem = null;
  } catch (err) {
    console.error(err);
    state.problem = { message: err.kind ? err.message : explainError(err).message };
  }
  renderAll();
}

async function connectWallet() {
  if (!wallet.available) {
    window.open("https://metamask.io/download/", "_blank", "noopener");
    return;
  }
  const btn = $("#connectBtn");
  setBusy(btn, true, "Connecting…");
  try {
    const accounts = await wallet.connect();
    state.account = ethers.getAddress(accounts[0]);
    state.walletChainId = await wallet.chainId();
    if (!walletOnDeployedChain()) {
      setBusy(btn, false);
      renderAll();
      await switchNetwork(pickChainId(state.deployments, APP_CONFIG.defaultChainId));
      return; // the page reloads on chainChanged
    }
    await setupChain();
    autoSelectTab();
    toast({ type: "success", title: "Wallet connected", html: esc(state.account) });
  } catch (err) {
    const ex = explainError(err);
    toast({ type: "error", title: ex.title, html: esc(ex.message) });
  } finally {
    setBusy(btn, false);
    renderHeader();
  }
}

async function switchNetwork(chainId) {
  try {
    await wallet.switchTo(chainId);
  } catch (err) {
    const ex = explainError(err);
    toast({ type: "error", title: `Could not switch to ${networkInfo(chainId).name}`, html: esc(ex.message) });
  }
}

async function onAccountsChanged(accounts) {
  state.account = accounts[0] ? ethers.getAddress(accounts[0]) : null;
  await setupChain();
  if (state.account) {
    autoSelectTab();
    toast({ type: "info", title: "Account changed", html: `Now acting as ${esc(shortAddr(state.account))}`, timeout: 3500 });
  }
}

function autoSelectTab() {
  const r = state.roles;
  if (!r) return;
  if (r.pendingAdmin) return showTab("admin"); // nominated as the new System Admin: show the Accept button
  const first = ["producer", "authority", "distributor", "retailer", "admin"].find((k) => r[k]);
  showTab(first ?? "overview");
}

// =======================================================================================
// Sending transactions
// =======================================================================================

/**
 * Sends a transaction through MetaMask and shows its progress:
 * confirm in MetaMask -> submitted (tx hash) -> mined -> UI refreshed.
 * ethers estimates gas first, so a require() failure is reported BEFORE MetaMask opens.
 */
async function runTx(title, send, button) {
  if (!canSend()) {
    toast({ type: "error", title: "Wallet not ready", html: "Connect MetaMask on the correct network first." });
    return null;
  }
  setBusy(button, true, "Confirm in MetaMask…");
  const t = toast({ type: "pending", title, html: "Please confirm the transaction in MetaMask…" });
  try {
    const tx = await send(state.writeContract);
    setBusy(button, true, "Waiting for block…");
    t.update({ type: "pending", title, html: `Submitted ${txLinkHtml(state.chainId, tx.hash)} — waiting to be mined…` });
    const receipt = await tx.wait();
    await state.data.waitForBlock(receipt.blockNumber);
    await reload();
    t.update({ type: "success", title, html: `Confirmed in block #${receipt.blockNumber} · ${txLinkHtml(state.chainId, tx.hash)}` });
    return receipt;
  } catch (err) {
    console.error(err);
    const ex = explainError(err);
    t.update({ type: "error", title: ex.title, html: esc(ex.message) });
    return null;
  } finally {
    setBusy(button, false);
  }
}

function formError(message) {
  toast({ type: "error", title: "Check the form", html: esc(message) });
}

/** Reads the recipient from a <select data-role-select> (+ optional custom address input). */
function readRecipient(form) {
  const value = form.recipient.value === "__custom" ? form.customRecipient.value.trim() : form.recipient.value;
  if (!ethers.isAddress(value)) return null;
  return ethers.getAddress(value);
}

// =======================================================================================
// Event handlers
// =======================================================================================

function bindHandlers() {
  $("#connectBtn").addEventListener("click", () => {
    if (state.account) copyText(state.account);
    else connectWallet();
  });
  $("#refreshBtn").addEventListener("click", async (e) => {
    setBusy(e.currentTarget, true, "Refreshing…");
    await reload();
    setBusy(e.currentTarget, false);
  });
  $$(".tab").forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));

  // Buttons rendered inside tables/banners use data-action (event delegation)
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el) handleAction(el.dataset.action, el.dataset, el);
  });

  $$("select[data-role-select]").forEach((sel) =>
    sel.addEventListener("change", () => {
      sel.form.customRecipient.hidden = sel.value !== "__custom";
      if (sel.value === "__custom") sel.form.customRecipient.focus();
    }),
  );

  // ---- UC1 Register stakeholder role ---------------------------------------------------
  $("#registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const roleKey = form.role.value;
    const raw = form.address.value.trim();
    if (!ethers.isAddress(raw)) return formError("That is not a valid Ethereum address.");
    const address = ethers.getAddress(raw);
    if (state.data.rolesOf(address).includes(roleKey)) {
      return toast({ type: "info", title: "Already registered", html: `${esc(shortAddr(address))} is already a ${esc(ROLES[roleKey].label)}.` });
    }
    const fn = ROLES[roleKey].register;
    const ok = await runTx(`Register ${ROLES[roleKey].label}`, (c) => c[fn](address), form.querySelector("[type=submit]"));
    if (ok) form.address.value = "";
  });

  $("#lookupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const raw = form.address.value.trim();
    const out = $("#lookupResult");
    if (!ethers.isAddress(raw)) {
      out.innerHTML = `<p class="notice notice-bad">${icon("alert")}Not a valid address.</p>`;
      return;
    }
    try {
      const roles = await getRoles(state.data.contract, ethers.getAddress(raw));
      const held = Object.keys(ROLES).filter((k) => roles[k]);
      const pending = roles.pendingAdmin ? ' <span class="role-tag">Nominated as System Admin</span>' : "";
      out.innerHTML = held.length
        ? `<p class="notice notice-ok">${icon("check")}<span>Roles: ${held.map((k) => `<span class="role-tag role-${k}">${esc(ROLES[k].label)}</span>`).join(" ")}${pending}</span></p>`
        : `<p class="notice notice-warn">${icon("info")}<span>This address has no role in the contract.${pending}</span></p>`;
    } catch (err) {
      out.innerHTML = `<p class="notice notice-bad">${icon("alert")}${esc(explainError(err).message)}</p>`;
    }
  });

  // ---- UC1 Hand the System Admin role to another wallet (step 1: nominate) ------------------
  $("#adminTransferForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const raw = form.address.value.trim();
    if (!ethers.isAddress(raw)) return formError("That is not a valid Ethereum address.");
    const address = ethers.getAddress(raw);
    if (sameAddr(address, state.data.admin)) return formError("That wallet is already the System Admin.");
    const ok = window.confirm(
      `Nominate ${address} as the new System Admin?\n\n` +
        "Nothing changes until that wallet connects to this dashboard and clicks Accept. " +
        "Once it accepts, the current admin wallet loses all admin access.",
    );
    if (!ok) return;
    const done = await runTx("Nominate new System Admin", (c) => c.transferAdmin(address), form.querySelector("[type=submit]"));
    if (done) form.address.value = "";
  });

  // ---- UC2 Create batch -----------------------------------------------------------------
  $("#createForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const batchId = form.batchId.value.trim();
    const productName = form.productName.value.trim();
    const mfg = form.mfgDate.value;
    const exp = form.expDate.value;
    if (!batchId || !productName) return formError("Batch ID and product name are required.");
    if (exp <= mfg) return formError("The expiry date must be after the manufacturing date.");
    const ok = await runTx(`Create batch ${batchId}`, (c) => c.createBatch(batchId, productName, mfg, exp), form.querySelector("[type=submit]"));
    if (ok) {
      form.batchId.value = "";
      renderProducer();
    }
  });

  // ---- UC4 Transfer to Distributor --------------------------------------------------------
  $("#toDistributorForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const batchId = form.batchId.value.trim();
    const to = readRecipient(form);
    if (!batchId) return formError("Enter the batch ID.");
    if (!to) return formError("Choose a Distributor or enter a valid address.");
    const ok = await runTx(`Transfer ${batchId} to Distributor`, (c) => c.transferToDistributor(batchId, to), form.querySelector("[type=submit]"));
    if (ok) form.batchId.value = "";
  });

  // ---- UC3 Certify batch (+ optional IPFS certificate) ----------------------------------
  const certifyForm = $("#certifyForm");
  certifyForm.pinataJwt.value = pinataJwt.get();
  $$("input[name=ipfsMode]", certifyForm).forEach((r) =>
    r.addEventListener("change", () => {
      $$("[data-ipfs]", certifyForm).forEach((el) => (el.hidden = el.dataset.ipfs !== certifyForm.ipfsMode.value));
    }),
  );
  certifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const submit = form.querySelector("[type=submit]");
    const batchId = form.batchId.value.trim();
    const ref = form.certRef.value.trim();
    const mode = form.ipfsMode.value;
    if (!batchId || !ref) return formError("Batch ID and certificate reference are required.");
    if (ref.includes("|")) return formError('The reference cannot contain "|".');
    if (!canSend()) return runTx("Certify batch", null, submit);

    // Simulate first, so we never upload a file for a transaction that would be rejected
    try {
      await state.writeContract.certifyBatch.staticCall(batchId, ref);
    } catch (err) {
      const ex = explainError(err);
      return toast({ type: "error", title: ex.title, html: esc(ex.message) });
    }

    let cid = null;
    if (mode === "cid") {
      cid = form.cid.value.trim();
      if (!isCid(cid)) return formError("That does not look like an IPFS CID (starts with Qm… or bafy…).");
    }
    if (mode === "upload") {
      const file = form.certFile.files[0];
      if (!file) return formError("Choose the certificate file to upload.");
      const jwt = form.pinataJwt.value.trim();
      pinataJwt.set(jwt);
      setBusy(submit, true, "Uploading to IPFS…");
      const t = toast({ type: "pending", title: "Uploading certificate to IPFS", html: esc(file.name) });
      try {
        cid = await uploadToIpfs(file, { jwt, name: `${batchId} ${ref}` });
        t.update({ type: "success", title: "Stored on IPFS", html: `<a href="${esc(ipfsUrl(cid))}" target="_blank" rel="noopener"><code>${esc(cid)}</code></a>` });
      } catch (err) {
        t.update({ type: "error", title: "IPFS upload failed", html: esc(err.message) });
        setBusy(submit, false);
        return;
      }
      setBusy(submit, false);
    }

    const ok = await runTx(`Certify ${batchId}`, (c) => c.certifyBatch(batchId, composeCertRef(ref, cid)), submit);
    if (ok) {
      form.batchId.value = "";
      form.certRef.value = "";
      form.cid.value = "";
      form.certFile.value = "";
    }
  });

  // ---- UC6 Transfer to Retailer ---------------------------------------------------------
  $("#toRetailerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const batchId = form.batchId.value.trim();
    const to = readRecipient(form);
    if (!batchId) return formError("Enter the batch ID.");
    if (!to) return formError("Choose a Retailer or enter a valid address.");
    const ok = await runTx(`Transfer ${batchId} to Retailer`, (c) => c.transferToRetailer(batchId, to), form.querySelector("[type=submit]"));
    if (ok) form.batchId.value = "";
  });
}

function prefill(formSel, batchId, focusName) {
  const form = $(formSel);
  form.batchId.value = batchId;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
  form[focusName]?.focus({ preventScroll: true });
  form.classList.add("flash");
  setTimeout(() => form.classList.remove("flash"), 900);
}

function handleAction(action, data, el) {
  switch (action) {
    case "connect":
      return connectWallet();
    case "switch":
      return switchNetwork(Number(data.chain));
    case "retry":
      return setupChain();
    case "tab":
      return showTab(data.tab);
    case "copy":
      return copyText(data.value);
    case "prefill-distributor":
      return prefill("#toDistributorForm", data.batch, "recipient");
    case "prefill-certify":
      return prefill("#certifyForm", data.batch, "certRef");
    case "prefill-retailer":
      return prefill("#toRetailerForm", data.batch, "recipient");
    // ---- UC5 Mark In Transit
    case "in-transit":
      return runTx(`Mark ${data.batch} In Transit`, (c) => c.updateStatusInTransit(data.batch), el);
    // ---- UC7 Confirm receipt at the pharmacy
    case "at-retailer":
      return runTx(`Confirm receipt of ${data.batch}`, (c) => c.updateStatusAtRetailer(data.batch), el);
    // ---- UC1 Revoke one role / remove a wallet / recover stranded batches / admin handover
    case "revoke-role":
      return revokeRole(data.role, data.address, el);
    case "remove-wallet":
      return removeWallet(data.address, el);
    case "reassign":
      return reassignCustody(data.batch, el);
    case "cancel-admin-transfer":
      return runTx("Cancel admin nomination", (c) => c.cancelAdminTransfer(), el);
    case "accept-admin":
      return runTx("Accept the System Admin role", (c) => c.acceptAdmin(), el);
  }
}

// ---- UC1 role revocation helpers ---------------------------------------------------------

const sameAddr = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Lists batches that would be left without a valid holder if `address` lost `roles`. */
function strandedBy(address, roles) {
  return state.data.batchesHeldBy(address).filter((b) => roles.includes(custodyRole(b.status)));
}

function strandWarning(batches) {
  if (!batches.length) return "";
  const ids = batches.slice(0, 5).map((b) => b.batchId).join(", ") + (batches.length > 5 ? ", …" : "");
  return (
    `\n\nThis wallet still holds ${batches.length} batch${batches.length === 1 ? "" : "es"} (${ids}). ` +
    'Nobody can move them on until you reassign them under "Batches needing a new holder".'
  );
}

async function revokeRole(roleKey, address, button) {
  const role = ROLES[roleKey];
  if (!role?.revoke) return;
  const extra = roleKey === "authority" ? "\n\nCertificates this wallet already issued stay valid; it just cannot certify any more." : "";
  const ok = window.confirm(`Revoke the ${role.label} role from ${address}?${extra}${strandWarning(strandedBy(address, [roleKey]))}`);
  if (!ok) return;
  await runTx(`Revoke ${role.label}`, (c) => c[role.revoke](address), button);
}

async function removeWallet(address, button) {
  const roles = state.data.rolesOf(address).filter((k) => STAKEHOLDER_ROLES.includes(k));
  const labels = roles.map((k) => ROLES[k].label).join(", ");
  const ok = window.confirm(
    `Remove ${address} from the system?\n\nThis revokes every role it holds: ${labels}.` +
      (roles.includes("authority") ? " Certificates it already issued stay valid." : "") +
      strandWarning(strandedBy(address, roles)),
  );
  if (!ok) return;
  await runTx("Remove stakeholder wallet", (c) => c.removeStakeholder(address), button);
}

async function reassignCustody(batchId, button) {
  const select = button.closest("tr")?.querySelector("select");
  const to = select?.value;
  if (!to || !ethers.isAddress(to)) return formError("Choose the new holder first.");
  await runTx(`Reassign ${batchId}`, (c) => c.reassignCustody(batchId, to), button);
}

function showTab(tab) {
  state.tab = tab;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  $$(".panel").forEach((p) => (p.hidden = p.dataset.panel !== tab));
  history.replaceState(null, "", `#${tab}`);
}

// =======================================================================================
// Rendering
// =======================================================================================

function renderAll() {
  renderHeader();
  renderBanners();
  renderAccount();
  renderTabs();
  if (!state.data || state.problem?.fatal) return;
  renderGuards();
  renderOverview();
  renderAdmin();
  renderProducer();
  renderAuthority();
  renderDistributor();
  renderRetailer();
  $$("form [type=submit]").forEach((b) => {
    if (!b.dataset.label) b.disabled = !canSend();
  });
  $("#lookupForm [type=submit]").disabled = !!state.problem;
}

function renderHeader() {
  const pill = $("#networkPill");
  const btn = $("#connectBtn");
  if (!state.deployments) {
    pill.className = "net-pill net-bad";
    pill.innerHTML = '<span class="dot"></span><span>No deployment</span>';
  } else if (state.account && !walletOnDeployedChain()) {
    pill.className = "net-pill net-bad";
    pill.innerHTML = '<span class="dot"></span><span>Wrong network</span>';
  } else if (state.problem) {
    pill.className = "net-pill net-bad";
    pill.innerHTML = `<span class="dot"></span><span>${esc(networkInfo(state.chainId).shortName)} · offline</span>`;
  } else if (state.account) {
    pill.className = "net-pill net-ok";
    pill.innerHTML = `<span class="dot"></span><span>${esc(networkInfo(state.chainId).shortName)} · ${state.chainId}</span>`;
  } else {
    pill.className = "net-pill";
    pill.innerHTML = `<span class="dot"></span><span>${esc(networkInfo(state.chainId).shortName)} · read-only</span>`;
  }
  if (btn.dataset.label) return; // busy
  if (!wallet.available) btn.innerHTML = `${icon("wallet")}Install MetaMask`;
  else if (state.account) btn.innerHTML = `${icon("wallet")}${esc(shortAddr(state.account))}`;
  else btn.innerHTML = `${icon("wallet")}Connect MetaMask`;
  btn.title = state.account ? "Click to copy your address" : "";
}

function renderBanners() {
  const out = [];
  if (state.problem) {
    out.push(`<div class="banner banner-bad">${icon("alert")}<div><strong>${state.problem.fatal ? "Setup needed" : "Blockchain unavailable"}</strong><p>${esc(state.problem.message)}</p></div>
      ${state.problem.fatal ? "" : '<button class="btn btn-sm btn-secondary" data-action="retry">Retry</button>'}</div>`);
  }
  if (state.deployments && state.account && !walletOnDeployedChain()) {
    const names = Object.keys(state.deployments).map((id) => networkInfo(id).name).join(" or ");
    out.push(`<div class="banner banner-bad">${icon("alert")}<div><strong>MetaMask is on the wrong network</strong>
      <p>Your wallet is on ${esc(networkInfo(state.walletChainId).name)}. This dApp is deployed on ${esc(names)}. You can browse, but you cannot send transactions until you switch.</p></div>
      <div class="banner-actions">${Object.keys(state.deployments)
        .map((id) => `<button class="btn btn-sm btn-primary" data-action="switch" data-chain="${id}">Switch to ${esc(networkInfo(id).shortName)}</button>`)
        .join("")}</div></div>`);
  }
  if (state.data?.legacy && !state.problem) {
    out.push(`<div class="banner banner-info">${icon("info")}<div><strong>Older contract version on ${esc(networkInfo(state.chainId).name)}</strong>
      <p>The contract at this address was deployed before role revocation and admin handover were added, so those buttons will be rejected. Deploy the new version (npm run ${state.chainId === 31337 ? "deploy:local" : "deploy:sepolia"}) to use them.</p></div></div>`);
  }
  if (state.roles?.pendingAdmin && walletOnDeployedChain() && !state.problem) {
    out.push(`<div class="banner banner-info">${icon("key")}<div><strong>You have been nominated as System Admin</strong>
      <p>${esc(shortAddr(state.data.admin))} wants to hand the System Admin role to this wallet. Accept to take over; the current admin then loses admin access.</p></div>
      <button class="btn btn-sm btn-primary" data-action="accept-admin">Accept admin role</button></div>`);
  }
  if (state.deployments && !wallet.available) {
    out.push(`<div class="banner banner-info">${icon("info")}<div><strong>MetaMask not detected — read-only mode</strong>
      <p>You can browse every batch. To act as a stakeholder, install the MetaMask extension and reload this page.</p></div>
      <a class="btn btn-sm btn-secondary" href="https://metamask.io/download/" target="_blank" rel="noopener">Get MetaMask</a></div>`);
  }
  $("#banners").innerHTML = out.join("");
}

function renderAccount() {
  const card = $("#accountCard");
  if (!state.account || !state.data) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const r = state.roles ?? {};
  const held = Object.keys(ROLES).filter((k) => r[k]);
  const bal = state.balance != null ? `${Number(ethers.formatEther(state.balance)).toFixed(4)} ${esc(networkInfo(state.chainId).currency?.symbol ?? "ETH")}` : "—";
  card.innerHTML = `
    <div class="acct-main">
      <span class="avatar">${icon("user")}</span>
      <div>
        <div class="muted small">Connected wallet</div>
        <div class="acct-addr"><code>${esc(state.account)}</code>
          <button class="icon-btn" data-action="copy" data-value="${esc(state.account)}" title="Copy">${icon("copy")}</button></div>
      </div>
    </div>
    <div><div class="muted small">Balance</div><strong>${bal}</strong></div>
    <div>
      <div class="muted small">Registered roles</div>
      <div class="role-list">${
        held.length
          ? held.map((k) => `<button class="role-tag role-${k}" data-action="tab" data-tab="${k}">${esc(ROLES[k].label)}</button>`).join("")
          : '<span class="muted">None — this wallet is a regular user</span>'
      }</div>
    </div>
    <p class="hint acct-hint">Switch accounts in MetaMask to act as another stakeholder — the dashboard follows automatically.</p>`;
}

function renderTabs() {
  const r = state.roles ?? {};
  $$(".tab").forEach((t) => {
    const k = t.dataset.tab;
    t.classList.toggle("has-role", !!r[k]);
    t.querySelector(".tab-dot")?.remove();
    if (r[k]) t.insertAdjacentHTML("beforeend", '<span class="tab-dot" title="You hold this role"></span>');
  });
}

function renderGuards() {
  $$("[data-guard]").forEach((el) => {
    const key = el.dataset.guard;
    const label = ROLES[key].label;
    let html = "";
    if (!wallet.available) {
      html = `<div class="notice notice-info">${icon("info")}<span>Install MetaMask to perform ${esc(label)} actions. Data below is read-only.</span></div>`;
    } else if (!state.account) {
      html = `<div class="notice notice-info">${icon("wallet")}<span>Connect a ${esc(label)} wallet to perform these actions.</span>
        <button class="btn btn-sm btn-primary" data-action="connect">Connect MetaMask</button></div>`;
    } else if (!walletOnDeployedChain()) {
      html = `<div class="notice notice-bad">${icon("alert")}<span>Switch MetaMask to the right network to send transactions.</span></div>`;
    } else if (!state.roles?.[key]) {
      html = `<div class="notice notice-warn">${icon("lock")}<span><strong>${esc(shortAddr(state.account))} is not registered as ${esc(label)}.</strong>
        The smart contract will reject these actions (try it to see on-chain access control). Ask the System Admin to register this address.</span></div>`;
    } else {
      html = `<div class="notice notice-ok">${icon("check")}<span>You are acting as <strong>${esc(label)}</strong>.</span></div>`;
    }
    el.innerHTML = html;
  });
}

// ---- small building blocks --------------------------------------------------------------

function table(headers, rows, empty) {
  if (!rows.length) return `<div class="empty">${empty}</div>`;
  return `<div class="table-wrap"><table>
    <thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
}

const batchCell = (b) =>
  `<div class="batch-cell"><strong>${esc(b.batchId)}</strong><span class="muted small">${esc(b.productName)}</span></div>`;

const trackBtn = (b) =>
  `<a class="btn btn-sm btn-secondary" href="${esc(verifyUrl(b.batchId, state.chainId))}" target="_blank" rel="noopener">Track ${icon("external")}</a>`;

const actionBtn = (action, b, label, cls = "btn-primary") =>
  `<button class="btn btn-sm ${cls}" data-action="${action}" data-batch="${esc(b.batchId)}" ${canSend() ? "" : "disabled"}>${label}</button>`;

const datesCell = (b) =>
  `<div class="small">Mfg ${fmtDate(b.manufacturingDate)}<br/>Exp ${fmtDate(b.expiryDate)}${isExpired(b.expiryDate) ? ' <span class="chip chip-bad">Expired</span>' : ""}</div>`;

function fillDatalist(id, batches) {
  $(`#${id}`).innerHTML = batches.map((b) => `<option value="${esc(b.batchId)}">${esc(b.productName)}</option>`).join("");
}

function fillRoleSelects() {
  $$("select[data-role-select]").forEach((sel) => {
    const role = sel.dataset.roleSelect;
    const prev = sel.value;
    const addrs = state.data.addressesWithRole(role);
    sel.innerHTML =
      (addrs.length
        ? addrs.map((a) => `<option value="${a}">${esc(ROLES[role].short)} · ${esc(shortAddr(a))}${isMe(a) ? " (you)" : ""}</option>`).join("")
        : `<option value="" disabled selected>No registered ${esc(ROLES[role].short)} yet</option>`) +
      '<option value="__custom">Other address…</option>';
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
    sel.form.customRecipient.hidden = sel.value !== "__custom";
  });
}

function suggestBatchId() {
  const year = new Date().getFullYear();
  const nums = state.data
    .batchIds()
    .map((id) => id.match(new RegExp(`^OMG-${year}-(\\d+)$`)))
    .filter(Boolean)
    .map((m) => Number(m[1]));
  return `OMG-${year}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, "0")}`;
}

// ---- Overview ---------------------------------------------------------------------------

function renderOverview() {
  const batches = state.data.batchList();
  const count = (fn) => batches.filter(fn).length;
  const stats = [
    { label: "Total batches", value: batches.length, ic: "box" },
    { label: "Awaiting certification", value: count((b) => b.status === 0), ic: "clock" },
    { label: "In distribution", value: count((b) => b.status >= 2 && b.status <= 4), ic: "truck" },
    { label: "At retailers", value: count((b) => b.status === 5), ic: "store" },
  ];
  $("#stats").innerHTML = stats
    .map((s) => `<div class="stat card"><span class="stat-icon">${icon(s.ic)}</span><div><div class="stat-value">${s.value}</div><div class="muted small">${s.label}</div></div></div>`)
    .join("");

  $("#allBatches").innerHTML = table(
    ["Batch", "Status", "Halal", "Current holder", "Created", ""],
    [...batches].reverse().map((b) => [batchCell(b), statusChip(b.status), halalChip(b.isCertified), addressHtml(b.currentOwner, ctx()), `<span class="small">${fmtTime(b.createdAt)}</span>`, trackBtn(b)]),
    "No batches yet. A Producer creates the first one in the Producer tab.",
  );

  const recent = state.data.events.slice(-8).reverse();
  $("#recentActivity").innerHTML = recent.length
    ? `<ul class="activity">${recent.map((ev) => `<li>${activityLine(ev)}</li>`).join("")}</ul>`
    : '<div class="empty">No activity yet.</div>';

  const d = state.deployment;
  const url = addressUrl(state.chainId, d.address);
  $("#contractInfo").innerHTML = `
    <dt>Network</dt><dd>${esc(networkInfo(state.chainId).name)} <span class="muted">(chain ${state.chainId})</span></dd>
    <dt>Address</dt><dd><code class="break">${esc(d.address)}</code> <button class="icon-btn" data-action="copy" data-value="${esc(d.address)}" title="Copy">${icon("copy")}</button>${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">Etherscan ${icon("external")}</a>` : ""}</dd>
    <dt>System Admin</dt><dd>${addressHtml(state.data.admin, ctx(), { showRoles: false })}</dd>
    <dt>Deployed in block</dt><dd>#${d.deployBlock}</dd>
    <dt>Events read</dt><dd>${state.data.events.length} (up to block #${state.data.latestBlock})</dd>`;
}

function activityLine(ev) {
  const c = ctx();
  const who = addressHtml(ev.actor ?? ev.account, c);
  const when = ev.timestamp ? fmtTime(ev.timestamp) : `Block #${ev.blockNumber}`;
  const id = ev.batchId ? `<strong>${esc(ev.batchId)}</strong>` : "";
  let text;
  switch (ev.name) {
    case "RoleAssigned":
      text = `Role <strong>${esc(ev.role)}</strong> assigned to ${who}`;
      break;
    case "RoleRevoked":
      text = `Role <strong>${esc(ev.role)}</strong> revoked from ${who}`;
      break;
    case "AdminTransferStarted":
      text = `${addressHtml(ev.account, c, { showRoles: false })} nominated as the new System Admin`;
      break;
    case "AdminTransferCancelled":
      text = `Admin nomination of ${addressHtml(ev.account, c, { showRoles: false })} cancelled`;
      break;
    case "AdminTransferred":
      text = /^0x0{40}$/i.test(ev.actor)
        ? `Contract deployed; ${addressHtml(ev.account, c, { showRoles: false })} is the System Admin`
        : `${addressHtml(ev.account, c, { showRoles: false })} is now the System Admin`;
      break;
    case "CustodyReassigned":
      text = `${id} custody reassigned ${addressHtml(ev.from, c)} → ${addressHtml(ev.to, c)} by the System Admin`;
      break;
    case "BatchCreated":
      text = `${id} created by ${who}`;
      break;
    case "BatchCertified":
      text = `${id} certified Halal by ${who}`;
      break;
    case "BatchTransferred":
      text = `${id} transferred ${who} → ${addressHtml(ev.to, c)}`;
      break;
    case "StatusUpdated":
      text = `${id} is now <strong>${esc(STATUS[ev.newStatus]?.label)}</strong>`;
      break;
    default:
      text = esc(ev.name);
  }
  return `<span class="act-text">${text}</span><span class="act-time">${when} · ${txLinkHtml(state.chainId, ev.txHash, "tx")}</span>`;
}

// ---- Admin ------------------------------------------------------------------------------

function renderAdmin() {
  const dis = canSend() ? "" : "disabled";

  // ---- current stakeholders, with revoke (x) per role and "Remove wallet" per address
  const people = state.data.stakeholderAddresses();
  $("#stakeholderTable").innerHTML = table(
    ["Address", "Roles", "Holding", ""],
    people.map((addr) => {
      const roles = state.data.rolesOf(addr).filter((k) => STAKEHOLDER_ROLES.includes(k));
      const holding = state.data.batchesHeldBy(addr).length;
      return [
        addressHtml(addr, ctx(), { showRoles: false }),
        `<div class="role-chips">${roles
          .map(
            (k) => `<span class="role-chip"><span class="role-tag role-${k}">${esc(ROLES[k].label)}</span>
              <button class="icon-btn" data-action="revoke-role" data-role="${k}" data-address="${esc(addr)}" title="Revoke ${esc(ROLES[k].label)} role" aria-label="Revoke ${esc(ROLES[k].label)} role" ${dis}>${icon("x")}</button></span>`,
          )
          .join("")}</div>`,
        holding ? `<span class="small">${holding} batch${holding === 1 ? "" : "es"}</span>` : '<span class="muted small">—</span>',
        `<button class="btn btn-sm btn-danger" data-action="remove-wallet" data-address="${esc(addr)}" ${dis}>${icon("trash")}Remove wallet</button>`,
      ];
    }),
    "No stakeholders registered yet.",
  );

  // ---- batches whose holder lost its role: the admin reassigns them
  const stranded = state.data.strandedBatches();
  $("#strandedBatches").innerHTML = table(
    ["Batch", "Status", "Stuck with", "New holder"],
    stranded.map((b) => {
      const role = custodyRole(b.status);
      const options = state.data.addressesWithRole(role);
      const control = options.length
        ? `<div class="reassign-cell"><select class="cell-select" aria-label="New ${esc(ROLES[role].short)} for ${esc(b.batchId)}">${options
            .map((a) => `<option value="${a}">${esc(ROLES[role].short)} · ${esc(shortAddr(a))}${isMe(a) ? " (you)" : ""}</option>`)
            .join("")}</select>${actionBtn("reassign", b, `${icon("handoff")}Reassign`)}</div>`
        : `<span class="muted small">Register a ${esc(ROLES[role].label)} first.</span>`;
      return [batchCell(b), statusChip(b.status), addressHtml(b.currentOwner, ctx()), control];
    }),
    "Every batch is held by a wallet with the right role. Nothing to recover.",
  );

  // ---- admin handover status
  const pending = state.data.pendingAdmin;
  $("#adminTransferStatus").innerHTML = `<dl class="kv">
      <dt>Current admin</dt><dd>${addressHtml(state.data.admin, ctx(), { showRoles: false })}</dd>
      <dt>Nominated</dt><dd>${
        pending
          ? `<div class="pending-admin">${addressHtml(pending, ctx(), { showRoles: false })}<span class="muted small">Waiting for this wallet to accept.</span>
              <span>${isMe(pending) ? `<button type="button" class="btn btn-sm btn-primary" data-action="accept-admin" ${dis}>Accept admin role</button>` : ""}
              <button type="button" class="btn btn-sm btn-secondary" data-action="cancel-admin-transfer" ${dis}>Cancel nomination</button></span></div>`
          : '<span class="muted">Nobody</span>'
      }</dd>
    </dl>`;

  // ---- full audit trail of role and admin changes
  const history = state.data.roleEvents().slice().reverse();
  $("#roleHistory").innerHTML = table(
    ["Change", "Address", "Block"],
    history.map((ev) => [roleChangeLabel(ev), addressHtml(ev.account, ctx(), { showRoles: false }), `#${ev.blockNumber}<br/>${txLinkHtml(state.chainId, ev.txHash)}`]),
    "No role changes yet.",
  );
}

function roleChangeLabel(ev) {
  const tag = (text, key = "") => `<span class="role-tag role-${key}">${esc(text)}</span>`;
  const roleTag = () => tag(ROLES[ROLE_BY_EVENT[ev.role]]?.short ?? ev.role, ROLE_BY_EVENT[ev.role]);
  switch (ev.name) {
    case "RoleAssigned":
      return `Assigned ${roleTag()}`;
    case "RoleRevoked":
      return `<span class="chip chip-bad">Revoked</span> ${roleTag()}`;
    case "AdminTransferStarted":
      return `Nominated as ${tag("Admin", "admin")}`;
    case "AdminTransferCancelled":
      return `Nomination cancelled`;
    case "AdminTransferred":
      return `Became ${tag("Admin", "admin")}`;
    default:
      return esc(ev.name);
  }
}

// ---- Producer ---------------------------------------------------------------------------

function renderProducer() {
  const form = $("#createForm");
  if (!form.batchId.value && document.activeElement !== form.batchId) form.batchId.value = suggestBatchId();
  if (!form.mfgDate.value) form.mfgDate.value = new Date().toISOString().slice(0, 10);
  if (!form.expDate.value) {
    const exp = new Date();
    exp.setFullYear(exp.getFullYear() + 2);
    form.expDate.value = exp.toISOString().slice(0, 10);
  }

  // Batches this wallet produced, plus any the admin reassigned to it from a removed Producer
  const mine = state.data
    .batchList()
    .filter((b) => isMe(b.producer) || (b.status <= 1 && isMe(b.currentOwner)))
    .reverse();
  fillDatalist("producerReadyList", mine.filter((b) => b.status === 1 && isMe(b.currentOwner)));
  fillRoleSelects();

  const rows = mine.map((b) => {
    let action;
    if (b.status === 0) action = `<span class="muted small">${icon("clock")} Waiting for JAKIM</span>`;
    else if (b.status === 1 && isMe(b.currentOwner)) action = actionBtn("prefill-distributor", b, "Transfer…");
    else action = trackBtn(b);
    return [batchCell(b), statusChip(b.status), halalChip(b.isCertified), addressHtml(b.currentOwner, ctx()), action];
  });
  $("#producerBatches").innerHTML = table(
    ["Batch", "Status", "Halal", "Current holder", "Action"],
    rows,
    state.account ? "This wallet has not produced any batches yet." : "Connect a Producer wallet to see its batches.",
  );
}

// ---- Halal Authority ----------------------------------------------------------------------

function renderAuthority() {
  const pending = state.data.batchList().filter((b) => b.status === 0);
  fillDatalist("pendingList", pending);
  $("#pendingCert").innerHTML = pending.length
    ? `<ul class="queue">${pending
        .map(
          (b) => `<li>
          ${batchCell(b)}
          <div class="queue-meta">${datesCell(b)}<div class="small">by ${addressHtml(b.producer, ctx(), { showRoles: false })}</div></div>
          ${actionBtn("prefill-certify", b, `${icon("shield")}Certify…`)}
        </li>`,
        )
        .join("")}</ul>`
    : '<div class="empty">Nothing waiting — every batch has been certified.</div>';

  const mine = state.data.batchList().filter((b) => isMe(b.certifiedBy)).reverse();
  $("#certifiedByMe").innerHTML = table(
    ["Batch", "Certificate", "Status", ""],
    mine.map((b) => {
      const { ref, cid } = parseCertRef(b.halalCertRef);
      return [
        batchCell(b),
        `<code>${esc(ref)}</code>${cid ? `<br/><a class="small" href="${esc(ipfsUrl(cid))}" target="_blank" rel="noopener">${icon("file")}IPFS document</a>` : ""}`,
        statusChip(b.status),
        trackBtn(b),
      ];
    }),
    state.account ? "This wallet has not certified any batches yet." : "Connect a Halal Authority wallet to see its certifications.",
  );
}

// ---- Distributor --------------------------------------------------------------------------

function renderDistributor() {
  const held = state.data.batchList().filter((b) => isMe(b.currentOwner) && (b.status === 2 || b.status === 3));
  fillDatalist("inTransitList", held.filter((b) => b.status === 3));
  const delivered = state.data.events
    .filter((e) => e.name === "BatchTransferred" && e.newStatus === 4 && isMe(e.actor))
    .map((e) => state.data.batches.get(e.batchId))
    .filter(Boolean);

  const rows = held.map((b) => [
    batchCell(b),
    statusChip(b.status),
    addressHtml(b.producer, ctx()),
    b.status === 2 ? actionBtn("in-transit", b, `${icon("truck")}Mark In Transit`) : actionBtn("prefill-retailer", b, "Deliver…"),
  ]);
  $("#distributorBatches").innerHTML =
    table(["Batch", "Status", "Producer", "Action"], rows, state.account ? "No batches in this wallet's custody." : "Connect a Distributor wallet to see its shipments.") +
    (delivered.length
      ? `<h3>Delivered by you</h3>${table(["Batch", "Status", "Retailer", ""], delivered.map((b) => [batchCell(b), statusChip(b.status), addressHtml(b.currentOwner, ctx()), trackBtn(b)]), "")}`
      : "");
}

// ---- Retailer -----------------------------------------------------------------------------

function renderRetailer() {
  const mine = state.data.batchList().filter((b) => isMe(b.currentOwner));
  const incoming = mine.filter((b) => b.status === 4);
  const shelf = mine.filter((b) => b.status === 5);
  $("#retailerIncoming").innerHTML = table(
    ["Batch", "Status", "Halal", "Expiry", "Action"],
    incoming.map((b) => [batchCell(b), statusChip(b.status), halalChip(b.isCertified), datesCell(b), actionBtn("at-retailer", b, `${icon("check")}Confirm receipt`)]),
    state.account ? "No deliveries waiting for confirmation." : "Connect a Retailer wallet to see its deliveries.",
  );
  $("#retailerShelf").innerHTML = table(
    ["Batch", "Certificate", "Expiry", ""],
    shelf.map((b) => [
      batchCell(b),
      `<code>${esc(parseCertRef(b.halalCertRef).ref)}</code>`,
      datesCell(b),
      `<a class="btn btn-sm btn-primary" href="${esc(verifyUrl(b.batchId, state.chainId))}#label" target="_blank" rel="noopener">${icon("qr")}QR label</a>`,
    ]),
    "No batches on your shelves yet.",
  );
}

boot();
