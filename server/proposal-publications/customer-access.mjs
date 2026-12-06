import { timingSafeEqual } from "node:crypto";
import { digest, validatePublication } from "./protocol.mjs";

export const LOCKED_MESSAGE = "口令有误或访问已截止，请向厂家核对。";
export class CustomerAccessError extends Error {
  constructor(message = LOCKED_MESSAGE, status = 403, code = "PROPOSAL_LOCKED") {
    super(message); this.status = status; this.code = code;
  }
}
const unavailable = () => new CustomerAccessError("暂时无法核验方案，请稍后重新输入口令。", 503, "PROPOSAL_UNAVAILABLE");
export function normalizePasscode(value) {
  if (typeof value !== "string" || value.length > 64) return null;
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJ-NP-Z2-9]{16}$/.test(code) ? code : null;
}
export const passcodeLookup = code => digest(["proposal-code:v1", code]).then(hash => "proposal-code:v1:" + hash);
const equalHash = (left, right) => /^[a-f0-9]{64}$/.test(left ?? "") && /^[a-f0-9]{64}$/.test(right ?? "")
  && timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));

// Every view/export is checked against the latest persisted publication. No session grants
// or passcodes are stored by this read path, and no verifier leaves the server.
export async function readCustomerPublication(db, { passcode, key }, now = Date.now) {
  const code = normalizePasscode(passcode);
  if (!code || (key !== undefined && !/^[a-f0-9]{32}$/.test(key))) throw new CustomerAccessError();
  const lookup = await passcodeLookup(code);
  for (let retry = 0; retry < 3; retry++) {
    const row = key
      ? db.prepare("SELECT * FROM publications WHERE id=?").get(key)
      : db.prepare("SELECT p.* FROM publications p JOIN credential_lookup c ON c.proposal_id=p.id WHERE c.lookup=?").get(lookup);
    if (!row) throw new CustomerAccessError();
    let publication;
    try {
      publication = JSON.parse(row.payload);
      if (!equalHash(await digest(publication), row.digest)) throw unavailable();
      // Defense for historic records: a hidden-price publication can never disclose
      // leftover prices, even if older producers retained them in the frozen result.
      if (publication.showItemPrices !== true && Array.isArray(publication.proposal?.groups)) {
        for (const group of publication.proposal.groups) delete group.itemPrices;
      }
      validatePublication(publication);
      if (publication.id !== row.id || publication.proposal.number !== row.number || publication.revision !== row.revision) throw unavailable();
    } catch { throw unavailable(); }
    const candidateHash = await digest([publication.id, code]);
    // An authenticated push may have landed while hashes were being calculated.
    const latest = db.prepare("SELECT revision,digest FROM publications WHERE id=?").get(row.id);
    if (!latest || latest.revision !== row.revision || latest.digest !== row.digest) continue;
    const index = db.prepare("SELECT proposal_id FROM credential_lookup WHERE lookup=?").get(lookup);
    if (publication.verifier.lookup !== lookup || index?.proposal_id !== row.id || !equalHash(candidateHash, publication.verifier.hash)
      || publication.revokedAt || now() > Date.parse(publication.accessThrough + "T23:59:59.999+08:00")) throw new CustomerAccessError();
    return { proposal: publication.proposal, expired: now() > Date.parse(publication.proposal.validThrough + "T23:59:59.999+08:00"), publicationRevision: row.revision };
  }
  throw unavailable();
}
