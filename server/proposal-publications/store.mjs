import { DatabaseSync } from "node:sqlite";
import { canonical, digest, PROTOCOL, PushError, validateEvent } from "./protocol.mjs";
import { readCustomerPublication } from "./customer-access.mjs";

export class PublicationStore {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS publications (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL,
        digest TEXT NOT NULL, payload TEXT NOT NULL, stored_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (
        event_id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL, revision INTEGER NOT NULL,
        digest TEXT NOT NULL, stored_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS credential_lookup (
        lookup TEXT PRIMARY KEY, proposal_id TEXT NOT NULL UNIQUE REFERENCES publications(id));`);
  }
  async accept(event) {
    await validateEvent(event);
    const p = event.publication, now = new Date().toISOString();
    let duplicate = false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const seen = this.db.prepare("SELECT * FROM receipts WHERE event_id=?").get(event.eventId);
      if (seen && (seen.proposal_id !== p.id || seen.revision !== p.revision || seen.digest !== event.digest)) throw new PushError("事件编号已被用于其他内容。", 409, "EVENT_CONFLICT");
      const current = this.db.prepare("SELECT * FROM publications WHERE id=?").get(p.id);
      if (current && current.number !== p.proposal.number) throw new PushError("方案标识不一致。", 409, "IDENTITY_CONFLICT");
      if (current && current.revision > p.revision) throw new PushError("官网已有更新的方案状态。", 409, "STALE_PUBLICATION");
      if (current && current.revision === p.revision && current.digest !== event.digest) throw new PushError("同一修订内容不一致。", 409, "REVISION_CONFLICT");
      duplicate = !!current && current.revision === p.revision;
      if (!duplicate) {
        this.db.prepare(`INSERT INTO publications(id,number,revision,digest,payload,stored_at) VALUES (?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,digest=excluded.digest,payload=excluded.payload,stored_at=excluded.stored_at`)
          .run(p.id, p.proposal.number, p.revision, event.digest, canonical(p), now);
        this.db.prepare("DELETE FROM credential_lookup WHERE proposal_id=?").run(p.id);
        if (!p.revokedAt) this.db.prepare("INSERT INTO credential_lookup(lookup,proposal_id) VALUES (?,?)").run(p.verifier.lookup, p.id);
      }
      this.db.prepare("INSERT OR IGNORE INTO receipts(event_id,proposal_id,revision,digest,stored_at) VALUES (?,?,?,?,?)")
        .run(event.eventId, p.id, p.revision, event.digest, now);
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    // Read persisted bytes after commit. Never acknowledge only an echoed request.
    const stored = this.db.prepare("SELECT revision,digest,payload,stored_at FROM publications WHERE id=?").get(p.id);
    if (!stored || stored.revision !== p.revision || stored.digest !== event.digest || await digest(JSON.parse(stored.payload)) !== event.digest) throw new PushError("持久化核对失败。", 503, "READBACK_FAILED");
    return { protocol: PROTOCOL, eventId: event.eventId, proposalId: p.id, number: p.proposal.number,
      revision: stored.revision, digest: stored.digest, storedAt: stored.stored_at, duplicate, readbackVerified: true };
  }
  readForCustomer(input, now) { return readCustomerPublication(this.db, input, now); }
  close() { this.db.close(); }
}
