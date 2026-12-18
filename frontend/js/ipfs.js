/**
 * BONUS FEATURE - off-chain certificate storage on IPFS (via Pinata).
 *
 * The scanned JAKIM certificate (PDF/image) is uploaded to IPFS. IPFS returns a CID,
 * which is a hash of the file's content: change one byte of the file and the CID changes.
 * The CID is stored on-chain together with the certificate reference, so anyone can
 * prove that the document they are looking at is exactly the one JAKIM certified.
 *
 * The contract is unchanged: the CID is appended to `halalCertRef` as
 *   "JAKIM-MS1500-2026-0881 | ipfs://<CID>"
 *
 * The Pinata JWT is entered by the Halal Authority in the browser and kept in
 * localStorage on that computer only - it is never written into the source code.
 */
import { APP_CONFIG } from "./config.js";

const JWT_KEY = "halal-dapp.pinataJwt";
const PINATA_UPLOAD_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS";

export const pinataJwt = {
  get: () => localStorage.getItem(JWT_KEY) ?? "",
  set: (jwt) => (jwt ? localStorage.setItem(JWT_KEY, jwt.trim()) : localStorage.removeItem(JWT_KEY)),
};

/** Uploads a file to IPFS through Pinata and returns its CID. */
export async function uploadToIpfs(file, { jwt, name }) {
  if (!jwt) throw new Error("Add your Pinata JWT first (it is saved in this browser only).");
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("pinataMetadata", JSON.stringify({ name: name ?? file.name }));
  form.append("pinataOptions", JSON.stringify({ cidVersion: 1 }));

  let res;
  try {
    res = await fetch(PINATA_UPLOAD_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}` },
      body: form,
    });
  } catch {
    throw new Error("Could not reach Pinata. Check your internet connection.");
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error("Pinata rejected the JWT. Create a new API key with 'pinFileToIPFS' permission.");
  }
  if (!res.ok) throw new Error(`IPFS upload failed (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return json.IpfsHash;
}

const CID_RE = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})$/;
export const isCid = (s) => CID_RE.test(String(s).trim());

/** "JAKIM-..." + CID  ->  "JAKIM-... | ipfs://CID" (the string stored on-chain). */
export function composeCertRef(ref, cid) {
  return cid ? `${ref.trim()} | ipfs://${cid.trim()}` : ref.trim();
}

/** Inverse of composeCertRef: splits the on-chain string into reference + CID. */
export function parseCertRef(onChain) {
  const m = String(onChain ?? "").match(/^(.*?)\s*\|\s*ipfs:\/\/(\S+)\s*$/);
  return m ? { ref: m[1], cid: m[2] } : { ref: onChain ?? "", cid: null };
}

export const ipfsUrl = (cid) => `${APP_CONFIG.ipfsGateway}${cid}`;
