'use strict';
/*
 * Postgres store for the Null site data.
 *
 * Design: the whole database is a single JSONB row in site_state(id, data, updated_at).
 * The server still reads/writes its in-memory `db` object synchronously (fast, zero changes
 * to game logic). Postgres is the durable, queryable source of truth behind it:
 *
 *   - boot:  PG wins when its row is fresher than data/db.json (falls back to db.json when PG is down)
 *   - save:  every coalesced write also upserts to Postgres (async, fire-and-forget with error logging)
 *   - exit:  saveNow() upserts to Postgres synchronously, so nothing is lost on shutdown
 *
 * Config (env wins, then pg-config.json next to this file):
 *   PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD        - Postgres connection
 *   PG_DISABLED=1                                        - turn the whole thing off
 *
 * Because psql is used for the boot-time synchronous read, this ships with zero new runtime
 * npm dependencies at deploy time beyond `pg` (which powers the async writes).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CONFIG_FILE = path.join(__dirname, 'pg-config.json');
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
catch (e) { if (fs.existsSync(CONFIG_FILE)) console.error('pg-config.json is not valid JSON, using defaults + env vars:', e.message); }
const E = process.env;
const PGHOST = E.PGHOST || cfg.host || 'localhost';
const PGPORT = parseInt(E.PGPORT || cfg.port || '5432', 10) || 5432;
const PGDATABASE = E.PGDATABASE || cfg.database || 'toxim';
const PGUSER = E.PGUSER || cfg.user || 'postgres';
const PGPASSWORD = E.PGPASSWORD || cfg.password || '';
const DISABLED = /^(1|true|yes)$/i.test(E.PG_DISABLED || '') || !/^(1|true|yes)$/i.test(E.PG_ENABLED || '');   // Postgres is OFF unless PG_ENABLED=1: the site just uses data/db.json
const PSQL = E.PSQL_BIN || 'psql';

const env = () => Object.assign({}, process.env, { PGPASSWORD: String(PGPASSWORD) });

if (DISABLED) console.log('Saving to data/db.json (Postgres is off; set PG_ENABLED=1 to turn it on).');

/* synchronous read for boot: returns { data, updatedAt } or null */
function tryLoad() {
  if (DISABLED || !PGPASSWORD) return null;
  try {
    const out = execFileSync(PSQL, ['-U', PGUSER, '-h', PGHOST, '-p', String(PGPORT), '-d', PGDATABASE, '-tA', '-F', '\t',
      '-c', "SELECT data::text, updated_at FROM site_state WHERE id = 1"], { encoding: 'utf8', env: env(), timeout: 5000, maxBuffer: 128 * 1024 * 1024 });
    const line = out.trim();
    if (!line) return null;
    const tab = line.indexOf('\t');
    if (tab < 0) return null;
    const data = JSON.parse(line.slice(0, tab));
    const updatedAt = new Date(line.slice(tab + 1).trim()).getTime();
    return { data: data, updatedAt: isNaN(updatedAt) ? 0 : updatedAt };
  } catch (e) {
    console.error('Postgres load failed (' + (e && e.message ? e.message.split('\n')[0] : e) + '). Falling back to data/db.json.');
    return null;
  }
}

/* async write; fire-and-forget at the call site — callers do not await */
let pool = null;
function getPool() {
  if (DISABLED || !PGPASSWORD) return null;
  if (!pool) {
    try {
      const { Pool } = require('pg');
      pool = new Pool({ host: PGHOST, port: PGPORT, database: PGDATABASE, user: PGUSER, password: String(PGPASSWORD), max: 2, idleTimeoutMillis: 30000 });
      pool.on('error', e => console.error('Postgres pool error:', e.message));
    } catch (e) {
      console.error('pg package not available (run: npm install). Postgres writes skipped:', e.message);
      pool = false;   // remember the failure so we do not spam
    }
  }
  return pool || null;
}
async function save(data) {
  const p = getPool(); if (!p) return;
  await p.query('INSERT INTO site_state(id, data, updated_at) VALUES (1, $1::jsonb, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()', [JSON.stringify(data)]);
}

/* synchronous write for shutdown: dumps the current state into Postgres via psql */
function saveSync(data) {
  if (DISABLED || !PGPASSWORD) return;
  const tmp = path.join(__dirname, 'data', '.pg-dump.sql');
  const body = JSON.stringify(data).replace(/'/g, "''");
  const sql = "INSERT INTO site_state(id, data, updated_at) VALUES (1, '" + body + "'::jsonb, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now();\n";
  try {
    fs.writeFileSync(tmp, sql);
    execFileSync(PSQL, ['-U', PGUSER, '-h', PGHOST, '-p', String(PGPORT), '-d', PGDATABASE, '-v', 'ON_ERROR_STOP=1', '-f', tmp], { stdio: 'pipe', env: env(), timeout: 10000 });
    try { fs.unlinkSync(tmp); } catch (e) {}
    console.log('  Postgres state saved on shutdown.');
  } catch (e) {
    console.error('Postgres sync save failed:', e && e.message ? e.message.split('\n')[0] : e);
  }
}

module.exports = { tryLoad, save, saveSync, enabled: !DISABLED && !!PGPASSWORD };
