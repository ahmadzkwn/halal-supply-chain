/**
 * Consumer verification portal (verify.html) - UC8.
 * Read-only: uses a public RPC, so consumers need no wallet. Opened directly by the QR code:
 *   verify.html?batch=OMG-2026-001&chain=11155111
 */
import { APP_CONFIG } from "./config.js";
import {
  STATUS,
  SupplyChainData,
  addressUrl,
  assertContractReachable,
  certifierStatus,
  explainError,
  fetchBatch,
  loadContractInfo,
  makeReadProvider,
  networkInfo,
  pickChainId,
} from "./chain.js";
import { ipfsUrl, parseCertRef } from "./ipfs.js";
import {
  $,
  addressHtml,
  copyText,
  drawQr,
  esc,
  fmtDate,
  fmtTime,
  icon,
  isExpired,
  setBusy,
  statusChip,
  stepperHtml,
  timelineHtml,
  verifyUrl,
} from "./ui.js";

const state = { data: null, chainId: null, deployment: null, current: null };
const ctx = () => ({ data: state.data, chainId: state.chainId });

function bind() {
  $("#searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    verify($("#batchInput").value);
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const { action } = el.dataset;
    if (action === "verify") {
      $("#batchInput").value = el.dataset.batch;
      verify(el.dataset.batch);
    } else if (action === "retry") {
      load();
    } else if (action === "download") {
      downloadQr();
    } else if (action === "print") {
      printLabel();
    } else if (action === "copy") {
      copyText(el.dataset.value);
    }
  });
}

async function load() {
  const params = new URLSearchParams(location.search);
  let info;
  try {
    info = await loadContractInfo();
  } catch (err) {
    return showBanner("Setup needed", err.message, false);
  }
  const chainId = pickChainId(info.deployments, params.get("chain") ? Number(params.get("chain")) : APP_CONFIG.defaultChainId);
  state.chainId = chainId;
  state.deployment = info.deployments[chainId];
  const net = networkInfo(chainId);
  $("#networkPill").className = "net-pill";
  $("#networkPill").innerHTML = `<span class="dot"></span><span>${esc(net.shortName)} · read-only</span>`;

  try {
    state.data = new SupplyChainData({ abi: info.abi, deployment: state.deployment, chainId, provider: makeReadProvider(chainId) });
    await assertContractReachable(state.data.provider, state.deployment, chainId);
    await state.data.refresh();
    $("#banners").innerHTML = "";
    $("#networkPill").className = "net-pill net-ok";
  } catch (err) {
    console.error(err);
    $("#networkPill").className = "net-pill net-bad";
    return showBanner("Blockchain unavailable", err.kind ? err.message : explainError(err).message, true);
  }

  renderRecent();
  renderProof();
  const batch = params.get("batch");
  if (batch) {
    $("#batchInput").value = batch;
    await verify(batch);
  }
}

function showBanner(title, message, retry) {
  $("#banners").innerHTML = `<div class="banner banner-bad">${icon("alert")}<div><strong>${esc(title)}</strong><p>${esc(message)}</p></div>
    ${retry ? '<button class="btn btn-sm btn-secondary" data-action="retry">Retry</button>' : ""}</div>`;
}

function renderRecent() {
  const ids = state.data.batchIds().slice(-5).reverse();
  $("#recentBatches").innerHTML = ids.length
    ? `<span class="muted small">Recently registered:</span> ${ids.map((id) => `<button class="chip chip-link" data-action="verify" data-batch="${esc(id)}">${esc(id)}</button>`).join("")}`
    : "";
}

