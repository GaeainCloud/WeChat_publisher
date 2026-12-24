import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fingerprint, opaque, secretBox } from './security.js';

export function createStore(config) {
  const db = new DatabaseSync(config.databaseFile);
  chmodSync(config.databaseFile, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, app_id TEXT NOT NULL UNIQUE,
      secret TEXT NOT NULL, mcp_token TEXT NOT NULL, token_hash TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'unchecked',
      status_message TEXT NOT NULL DEFAULT '', observed_ip TEXT, checked_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, request_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL, media_id TEXT, message TEXT NOT NULL DEFAULT '',
      result_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(account_id, request_id)
    );`);
  // A restarted process cannot determine whether a previous draft submission reached WeChat.
  db.prepare("UPDATE deliveries SET status='uncertain', message='服务重启时任务未结束，请核对公众号草稿箱后再操作' WHERE status='processing'").run();
  const box = secretBox(config.masterKey);
  const api = {
    db, close: () => db.close(),
    listAccounts: () => db.prepare('SELECT * FROM accounts ORDER BY created_at DESC').all(),
    account: id => db.prepare('SELECT * FROM accounts WHERE id=?').get(id),
    credentials(row) { return { appId: row.app_id, appSecret: box.open(row.secret, `${row.id}:secret`) }; },
    token(row) { return box.open(row.mcp_token, `${row.id}:mcp`); },
    addAccount({ name, appId, appSecret }) {
      const id = randomUUID(), token = opaque();
      db.prepare('INSERT INTO accounts (id,name,app_id,secret,mcp_token,token_hash,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(id, name || appId, appId, box.seal(appSecret, `${id}:secret`), box.seal(token, `${id}:mcp`), fingerprint(token), new Date().toISOString());
      return api.account(id);
    },
    editAccount(id, { name, appSecret, enabled }) {
      if (name !== undefined) db.prepare('UPDATE accounts SET name=? WHERE id=?').run(name, id);
      if (enabled !== undefined) db.prepare('UPDATE accounts SET enabled=? WHERE id=?').run(enabled ? 1 : 0, id);
      if (appSecret) db.prepare("UPDATE accounts SET secret=?,status='unchecked',status_message='',checked_at=NULL WHERE id=?")
        .run(box.seal(appSecret, `${id}:secret`), id);
      return api.account(id);
    },
    rotateToken(id) {
      const token = opaque();
      db.prepare('UPDATE accounts SET mcp_token=?,token_hash=? WHERE id=?').run(box.seal(token, `${id}:mcp`), fingerprint(token), id);
      return token;
    },
    setStatus(id, status, message, observedIp = null) {
      db.prepare('UPDATE accounts SET status=?,status_message=?,observed_ip=?,checked_at=? WHERE id=?')
        .run(status, message, observedIp, new Date().toISOString(), id);
    },
    newSession() {
      const token = opaque(), csrf = opaque();
      db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(fingerprint(token), csrf, Date.now() + 12 * 60 * 60 * 1000);
      return { token, csrf };
    },
    session(token) { return token ? db.prepare('SELECT csrf,expires FROM sessions WHERE token_hash=? AND expires>?').get(fingerprint(token), Date.now()) : null; },
    logout(token) { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(fingerprint(token)); },
    delivery(accountId, requestId) { return db.prepare('SELECT * FROM deliveries WHERE account_id=? AND request_id=?').get(accountId, requestId); },
    beginDelivery(accountId, requestId, payloadHash, title) {
      const id = randomUUID(), now = new Date().toISOString();
      db.prepare('INSERT INTO deliveries(id,account_id,request_id,payload_hash,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, accountId, requestId, payloadHash, title, 'processing', now, now);
      return id;
    },
    finishDelivery(id, status, mediaId, message, result = null) {
      db.prepare('UPDATE deliveries SET status=?,media_id=?,message=?,result_json=?,updated_at=? WHERE id=?')
        .run(status, mediaId || null, message, result ? JSON.stringify(result) : null, new Date().toISOString(), id);
    },
    deliveries(limit = 100) { return db.prepare('SELECT d.*,a.name AS account_name FROM deliveries d JOIN accounts a ON a.id=d.account_id ORDER BY d.created_at DESC LIMIT ?').all(limit); }
  };
  return api;
}