function renderProof() {
  const url = addressUrl(state.chainId, state.deployment.address);
  const net = networkInfo(state.chainId);
  $("#proof").innerHTML = `${icon("link")} Read directly from smart contract <code>${esc(state.deployment.address)}</code> on ${esc(net.name)}, block #${state.data.latestBlock}.${
    url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">View on Etherscan ${icon("external")}</a>` : ""
  }`;
}

async function verify(input) {
  const query = String(input ?? "").trim();
  if (!query || !state.data) return;
  const btn = $("#searchForm [type=submit]");
  setBusy(btn, true, "Checking…");
  try {
    await state.data.refresh(); // pick up anything new since the page loaded
    // Batch IDs are case-sensitive on-chain; accept "omg-2026-001" too
    const id = state.data.batches.has(query)
      ? query
      : (state.data.batchIds().find((x) => x.toLowerCase() === query.toLowerCase()) ?? query);
    const batch = state.data.batches.get(id) ?? (await fetchBatch(state.data.contract, id));

    const url = new URL(location.href);
    url.search = new URLSearchParams({ batch: id, chain: String(state.chainId) }).toString();
    history.replaceState(null, "", url.pathname + url.search + location.hash);

    if (!batch) {
      state.current = null;
      renderNotFound(query);
    } else {
      const certifier = batch.isCertified ? await certifierStatus(state.data.contract, batch.certifiedBy) : null;
      state.current = batch;
      renderBatch(batch, certifier);
    }
    renderProof();
  } catch (err) {
    console.error(err);
    const ex = explainError(err);
    $("#result").innerHTML = `<div class="banner banner-bad">${icon("alert")}<div><strong>${esc(ex.title)}</strong><p>${esc(ex.message)}</p></div></div>`;
  } finally {
    setBusy(btn, false);
  }
}

function renderNotFound(query) {
  $("#result").innerHTML = `
    <div class="verdict verdict-bad">
      <span class="verdict-icon">${icon("x")}</span>
      <div>
        <div class="verdict-kicker">Not found</div>
        <h2>“${esc(query)}” is not on the blockchain</h2>
        <p>No registered producer has created a batch with this ID. Check the number on the packaging. If it is correct, the product may be counterfeit, so do not rely on any halal claim on its label.</p>
      </div>
    </div>`;
}

/**
 * Was the certificate issued by a recognised Halal Authority?
 *  - "current": the certifying wallet is still a registered Halal Authority.
 *  - "retired": its role was revoked AFTER it certified this batch. The contract only lets
 *    registered authorities certify, so the certificate was valid when issued and still is.
 *  - "unknown": neither (should not happen with this contract; kept as a safety net).
 */
function certifierState(certifier, certEvent) {
  if (!certifier) return "unknown";
  if (certifier.current) return "current";
  const certifiedAt = certEvent?.timestamp ?? 0;
  if (certifier.revokedAt > 0 && certifiedAt <= certifier.revokedAt) return "retired";
  return "unknown";
}

function verdictFor(b, certifier, certEvent) {
  const expired = isExpired(b.expiryDate);
  const { ref } = parseCertRef(b.halalCertRef);
  const who = certifierState(certifier, certEvent);
  const retiredNote =
    who === "retired"
      ? ` The JAKIM wallet that signed it was retired on ${esc(fmtTime(certifier.revokedAt))}, after this certificate was issued, so the certificate remains valid.`
      : "";
  if (!b.isCertified) {
    return {
      cls: "verdict-warn",
      ic: "clock",
      kicker: "Not certified",
      title: "Not Halal certified yet",
      text: "This batch is registered by its producer but JAKIM has not certified it. Do not treat it as halal until it is certified.",
    };
  }
  if (who === "unknown") {
    return {
      cls: "verdict-bad",
      ic: "alert",
      kicker: "Warning",
      title: "Certified by an unrecognised party",
      text: "The certifying address is not a registered Halal Authority in this contract.",
    };
  }
  if (expired) {
    return {
      cls: "verdict-warn",
      ic: "alert",
      kicker: "Halal certified · expired",
      title: `Halal certified, but expired on ${fmtDate(b.expiryDate)}`,
      text: `Certificate ${esc(ref)} is genuine, but this batch is past its expiry date and should not be sold.${retiredNote}`,
      rawText: true,
    };
  }
  return {
    cls: "verdict-ok",
    ic: "shield",
    kicker: "Verified on the blockchain",
    title: "Halal certified",
    text:
      who === "retired"
        ? `Certified by JAKIM while the signing wallet was a registered Halal Authority. Certificate reference <strong>${esc(ref)}</strong>.${retiredNote}`
        : `Certified by JAKIM, a registered Halal Authority. Certificate reference <strong>${esc(ref)}</strong>.`,
    rawText: true,
  };
}

function renderBatch(b, certifier) {
  const { ref, cid } = parseCertRef(b.halalCertRef);
  const history = state.data.historyOf(b.batchId);
  const certEvent = history.find((e) => e.name === "BatchCertified");
  const v = verdictFor(b, certifier, certEvent);

  $("#result").innerHTML = `
    <div class="verdict ${v.cls}">
      <span class="verdict-icon">${icon(v.ic)}</span>
      <div>
        <div class="verdict-kicker">${esc(v.kicker)}</div>
        <h2>${esc(v.title)}</h2>
        <p>${v.rawText ? v.text : esc(v.text)}</p>
      </div>
    </div>

    <div class="result-grid">
      <div class="card">
        <h3>${icon("box")} Product details</h3>
        <dl class="kv">
          <dt>Product</dt><dd><strong>${esc(b.productName)}</strong></dd>
          <dt>Batch ID</dt><dd><code>${esc(b.batchId)}</code></dd>
          <dt>Manufactured</dt><dd>${fmtDate(b.manufacturingDate)}</dd>
          <dt>Expires</dt><dd>${fmtDate(b.expiryDate)} ${isExpired(b.expiryDate) ? '<span class="chip chip-bad">Expired</span>' : '<span class="chip chip-ok">Valid</span>'}</dd>
          <dt>Status</dt><dd>${statusChip(b.status)}</dd>
          <dt>Now held by</dt><dd>${addressHtml(b.currentOwner, ctx())}</dd>
          <dt>Producer</dt><dd>${addressHtml(b.producer, ctx())}</dd>
        </dl>
        <h3>${icon("shield")} Halal certificate</h3>
        <dl class="kv">
          <dt>Reference</dt><dd>${b.isCertified ? `<code>${esc(ref)}</code>` : '<span class="muted">Not certified yet</span>'}</dd>
          <dt>Certified by</dt><dd>${b.isCertified ? addressHtml(b.certifiedBy, ctx()) : "—"}${
            certifierState(certifier, certEvent) === "retired"
              ? ` <span class="chip chip-pending" title="This wallet's Halal Authority role was revoked after it issued this certificate">Wallet retired ${esc(fmtTime(certifier.revokedAt))}</span>`
              : ""
          }</dd>
          <dt>Certified on</dt><dd>${certEvent ? fmtTime(certEvent.timestamp) : "—"}</dd>
          ${
            cid
              ? `<dt>Document</dt><dd><a class="btn btn-sm btn-secondary" href="${esc(ipfsUrl(cid))}" target="_blank" rel="noopener">${icon("file")}View certificate (IPFS)</a>
                 <div class="small muted cid">CID <code>${esc(cid)}</code></div></dd>`
              : ""
          }
        </dl>
      </div>

      <div class="card qr-card" id="label">
        <h3>${icon("qr")} Batch QR code</h3>
        <canvas id="qrCanvas" aria-label="QR code linking to this page"></canvas>
        <p class="small muted">Scan to open this verification page. Print it on the shelf label or the box.</p>
        <div class="btn-row">
          <button class="btn btn-sm btn-primary" data-action="print">${icon("print")}Print label</button>
          <button class="btn btn-sm btn-secondary" data-action="download">${icon("download")}PNG</button>
          <button class="btn btn-sm btn-secondary" data-action="copy" data-value="${esc(verifyUrl(b.batchId, state.chainId))}">${icon("copy")}Link</button>
        </div>
      </div>
    </div>

    <div class="card">
      <h3>${icon("truck")} Supply-chain journey</h3>
      ${stepperHtml(b.status)}
      <p class="muted small">${esc(STATUS[b.status].hint)}.</p>
      ${timelineHtml(history, ctx())}
    </div>`;

  drawQr($("#qrCanvas"), verifyUrl(b.batchId, state.chainId), { size: 220 });
  if (location.hash === "#label") {
    const card = $("#label");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.add("flash");
  }
}

function downloadQr() {
  if (!state.current) return;
  const canvas = drawQr(document.createElement("canvas"), verifyUrl(state.current.batchId, state.chainId), { size: 600 });
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `${state.current.batchId}-qr.png`;
  a.click();
}

function printLabel() {
  const b = state.current;
  if (!b) return;
  const img = drawQr(document.createElement("canvas"), verifyUrl(b.batchId, state.chainId), { size: 600 }).toDataURL("image/png");
  const { ref } = parseCertRef(b.halalCertRef);
  $("#printLabel").innerHTML = `
    <div class="label-box">
      <img src="${img}" alt="QR code" />
      <div>
        <div class="label-kicker">Scan to verify Halal status</div>
        <div class="label-product">${esc(b.productName)}</div>
        <div>Batch <strong>${esc(b.batchId)}</strong></div>
        <div>Exp ${fmtDate(b.expiryDate)}</div>
        ${b.isCertified ? `<div>JAKIM ref ${esc(ref)}</div>` : ""}
        <div class="label-foot">Verified on the Ethereum blockchain</div>
      </div>
    </div>`;
  window.print();
}

bind();
load();
