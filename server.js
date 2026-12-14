'use strict';
/*
 * Null server - zero dependencies, just Node.js 18+.
 * Run:  node server.js     (or double-click start.bat)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const PG = require('./pg-store');   // Postgres persistence (data/db.json stays as the hot cache + backup)

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');   // set DATA_DIR to a persistent disk when hosting
const UPLOADS = path.join(DATA, 'uploads');   // item / asset thumbnails + textures
const FILES = path.join(DATA, 'assets');      // raw asset files (.obj meshes etc.)
[DATA, UPLOADS, FILES].forEach(d => fs.mkdirSync(d, { recursive: true }));

/* ------------------------------------------------------------------ config */
const CONFIG_FILE = path.join(ROOT, 'config.json');
const DEFAULTS = { port: 3000, host: '127.0.0.1', secureCookies: false, trustProxy: false, admins: [], adminDiscordIds: [], publicUrl: '', permRanks: {},
  giveLimits: { executive: { perGive: 1000, perDay: 5000 } },   // Owners are unlimited; Admins and below cannot give
  discord: { clientId: '', clientSecret: '', guildId: '', invite: '', required: true } };
if (!fs.existsSync(CONFIG_FILE)) { try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULTS, null, 2)); } catch (e) { /* read-only disk is fine when env vars are used */ } }
let config = Object.assign({}, DEFAULTS);
try { Object.assign(config, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); }
catch (e) { if (fs.existsSync(CONFIG_FILE)) console.error('config.json is not valid JSON, using defaults:', e.message); }
config.discord = Object.assign({}, DEFAULTS.discord, config.discord || {});
config.giveLimits = Object.assign({}, DEFAULTS.giveLimits, config.giveLimits || {});
/* environment variables win over config.json (this is how you configure a hosted deployment) */
const E = process.env, list = v => String(v).split(',').map(x => x.trim()).filter(Boolean);
if (E.PORT) { config.port = parseInt(E.PORT, 10) || config.port; if (!E.HOST && config.host === '127.0.0.1') config.host = '0.0.0.0'; }
if (E.HOST) config.host = E.HOST;
if (E.PUBLIC_URL) config.publicUrl = E.PUBLIC_URL;
config.publicUrl = String(config.publicUrl || '').replace(/\/+$/, '');
if (E.TRUST_PROXY) config.trustProxy = /^(1|true|yes)$/i.test(E.TRUST_PROXY);
if (E.SECURE_COOKIES) config.secureCookies = /^(1|true|yes)$/i.test(E.SECURE_COOKIES);
else if (/^https:/i.test(config.publicUrl)) config.secureCookies = true;
if (E.ADMINS) config.admins = list(E.ADMINS);
if (E.ADMIN_DISCORD_IDS) config.adminDiscordIds = list(E.ADMIN_DISCORD_IDS);
if (E.DISCORD_CLIENT_ID) config.discord.clientId = E.DISCORD_CLIENT_ID;
if (E.DISCORD_CLIENT_SECRET) config.discord.clientSecret = E.DISCORD_CLIENT_SECRET;
if (E.DISCORD_GUILD_ID) config.discord.guildId = E.DISCORD_GUILD_ID;
if (E.DISCORD_INVITE) config.discord.invite = E.DISCORD_INVITE;
if (E.DISCORD_REQUIRED) config.discord.required = !/^(0|false|no)$/i.test(E.DISCORD_REQUIRED);
const DISCORD = { id: String(config.discord.clientId || '').trim(), secret: String(config.discord.clientSecret || '').trim(), guildId: String(config.discord.guildId || '').trim(),
  invite: String(config.discord.invite || '').trim(), required: config.discord.required !== false,
  api: E.DISCORD_API_BASE || 'https://discord.com/api/v10', authUrl: E.DISCORD_AUTH_URL || 'https://discord.com/oauth2/authorize' };
const discordOn = () => false;   // Discord verification was removed: sign-up is free and needs nothing else
const PRODUCTION = E.NODE_ENV === 'production';
const CONFIG_ADMINS = (config.admins || []).map(s => String(s).trim().toLowerCase());
const CONFIG_ADMIN_DISCORD = (config.adminDiscordIds || []).map(s => String(s).trim());
const OWNER_NAMES = ['null', 'ego'];   // whoever has the username Null or ego is an Owner (and can give Mod / Admin / Owner panels to others)
const isConfigAdmin = u => CONFIG_ADMINS.includes(String(u.usernameLower || '').toLowerCase()) || OWNER_NAMES.includes(String(u.usernameLower || '').toLowerCase())
  || (!!u.discordVerified && CONFIG_ADMIN_DISCORD.includes(String(u.discordId)));

/* ------------------------------------------------------------ staff roles
 * user < item_maker < admin (shown as MOD) < executive (shown as ADMIN) < owner
 *  owner     everything (incl. giving currency and promo codes). Only set through config.json (admins / adminDiscordIds), never from the panel.
 *  executive staff manager: roles (admin / item maker / user), permanent bans, password resets, announcements, checkmarks, games, logs, delete items + all Admin powers. No currency, no promo codes.
 *  admin     entry-level moderator: see users, TEMPORARY bans (max 7 days), asset moderation, create/edit items.
 *  item_maker  can only create and edit official items.
 * Every number below can be changed in config.json > permRanks (1 item maker, 2 admin, 3 executive, 4 owner).
 * A person can only act on people ranked BELOW them and can only hand out roles below their own. */
const ROLES = ['user', 'item_maker', 'admin', 'executive', 'owner'];
const ROLE_LABEL = { user: 'User', item_maker: 'Item Maker', admin: 'Mod', executive: 'Admin', owner: 'Owner' };   // panels: Mod (safe tools), Admin (most), Owner (everything)
const rankOf = r => Math.max(0, ROLES.indexOf(r));
const userRank = u => (u ? rankOf(u.role) : 0);
const isStaff = u => userRank(u) >= 1;
const isMod = u => userRank(u) >= 2;
const PERM_RANK = { dash: 1, items_view: 1, items_make: 1, items_edit: 1, mod: 2, users: 2, ban: 2,
  items_delete: 3, perm_ban: 3, logs: 3, announce: 3, verify: 3, games: 2, reset: 3, role: 3,
  groups: 3, econ: 3, inventory: 3, settings: 3, rename: 3,
  give: 4, promos: 4, giveall: 4 };
Object.keys(config.permRanks || {}).forEach(k => { const n = Math.floor(Number(config.permRanks[k])); if (k in PERM_RANK && n >= 1 && n <= 4) PERM_RANK[k] = n; });   // optional overrides
/* What each permission means (shown in Admin > Permissions). Owners always have everything. A staff member with a custom list (u.perms) gets exactly those permissions,
 * whatever their role; with no custom list (null) they get the role defaults from PERM_RANK. The role still decides who outranks whom (bans, resets, renames). */
const PERM_INFO = [
  ['dash', 'Overview', 'Dashboard & stats'], ['items_view', 'Items', 'See items and download asset files'], ['items_make', 'Items', 'Create items (incl. Import from Roblox)'],
  ['items_edit', 'Items', 'Edit items, bulk edit, effects'], ['items_delete', 'Items', 'Delete items'], ['mod', 'Content', 'Approve / reject user assets and group ads'],
  ['users', 'People', 'View the users list and inventories'], ['ban', 'People', 'Temporary bans (1-7 days), unban, force logout'], ['perm_ban', 'People', 'Permanent bans'],
  ['reset', 'People', 'Reset passwords'], ['rename', 'People', 'Rename users'], ['inventory', 'People', 'Take items away from users'], ['role', 'People', 'Give staff roles'],
  ['verify', 'People', 'Checkmarks, Star Creator, Bug Finder and Donator badges'], ['games', 'Content', 'Games page'], ['groups', 'Content', 'Manage groups'],
  ['announce', 'System', 'Change the announcement'], ['logs', 'System', 'Activity log'], ['econ', 'System', 'Economy report'], ['settings', 'System', 'Site settings (close sign-ups, freeze the market)'],
  ['give', 'Economy', 'Give Robux / Tix / items'], ['promos', 'Economy', 'Promo codes'], ['giveall', 'Economy', 'Give to everyone']
].map(a => ({ key: a[0], group: a[1], label: a[2] }));
const can = (u, perm) => {
  if (userRank(u) >= 4) return true;
  if (u && Array.isArray(u.perms)) return u.perms.includes(perm);
  return userRank(u) >= (PERM_RANK[perm] == null ? 99 : PERM_RANK[perm]);
};

/* ---------------------------------------------------------------- database */
const DB_FILE = path.join(DATA, 'db.json');
let db = { users: [], items: [], sessions: {}, logs: [], settings: { announcement: 'Welcome to Null!' }, promoCodes: [], places: [], nextId: 1 };
/* boot: the fresher of Postgres and data/db.json wins, so a crash at any point is safe */
const jsonMtime = fs.existsSync(DB_FILE) ? fs.statSync(DB_FILE).mtimeMs : 0;
const pgRow = PG.tryLoad();
if (pgRow && pgRow.updatedAt >= jsonMtime) {
  db = Object.assign(db, pgRow.data);
  console.log('  Loaded data from Postgres (site_state, updated ' + new Date(pgRow.updatedAt).toISOString() + ').');
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db)); } catch (e) { console.error('Could not refresh data/db.json from Postgres:', e.message); }
} else if (fs.existsSync(DB_FILE)) {
  try {
    db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
    if (pgRow) console.log('  data/db.json is newer than the Postgres copy; using it.');
  } catch (e) {
    console.error('Could not read data/db.json:', e.message);
    if (pgRow) { db = Object.assign(db, pgRow.data); console.error('  Used the Postgres copy instead.'); } else process.exit(1);
  }
} else if (pgRow) {
  db = Object.assign(db, pgRow.data);
  console.log('  data/db.json is missing; restored from Postgres.');
}
if (PG.enabled) PG.save(db).catch(e => console.error('Postgres initial sync failed:', e.message));
/* save() is called after almost every change. Writing the whole database each time froze the server for every request while it happened,
 * so changes are now coalesced: one write at most every SAVE_DELAY ms (written without blocking), and a final synchronous write on shutdown. */
const SAVE_DELAY = 300;
let saveTimer = null, saveDirty = false, saveBusy = false;
function writeDbSync() {
  const tmp = DB_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, DB_FILE); }
  catch (e) { try { fs.writeFileSync(DB_FILE, JSON.stringify(db)); } catch (e2) { console.error('SAVE FAILED', e2.message); } }
}
function flushDb() {
  saveTimer = null; if (!saveDirty) return;
  if (saveBusy) { saveTimer = setTimeout(flushDb, 100); return; }
  saveDirty = false; saveBusy = true;
  const tmp = DB_FILE + '.tmp'; let body; try { body = JSON.stringify(db); } catch (e) { saveBusy = false; return console.error('SAVE FAILED', e.message); }
  fs.writeFile(tmp, body, err => {
    if (err) { saveBusy = false; saveDirty = true; return console.error('SAVE FAILED', err.message); }
    fs.rename(tmp, DB_FILE, err2 => { saveBusy = false; if (err2) { saveDirty = true; console.error('SAVE FAILED', err2.message); } });
  });
}
/* Postgres mirror: every coalesced save schedules a Postgres upsert (fire-and-forget; PG being down does not affect the site) */
const PG_SAVE_DELAY = 400;
let pgTimer = null;
function pgSaveSoon() {
  if (!PG.enabled) return;
  if (pgTimer) return;
  pgTimer = setTimeout(() => { pgTimer = null; PG.save(db).catch(e => console.error('Postgres save failed:', e.message)); }, PG_SAVE_DELAY);
}
let dbVer = 0;
function save() { dbVer++; saveDirty = true; if (!saveTimer) saveTimer = setTimeout(flushDb, SAVE_DELAY); pgSaveSoon(); }
function saveNow() { if (saveTimer) clearTimeout(saveTimer); saveTimer = null; saveDirty = false; writeDbSync(); if (PG.enabled) PG.saveSync(db); }
let exiting = false;
const onExit = () => { if (exiting) return; exiting = true; if (saveDirty || saveBusy) saveNow(); };
process.on('exit', onExit); ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach(sg => process.on(sg, () => { onExit(); process.exit(0); }));
const nid = () => db.nextId++;                 // items, groups, posts, copies, promo codes, games
const nuid = () => db.nextUserId++;            // users have their own counter so user IDs count 1, 2, 3...
const RESALE_FEE = 0.10;               // share of a resale price the site keeps (seller receives the rest)
const MAX_RESALE = 100000000;

/* migrations: older databases get the new fields (also run again after an Admin > Backup import) */
function migrate() {
db.fxLib = db.fxLib || []; db.trades = db.trades || []; db.ads = db.ads || []; db.copies = db.copies || []; db.sales = db.sales || []; db.credits = db.credits || []; db.debits = db.debits || []; db.promoCodes = db.promoCodes || []; db.places = db.places || []; db.settings = db.settings || {};
/* rebrand migration: Temporia -> Null (old databases keep their data, only the name changes) */
if (db.settings.announcement === 'Welcome to Temporia!') db.settings.announcement = 'Welcome to Null!';
db.items.forEach(i => { if (i.creatorName === 'Temporia' || i.creatorName === 'Aqua') i.creatorName = 'Null'; });
/* rename migration: Toxim -> Null (existing databases keep all data, only the name changes); games were removed, only the built-in Baseplate is left */
if (db.settings.announcement === 'Welcome to ' + 'Tox' + 'im!') db.settings.announcement = 'Welcome to Null!';
db.items.forEach(i => { if (i.creatorName === 'Tox' + 'im') i.creatorName = 'Null'; });
db.users.forEach(u => { if (typeof u.bio === 'string') u.bio = u.bio.replace(new RegExp('Tox' + 'im', 'gi'), 'Null'); });
db.users.forEach(u => { if (OWNER_NAMES.includes(u.usernameLower) && u.role !== 'owner') u.role = 'owner'; });   // the users named Null and ego are always Owners
/* built-in test account: test1 (password test1234) always exists and is an Admin; it is added to any existing data/db.json, so users already there are kept */
(function () {
  const TEST_ACCT = { name: 'test1', pass: 'test1234!7', role: 'owner' };
  let t = db.users.find(u => u.usernameLower === TEST_ACCT.name);
  if (!t) {
    const salt = crypto.randomBytes(16), hash = salt.toString('hex') + ':' + crypto.scryptSync(TEST_ACCT.pass, salt, 64).toString('hex');
    t = { id: nuid(), username: TEST_ACCT.name, usernameLower: TEST_ACCT.name, passHash: hash, discordId: '', discordUsername: '', discordVerified: false, role: TEST_ACCT.role, balance: 100, tickets: 0,
      inventory: [], wearing: [], colors: {}, following: [], friends: [], rankIds: [], links: {}, bio: '', privacy: {}, verified: false, createdAt: Date.now(), banned: null };
    t.seedPass = TEST_ACCT.pass; db.users.push(t); saveNow();
  } else {
    if (t.role !== TEST_ACCT.role) t.role = TEST_ACCT.role;
    if (t.seedPass !== TEST_ACCT.pass) { const salt = crypto.randomBytes(16); t.passHash = salt.toString('hex') + ':' + crypto.scryptSync(TEST_ACCT.pass, salt, 64).toString('hex'); t.seedPass = TEST_ACCT.pass; db.sessions && Object.keys(db.sessions).forEach(k => { if (db.sessions[k] && db.sessions[k].uid === t.id) delete db.sessions[k]; }); saveNow(); }
  }
})();
/* the user Kaede was removed (account, sessions, friend links, anything that pointed at it) */
{
  const gone = new Set(db.users.filter(u => u.usernameLower === 'kaede').map(u => u.id));
  if (gone.size) {
    const heir = db.users.find(u => !gone.has(u.id) && userRank(u) >= 4);
    db.users = db.users.filter(u => !gone.has(u.id));
    db.users.forEach(u => { ['friends', 'following', 'blocked'].forEach(k => { if (Array.isArray(u[k])) u[k] = u[k].filter(x => !gone.has(x)); }); });
    Object.keys(db.sessions).forEach(k => { if (gone.has(db.sessions[k].uid)) delete db.sessions[k]; });
    db.items.forEach(i => { if (gone.has(i.creatorId)) { i.creatorId = heir ? heir.id : null; i.creatorName = heir ? heir.username : 'Null'; } });
    const mine = o => o && typeof o === 'object' && ['ownerId', 'userId', 'from', 'to', 'fromId', 'toId'].some(k => gone.has(o[k]));
    ['copies', 'groups', 'friendReqs', 'credits', 'debits', 'trades', 'statuses', 'threads'].forEach(k => { if (Array.isArray(db[k])) db[k] = db[k].filter(o => !mine(o)); });
  }
}
/* Memorial: who pressed "Rip to Alex" (one press per account / per browser) */
if (!db.memorial || typeof db.memorial.clicks !== 'object') db.memorial = { clicks: {} };
/* rename migration: Aqua -> Null */
if (db.settings.announcement === 'Welcome to Aqua!') db.settings.announcement = 'Welcome to Null!';
/* items an admin published through the admin panel are flagged official (they used to be recognised by creatorId === null) */
db.items.forEach(i => { if (i.official === undefined) i.official = (i.creatorId === null || i.creatorId === undefined) && !i.groupId; });
(db.places || []).forEach(g => { if (g.creator === 'Temporia' || g.creator === 'Aqua') g.creator = 'Null'; });
db.friendReqs = db.friendReqs || []; db.statuses = db.statuses || []; db.ranks = db.ranks || [];
db.users.forEach(u => {
  if (u.email) u.email = '';
  if (!Array.isArray(u.friends)) u.friends = [];
  if (!Array.isArray(u.rankIds)) u.rankIds = [];
  if (!u.links || typeof u.links !== 'object') u.links = {};
  if (typeof u.bio !== 'string') u.bio = '';
  if (!u.privacy || typeof u.privacy !== 'object') u.privacy = {};
  if (!Array.isArray(u.wearing)) u.wearing = [];
  if (!u.colors || typeof u.colors !== 'object') u.colors = {};
  if (!Array.isArray(u.following)) u.following = [];
  if (!Array.isArray(u.inventory)) u.inventory = [];
  if (typeof u.verified !== 'boolean') u.verified = false;
  if (typeof u.starCreator !== 'boolean') u.starCreator = false;
  if (typeof u.bugFinder !== 'boolean') u.bugFinder = false;
  if (typeof u.donator !== 'boolean') u.donator = false;
  if (!ROLES.includes(u.role)) u.role = 'user';
  if (u.perms !== undefined && u.perms !== null) u.perms = Array.isArray(u.perms) ? u.perms.filter(k => k in PERM_RANK) : null;
  if (u.perms === undefined) u.perms = null;
  if (isConfigAdmin(u)) u.role = 'owner';      // people listed in config.json are the Owners
});
db.promoCodes.forEach(p => {
  if (p.rewardType === 'currency') p.rewardType = 'temps';
  if (p.active === undefined) p.active = true;
  if (!p.id) p.id = nid();
  if (!p.createdAt) p.createdAt = Date.now();
  if (!Array.isArray(p.claimedBy)) p.claimedBy = [];
});
/* one-time: renumber users 1, 2, 3... (they used to share one counter with items/groups/posts, so IDs had gaps). Every reference is remapped. */
if (!db.userIdsSequential) {
  if (db.users.length) { try { fs.copyFileSync(DB_FILE, path.join(DATA, 'db.backup-before-user-renumber.json')); } catch (e) { /* first run: nothing to back up */ } }
  const order = db.users.slice().sort((a, b) => a.id - b.id), map = new Map();
  order.forEach((u, i) => map.set(u.id, i + 1));
  const m = id => (map.has(id) ? map.get(id) : id);
  db.users.forEach(u => { u.id = m(u.id); u.following = (u.following || []).map(m); });
  (db.copies || []).forEach(c => { c.ownerId = m(c.ownerId); });
  (db.items || []).forEach(i => { if (i.creatorId) i.creatorId = m(i.creatorId); });
  (db.groups || []).forEach(g => { g.ownerId = m(g.ownerId); g.members = (g.members || []).map(m); });
  (db.threads || []).forEach(t => { t.authorId = m(t.authorId); (t.posts || []).forEach(po => { po.authorId = m(po.authorId); }); });
  db.promoCodes.forEach(pc => { pc.claimedBy = (pc.claimedBy || []).map(m); });
  Object.keys(db.sessions || {}).forEach(k => { db.sessions[k].uid = m(db.sessions[k].uid); });
  db.nextUserId = order.length + 1; db.userIdsSequential = true;
  if (order.length) console.log('  Renumbered ' + order.length + ' user ID(s) to 1-' + order.length + ' (backup: data/db.backup-before-user-renumber.json).');
}
db.nextUserId = db.nextUserId || (db.users.reduce((n, u) => Math.max(n, u.id), 0) + 1);
save();
}
migrate();

/* ----------------------------------------------------------------- helpers */
const ITEM_TYPES = ['Hat', 'Hair', 'Face Accessory', 'Neck', 'Shoulder', 'Front', 'Back', 'Waist', 'Gear',
  'Head', 'Face', 'T-Shirt', 'Shirt', 'Pants', 'Torso', 'Package', 'Headless', 'Right Leg', 'Left Leg'];
const RBXFETCH = require('./robloxfetch');
const USER_TYPES = ['T-Shirt', 'Shirt', 'Pants'];          // what normal users may submit for moderation
const ACCESSORY_TYPES = ['Hat', 'Hair', 'Face Accessory', 'Neck', 'Shoulder', 'Front', 'Back', 'Waist'];
const MAX_ACCESSORIES = 3;
/* visual effects an admin can add to a mesh accessory (drawn by public/avatar.js) */
const EFFECTS = [
  { id: 'glow', label: 'Glow' }, { id: 'neon', label: 'Neon' }, { id: 'rainbow', label: 'Rainbow' }, { id: 'flicker', label: 'Flicker' },
  { id: 'pulse', label: 'Pulse' }, { id: 'spin', label: 'Spin' }, { id: 'float', label: 'Float' },
  { id: 'fire', label: 'Fire' }, { id: 'sparkles', label: 'Sparkles' }, { id: 'smoke', label: 'Smoke' }, { id: 'frost', label: 'Frost' }
];
const EFFECT_IDS = EFFECTS.map(e => e.id), MAX_EFFECTS = 5;
/* custom effects: an admin uploads a picture, it becomes a reusable effect that is drawn as sprites around an accessory */
const FX_MODES = ['static', 'spin', 'pulse', 'rise', 'orbit', 'twinkle'], FX_ANCHORS = ['center', 'top', 'bottom'], MAX_CUSTOM_FX = 5;
const MUSIC_MAX = 7 * 1048576;
const ASSET_EXT = ['obj', 'mtl', 'mesh', 'rbxm', 'rbxmx', 'png', 'zip'];
const RESERVED = ['admin', 'administrator', 'moderator', 'mod', 'system', 'aqua', 'aquaration', 'temporia', 'staff', 'support', 'owner', 'null', 'ego'];
const PALETTE = ['#f2f3f3', '#e5e4df', '#a3a2a5', '#635f62', '#1b2a35', '#c4281c', '#da8541', '#f5cd30', '#fdea8d', '#a4bd47', '#4b974b', '#287f47',
  '#0d69ac', '#6e99ca', '#04afec', '#203a56', '#6b327c', '#e8bac8', '#d7c59a', '#cc8e69', '#a05f35', '#694028', '#ffcc99', '#74869d'];
const BODY_PARTS = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
const UNIT_MS = { second: 1000, seconds: 1000, minute: 60000, minutes: 60000, hour: 3600000, hours: 3600000, day: 86400000, days: 86400000 };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const fail = (s, m, x) => { throw new HttpError(s, m, x); };

const zlib2 = require('zlib');
const acceptsEnc = (req, enc) => req && new RegExp('(^|[ ,])' + enc + '(;|,|$)').test(String(req.headers['accept-encoding'] || ''));
function send(res, status, obj, headers) {
  const body = JSON.stringify(obj), h = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Accept-Encoding' }, headers || {});
  if (body.length > 1024 && acceptsEnc(res.req, 'gzip')) {             // big API answers (catalog, inventory, admin lists) shrink ~5-10x
    return zlib2.gzip(body, { level: 4 }, (err, z) => {
      if (err) { res.writeHead(status, h); return res.end(body); }
      h['Content-Encoding'] = 'gzip'; h['Content-Length'] = z.length; res.writeHead(status, h); res.end(z);
    });
  }
  res.writeHead(status, h); res.end(body);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Upload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function clientIp(req) {
  if (config.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(); let h = hits.get(key);
  if (!h || now > h.reset) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
  h.n++; return h.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (now > v.reset) hits.delete(k); }, 60000).unref();

async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
async function checkPw(pw, stored) {
  const [s, h] = String(stored).split(':');
  const hh = await scrypt(pw, Buffer.from(s, 'hex'), 64);
  const hb = Buffer.from(h, 'hex');
  return hb.length === hh.length && crypto.timingSafeEqual(hh, hb);
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const cleanText = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/* ---------------------------------------------------------------- sessions */
const SESSION_MS = 14 * 24 * 3600 * 1000;
const BG_COST = 10, DAILY_ROBUX = 10, DAILY_MS = 22 * 3600 * 1000;
const FRAMES = [   /* profile frames: cur = what you pay with */
  { id: 'cat', name: 'Cat Ears', cur: 'tix', price: 100 }, { id: 'gold', name: 'Golden Ring', cur: 'robux', price: 150 }, { id: 'neon', name: 'Neon Glow', cur: 'tix', price: 200 },
  { id: 'rainbow', name: 'Rainbow Spin', cur: 'robux', price: 250 }, { id: 'fire', name: 'Flame Ring', cur: 'robux', price: 300 }, { id: 'hearts', name: 'Hearts', cur: 'tix', price: 150 },
  { id: 'xmas', name: 'Christmas Lights', cur: 'tix', price: 120 },
  { id: 'angel', name: 'Angel Halo', cur: 'robux', price: 200 }, { id: 'devil', name: 'Devil Horns', cur: 'robux', price: 180 }, { id: 'galaxy', name: 'Galaxy', cur: 'tix', price: 220 },
  { id: 'frost', name: 'Frost Ring', cur: 'tix', price: 160 }, { id: 'sakura', name: 'Sakura', cur: 'tix', price: 140 }, { id: 'lightning', name: 'Lightning', cur: 'robux', price: 280 },
  { id: 'crown', name: 'Royal Crown', cur: 'robux', price: 500 }, { id: 'bunny', name: 'Bunny Ears', cur: 'tix', price: 80 }];
const REMEMBER_MS = 30 * 24 * 3600 * 1000, SHORT_MS = 24 * 3600 * 1000;
function startSession(res, user, remember) {   // "Remember me": a 30 day cookie; without it the cookie dies when the browser closes (and the session ends after a day)
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[sha(token)] = { uid: user.id, exp: Date.now() + (remember ? REMEMBER_MS : SHORT_MS) };
  user.lastLogin = Date.now(); save();
  setCookie(res, token, remember ? REMEMBER_MS / 1000 : null);
}
const cookieStr = (name, val, maxAge) => `${name}=${val}; HttpOnly; SameSite=Lax; Path=/` + (maxAge == null ? '' : `; Max-Age=${maxAge}`) + (config.secureCookies ? '; Secure' : '');
function setCookie(res, token, maxAge) { res.setHeader('Set-Cookie', cookieStr('tsid', token, maxAge)); }
function killSessions(uid) { for (const k of Object.keys(db.sessions)) if (db.sessions[k].uid === uid) delete db.sessions[k]; }
function isBanned(u) {
  if (!u.banned) return false;
  if (u.banned.until && Date.now() > u.banned.until) { u.banned = null; save(); return false; }
  return true;
}
function getUser(req) {
  const tok = parseCookies(req).tsid; if (!tok) return null;
  const s = db.sessions[sha(tok)]; if (!s) return null;
  if (Date.now() > s.exp) { delete db.sessions[sha(tok)]; return null; }
  const u = userById(s.uid);
  if (!u || isBanned(u)) return null;
  if (!u.lastSeen || Date.now() - u.lastSeen > 60000) { u.lastSeen = Date.now(); save(); }
  return u;
}
const needUser = req => getUser(req) || fail(401, 'Please log in');
function needStaff(req) { const u = needUser(req); if (!isStaff(u)) fail(403, 'Staff only', { code: 'notstaff' }); return u; }
function needMod(req) { const u = needUser(req); if (!isMod(u)) fail(403, 'Admins only', { code: 'perm' }); return u; }
const adminExists = () => db.users.some(u => userRank(u) >= 4);   // is there an Owner yet?
function log(admin, action, target) {
  db.logs.unshift({ t: Date.now(), admin: admin.username, action, target });
  if (db.logs.length > 300) db.logs.length = 300; save();
}
/* find a user from "12", "#12" or "username" */
function findUser(ref) {
  const s = String(ref == null ? '' : ref).trim().replace(/^[#@]/, ''); if (!s || s.length > 254) return null;
  if (/^\d{1,9}$/.test(s)) { const byId = db.users.find(u => u.id === +s); if (byId) return byId; }
  const low = s.toLowerCase();
  return db.users.find(u => u.usernameLower === low) || db.users.find(u => u.discordVerified && u.discordId === s) || null;
}

/* ----------------------------------------------------------- lookup indexes
 * The catalog used to scan every user / copy for every item (followers for the check mark, the creator, the cheapest listing...).
 * These maps are rebuilt lazily after any save() or when the number of users / copies / groups changes, and hold the live objects. */
const IDX = { ver: -1, nu: -1, nc: -1, ng: -1, users: null, groups: null, copiesByItem: null, followers: null, items: null, ni: -1 };
function idx() {
  const ng = (db.groups || []).length;
  if (IDX.ver === dbVer && IDX.nu === db.users.length && IDX.nc === db.copies.length && IDX.ng === ng && IDX.ni === db.items.length) return IDX;
  IDX.users = new Map(); IDX.followers = new Map(); IDX.groups = new Map(); IDX.copiesByItem = new Map(); IDX.items = new Map();
  for (const u of db.users) { IDX.users.set(u.id, u); for (const f of (u.following || [])) IDX.followers.set(f, (IDX.followers.get(f) || 0) + 1); }
  for (const g of (db.groups || [])) IDX.groups.set(g.id, g);
  for (const i of db.items) IDX.items.set(i.id, i);
  for (const c of db.copies) { let a = IDX.copiesByItem.get(c.itemId); if (!a) IDX.copiesByItem.set(c.itemId, a = []); a.push(c); }
  IDX.ver = dbVer; IDX.nu = db.users.length; IDX.nc = db.copies.length; IDX.ng = ng; IDX.ni = db.items.length; return IDX;
}
const userById = id => idx().users.get(id) || null;
const itemById = id => idx().items.get(id) || null;
/* ----------------------------------------------------------- shape helpers */
const wornPub = x => (x.wearing || []).map(id => itemById(id)).filter(Boolean).map(i => pubItem(i, true, true));   // worn items as objects, what the avatar renderer needs
const followersOf = id => idx().followers.get(id) || 0;
const isVerified = u => !!u.verified || followersOf(u.id) >= 100;
const isOnline = u => !!u.lastSeen && Date.now() - u.lastSeen < 300000;
const ownUser = u => ({ id: u.id, username: u.username, role: u.role, balance: u.balance, tickets: u.tickets || 0,
  createdAt: u.createdAt, discordId: u.discordId, discordUsername: u.discordUsername, discordVerified: !!u.discordVerified, verified: isVerified(u),
  wearing: u.wearing, colors: u.colors, followers: followersOf(u.id), following: u.following.length, bc: bcInfo(u),
  frame: u.frame || null, frames: u.frames || [], musicUrl: u.musicFile ? '/uploads/' + u.musicFile : null, bgUrl: u.bg ? '/uploads/' + u.bg : null, bgPending: u.bgPending ? '/uploads/' + u.bgPending.file : null });
const adminUser = u => ({ id: u.id, username: u.username, discordId: u.discordId, discordUsername: u.discordUsername, discordVerified: !!u.discordVerified,
  role: u.role, createdAt: u.createdAt, lastLogin: u.lastLogin || null, lastSeen: u.lastSeen || null, balance: u.balance, tickets: u.tickets || 0,
  items: (u.inventory || []).length, banned: isBanned(u) ? u.banned : null, verified: isVerified(u), manualVerified: !!u.verified, starCreator: !!u.starCreator, bugFinder: !!u.bugFinder, donator: !!u.donator, followers: followersOf(u.id), rankIds: u.rankIds || [] });
const fxPub = e => ({ id: e.id, name: e.name, url: '/uploads/' + e.file, mode: e.mode, size: e.size, count: e.count, speed: e.speed, blend: e.blend, opacity: e.opacity });
function renderInfo(it) {
  return {
    meshUrl: it.assetFile && /\.obj$/i.test(it.assetFile.file) ? '/api/items/' + it.id + '/mesh' : null,
    textureUrl: it.texture ? '/uploads/' + it.texture : null,
    offset: it.offset || { x: 0, y: 0, z: 0 }, scale: it.scale || 0, rot: it.rot || 0, rotX: it.rotX || 0, rotZ: it.rotZ || 0, arm: it.arm || null, color: it.color || null,
    effects: Array.isArray(it.effects) ? it.effects : [], fxColor: it.fxColor || null, fxI: it.fxI || 1, fxLen: it.fxLen || 1,
    fxOff: it.fxOff || { x: 0, y: 0, z: 0 },
    fxCustom: (it.fxCustom || []).map(c => { const e = db.fxLib.find(x => x.id === c.id); return e ? Object.assign(fxPub(e), { x: c.x || 0, y: c.y || 0, z: c.z || 0, k: c.k || 1, anchor: FX_ANCHORS.includes(c.anchor) ? c.anchor : 'center' }) : null; }).filter(Boolean)
  };
}
/* limited items: every copy is its own record (db.copies) with a serial number, owner and optional resale price */
const listingsOf = id => (idx().copiesByItem.get(id) || []).filter(c => c.price).sort((a, b) => a.price - b.price || a.serial - b.serial);
const remainingOf = it => it.limited === 'U' ? Math.max(0, (it.stock || 0) - (it.minted || 0)) : null;
function mint(it, owner) {
  it.minted = (it.minted || 0) + 1;
  const c = { id: nid(), itemId: it.id, ownerId: owner.id, serial: it.minted, price: null, at: Date.now() };
  db.copies.push(c); return c;
}
function grantItem(u, it) {            // gives a normal item, or a fresh numbered copy of a limited one
  if (it.limited) { if (it.limited === 'U' && remainingOf(it) <= 0) fail(409, 'No copies of this item are left'); mint(it, u); }
  if (!u.inventory.includes(it.id)) u.inventory.push(it.id);
}
function dropIfNoCopies(u, itemId) {   // after a sale: forget the item once the last copy is gone
  if (!db.copies.some(c => c.itemId === itemId && c.ownerId === u.id)) { u.inventory = u.inventory.filter(x => x !== itemId); u.wearing = u.wearing.filter(x => x !== itemId); }
}
const userRap = u => db.copies.filter(c => c.ownerId === u.id).reduce((n, c) => { const it = db.items.find(i => i.id === c.itemId); return n + (it ? it.rap || 0 : 0); }, 0);
/* transaction history (My Transactions page): db.sales = every item purchase, db.credits = other Robux income (stipend, bonus, group payouts) */
function recordSale(o) {
  db.sales.push(Object.assign({ id: nid(), t: Date.now() }, o));
  if (db.sales.length > 50000) db.sales.splice(0, db.sales.length - 50000);
}
function recordCredit(u, cat, amount) {
  if (!(amount > 0)) return;
  db.credits.push({ t: Date.now(), userId: u.id, cat, amount });
  if (db.credits.length > 50000) db.credits.splice(0, db.credits.length - 50000);
}
function recordDebit(u, cat, amount, note) {
  if (!(amount > 0)) return;
  db.debits.push({ t: Date.now(), userId: u.id, cat, amount, note: note || '' });
  if (db.debits.length > 50000) db.debits.splice(0, db.debits.length - 50000);
}
const creatorOf = it => it.creatorId ? userById(it.creatorId) : null;
const GROUP_SHOP_SHARE = 0.7;   // share of every group shop sale that lands in the group's funds
const groupOf = it => it.groupId ? idx().groups.get(it.groupId) || null : null;
const tixPriceOf = it => (it.limited || !(it.price > 0)) ? null : (it.tixPrice > 0 ? Math.floor(it.tixPrice) : it.price + 10);   // Tix price of a normal item: a normal item costs its Robux price + 10 Tix (limiteds are Robux only)
const pubItem = (it, owned, worn) => {
  const c = creatorOf(it), grp = groupOf(it);
  return { id: it.id, name: it.name, description: it.description, type: it.type, price: it.price, tixPrice: tixPriceOf(it),
    imageUrl: '/uploads/' + it.image, creator: grp ? grp.name : (it.creatorName || 'Null'), creatorId: it.groupId ? null : (it.creatorId || null),
    creatorVerified: it.groupId ? !!(grp && grp.verified) : (c ? isVerified(c) : true),
    groupId: it.groupId || null, group: grp ? { id: grp.id, name: grp.name, verified: !!grp.verified } : null,
    createdAt: it.createdAt, owned: !!owned, worn: !!worn, onSale: it.onSale, sales: it.sales || 0, render: renderInfo(it),
    limited: it.limited || null, stock: it.stock || 0, remaining: remainingOf(it), rap: it.rap || 0, value: valueOf(it),
    lowest: it.limited ? ((listingsOf(it.id)[0] || {}).price || null) : null };
};
const adminItem = it => Object.assign(pubItem(it), { status: it.status, rejectReason: it.rejectReason || '',
  official: !!it.official, hasFile: !!it.assetFile, fileName: it.assetFile ? it.assetFile.orig : null, minted: it.minted || 0, listed: listingsOf(it.id).length });

/* ---- friends, linked accounts, custom ranks, status updates ---- */
const LINK_SITES = ['youtube', 'roblox', 'github', 'discord', 'x', 'twitch', 'tiktok'];
const ranksOf = u => (u.rankIds || []).map(id => db.ranks.find(r => r.id === id)).filter(Boolean).map(r => ({ id: r.id, name: r.name, color: r.color }));
const areFriends = (a, b) => !!(a && b && a.friends.includes(b.id));
function friendStatus(target, viewer) {
  if (!viewer || viewer.id === target.id) return null;
  if (areFriends(viewer, target)) return 'friends';
  if (db.friendReqs.some(r => r.from === viewer.id && r.to === target.id)) return 'sent';
  if (db.friendReqs.some(r => r.from === target.id && r.to === viewer.id)) return 'received';
  return 'none';
}
function canSee(owner, viewer, key) {      // privacy values: everyone (default) | friends | me
  const v = (owner.privacy && owner.privacy[key]) || 'everyone';
  if (viewer && viewer.id === owner.id) return true;
  if (v === 'everyone') return true;
  if (v === 'friends') return areFriends(owner, viewer);
  return false;
}

/* ---- item / player VALUE (like Rolimons): admin-set value, else RAP, else the Robux price ---- */
const valueOf = it => it.value > 0 ? it.value : (it.rap > 0 ? it.rap : (it.price > 0 ? it.price : 0));
const BASE_BAD_WORDS = ['fuck', 'shit', 'bitch', 'cunt', 'pussy', 'penis', 'vagina', 'porn', 'nude', 'sex', 'rape', 'nazi', 'hitler', 'nigg', 'fagg', 'retard', 'slut', 'whore', 'kkk', 'molest', 'pedo'];
const normName = n => String(n || '').toLowerCase().replace(/[0@]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't').replace(/[^a-z]/g, '');
const badWordsAll = () => BASE_BAD_WORDS.concat((db.settings.badWords || []).map(w => normName(w)).filter(Boolean));
const nameBad = n => { const x = normName(n); return badWordsAll().find(w => x.includes(w)) || null; };   // returns the matching word, or null
const autoMod = () => !db.settings || db.settings.autoNameMod !== false;   // Admin > Name Moderation: auto moderation is ON unless an owner turns it off
const isNameOk = n => !autoMod() || !nameBad(n);
function safeRename(t) {   // give a user a safe, unique name (their old one is kept in previousNames)
  const old = t.username; let nn;
  do { nn = 'User' + t.id + 'x' + Math.floor(Math.random() * 900 + 100); } while (db.users.some(x => x.usernameLower === nn.toLowerCase()));
  t.username = nn; t.usernameLower = nn.toLowerCase(); t.previousNames = (t.previousNames || []).concat({ name: old, at: Date.now() }).slice(-20);
  db.items.forEach(i => { if (i.creatorId === t.id && !i.groupId) i.creatorName = nn; });
  return { old, nn };
}
function sweepNames(by) {   // auto moderation: anybody whose name breaks the filter gets a safe name
  if (!autoMod()) return 0; let n = 0;
  for (const t of db.users) { if (isConfigAdmin(t) || t.role === 'owner' || isBanned(t) || !nameBad(t.username)) continue; const r = safeRename(t); n++; try { log(by || { id: 0, username: 'auto-moderation' }, 'auto-moderated name', r.old + ' -> ' + r.nn); } catch (e) { /* log must never block boot */ } }
  if (n) save(); return n;
}
function ownedItemIds(u) { const set = new Set(u.inventory || []); for (const c of db.copies) if (c.ownerId === u.id) set.add(c.itemId); return set; }
const catalogItems = () => db.items.filter(i => i.status === 'approved');
function valuesTable() {   // one pass: owners per item and per-user value
  const items = catalogItems(), byId = new Map(items.map(i => [i.id, i])), owners = new Map();
  const per = new Map();
  for (const u of db.users) { if (isBanned(u)) continue; const ids = ownedItemIds(u); let val = 0, n = 0; for (const id of ids) { const it = byId.get(id); if (!it) continue; n++; val += valueOf(it); owners.set(id, (owners.get(id) || 0) + 1); } per.set(u.id, { u, n, val }); }
  return { items, byId, owners, per };
}
/* ---- mp3 uploads (menu music for a user, memorial music for the site) ---- */
function storeMp3(dataUrl) {
  const m = /^data:audio\/(?:mpeg|mp3|mpeg3|x-mpeg|x-mpeg-3|mpg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || '')); if (!m) fail(400, 'Choose an .mp3 file');
  const buf = Buffer.from(m[1], 'base64'); if (buf.length < 2000) fail(400, 'That file is empty'); if (buf.length > MUSIC_MAX) fail(400, 'The song is bigger than 7 MB - pick a shorter one');
  const ok = (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0);   // "ID3" tag or an MPEG frame
  if (!ok) fail(400, 'That does not look like an mp3 file');
  const name = crypto.randomBytes(16).toString('hex') + '.mp3'; fs.writeFileSync(path.join(UPLOADS, name), buf); return name;
}
const dropFile = f => { if (f) { try { fs.unlinkSync(path.join(UPLOADS, f)); } catch (e) { /* already gone */ } } };
const ROOMS = new Map();   // "place:code" -> { place, code, count, uid, at }  (auto-join lobby: hosts advertise, joiners take the fullest room)
function profileOf(u, viewer) {
  if (isBanned(u)) return { id: u.id, username: u.username, banned: true };
  return { id: u.id, username: u.username, createdAt: u.createdAt, verified: isVerified(u), starCreator: !!u.starCreator, bugFinder: !!u.bugFinder, donator: !!u.donator, role: isStaff(u) ? u.role : 'user',
    frame: u.frame || null, bgUrl: u.bg ? '/uploads/' + u.bg : null, views: u.profileViews || 0,
    followers: followersOf(u.id), following: u.following.length, isFollowing: !!(viewer && viewer.following.includes(u.id)), online: isOnline(u),
    colors: u.colors, wearing: u.wearing.map(id => db.items.find(i => i.id === id)).filter(Boolean).map(i => pubItem(i, true, true)),
    itemsOwned: u.inventory.length, rap: userRap(u), bio: u.bio || '', ranks: ranksOf(u), links: canSee(u, viewer, 'showLinks') ? u.links : {}, friendStatus: friendStatus(u, viewer), friendCount: u.friends.length, bc: bcOf(u).perks ? { tier: bcKey(u), name: bcOf(u).name, badge: bcOf(u).badge } : null, isMe: !!(viewer && viewer.id === u.id) };
}
const promoStatus = p => !p.active ? 'disabled' : (p.expiresAt && Date.now() > p.expiresAt) ? 'expired' : (p.maxUses > 0 && p.uses >= p.maxUses) ? 'used up' : 'active';
const adminPromo = p => ({ id: p.id, code: p.code, rewardType: p.rewardType, rewardValue: p.rewardValue, rewardName: p.rewardType === 'item' ? ((db.items.find(i => i.id === p.rewardValue) || {}).name || '(deleted item)') : null,
  maxUses: p.maxUses, uses: p.uses, createdAt: p.createdAt, expiresAt: p.expiresAt, status: promoStatus(p) });

/* ----------------------------------------------------------------- uploads */
function decodeImage(dataUrl, maxBytes) {
  if (typeof dataUrl !== 'string') fail(400, 'Image is required');
  const comma = dataUrl.indexOf(',');
  /* the browser's declared MIME type is unreliable (empty / application/octet-stream / image/jpg depending on OS), so only the real bytes decide */
  if (comma < 0 || !/^data:[^,]*;base64$/i.test(dataUrl.slice(0, comma))) fail(400, 'Image must be PNG, JPG, GIF or WEBP');
  const buf = Buffer.from(dataUrl.slice(comma + 1), 'base64');
  if (!buf.length) fail(400, 'Image is empty');
  if (buf.length > maxBytes) fail(400, 'Image is too large (max ' + Math.round(maxBytes / 1048576) + ' MB)');
  const ext = sniffImage(buf);
  if (!ext) fail(400, 'That file is not a real PNG, JPG, GIF or WEBP image');
  return { buf, ext };
}
function sniffImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.slice(1, 4).toString() === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 4 && buf.slice(0, 4).toString() === 'GIF8') return 'gif';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
/* minimal .zip reader (stored + deflate) so a zipped export (.obj + texture) can be uploaded as one file */
function readZip(buf) {
  const zlib = require('zlib'), out = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return out;
  const n = Math.min(buf.readUInt16LE(eocd + 10), 500); let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < n && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lh = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8'); p += 46 + nl + el + cl;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.DS_Store)/.test(name) || usize > 5 * 1048576) continue;
    if (lh + 30 > buf.length) continue;
    const ds = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
    const raw = buf.slice(ds, ds + csize);
    try { out.push({ name, data: method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 5 * 1048576 }) : null }); } catch (e) { /* bad entry, skip */ }
  }
  return out.filter(e => e.data);
}
function storeImage(dataUrl, maxBytes) {
  const { buf, ext } = decodeImage(dataUrl, maxBytes);
  const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), buf); return name;
}
/* ----------------------------------------------------------------- uploaded Roblox places
 * .rbxlx (XML) is read: every Part-like object becomes a solid block in the 3D client (rotation is ignored, blocks stay axis-aligned).
 * .rbxl (binary) is decoded by public/rbxl.js. Both formats also give Script / LocalScript / ModuleScript sources and Decal / Texture / MeshPart texture links.
 * Verified (check mark) and Star creators publish straight to the Games page, everyone else waits for staff approval. */
const PLACE_MAX_BOXES = 15000;
/* pull the pictures used by a game (Decal / Texture / MeshPart / Sky links) straight from Roblox and attach them to it. Best effort, runs in the background. */
const TEX_FETCH_MAX = 400;
async function fetchPlaceTextures(pl) {
  let map = null; try { map = JSON.parse(fs.readFileSync(path.join(FILES, 'place-' + pl.id + '.map.json'), 'utf8')); } catch (e) { return; }
  if (!map) return;
  const ids = new Set();
  const add = u => { u = String(u || ''); if (/^(data:image\/|\/uploads\/)/.test(u)) return; const m = u.match(/(\d{3,})/); if (m) ids.add(m[1]); };
  (map.textures || []).forEach(t => add(t.u)); (map.sky || []).forEach(add);
  pl.texMap = pl.texMap || {};
  const todo = [...ids].filter(i => !pl.texMap[i]).slice(0, TEX_FETCH_MAX);
  pl.texFetch = { state: 'running', total: todo.length, done: 0, failed: 0 }; save();
  let idx = 0;
  const worker = async () => {
    while (idx < todo.length) {
      const id = todo[idx++];
      try {
        const img = await RBXFETCH.fetchImage(id);
        if (img && img.buf.length <= 2 * 1048576) pl.texMap[id] = '/uploads/' + storeImage('data:' + img.mime + ';base64,' + img.buf.toString('base64'), 2 * 1048576);
        else pl.texFetch.failed++;
      } catch (e) { pl.texFetch.failed++; }
      pl.texFetch.done++;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  pl.texFetch.state = 'done'; save();
}

/* ---- 3D models (MeshPart shapes) ----
 * Each MeshPart's MeshId is converted to an .obj with the same converter the item importer uses (rbxconv) and kept as data/assets/place-<id>.mesh-<assetId>.obj.
 * Owners can also attach their own .obj for an asset id (Games page > Models). The 3D client draws the mesh instead of the plain block. */
const MESH_MAX = 300, MESH_BYTES = 3 * 1048576;
const meshFile = (pid, aid) => path.join(FILES, 'place-' + pid + '.mesh-' + aid + '.obj');
async function fetchPlaceModels(pl) {
  let map = null; try { map = JSON.parse(fs.readFileSync(path.join(FILES, 'place-' + pl.id + '.map.json'), 'utf8')); } catch (e) { return; }
  if (!map || !map.models) return;
  const ids = new Set(); map.models.forEach(t => { const m = String(t.u || '').match(/(\d{3,})/); if (m) ids.add(m[1]); });
  pl.meshMap = pl.meshMap || {};
  const todo = [...ids].filter(i => !pl.meshMap[i]).slice(0, MESH_MAX);
  pl.meshFetch = { state: 'running', total: todo.length, done: 0, failed: 0 }; save();
  const { convertAsset } = await import('./rbxconv/index.js');
  let idx = 0;
  const worker = async () => {
    while (idx < todo.length) {
      const id = todo[idx++];
      try {
        const c = await convertAsset(id, url => RBXFETCH.rawFetch(url));
        if (c && c.ok && c.obj && c.obj.length <= MESH_BYTES) {
          fs.writeFileSync(meshFile(pl.id, id), c.obj); pl.meshMap[id] = c.obj.length;
          if (c.texture && c.texture.bytes) { pl.texMap = pl.texMap || {}; const k = 'm' + id; if (!pl.texMap[k]) pl.texMap[k] = '/uploads/' + storeImage('data:image/' + (c.texture.ext === 'jpg' ? 'jpeg' : c.texture.ext || 'png') + ';base64,' + Buffer.from(c.texture.bytes).toString('base64'), 2 * 1048576); }   // the mesh's own colour map, used when the MeshPart has no TextureID
        } else pl.meshFetch.failed++;
      } catch (e) { pl.meshFetch.failed++; }
      pl.meshFetch.done++;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  pl.meshFetch.state = 'done'; save();
}
const { parseRbxl } = require('./public/rbxl.js');
const placeLive = x => !x.status || x.status === 'live';
const placeImg = x => x.image ? '/uploads/' + x.image : '/img/logo.png?v=22';
const placeOwner = x => x.ownerId ? db.users.find(u => u.id === x.ownerId) : null;
const placePub = x => { const o = placeOwner(x); return { id: x.id, name: x.name, imageUrl: placeImg(x), creator: x.creator, playing: MP.count(x.id) || x.playing || 0, visits: x.visits || 0,
  creatorId: x.ownerId || null, verified: o ? isVerified(o) : false, star: o ? !!o.starCreator : false, status: x.status || 'live', rejectReason: x.rejectReason || '', hasMap: !!x.hasMap, uploaded: !!x.ownerId, scripts: x.scriptCount || 0, textures: x.textureCount || 0, texFetch: x.texFetch || null, texLoaded: Object.keys(x.texMap || {}).length, models: x.modelCount || 0, modelsLoaded: Object.keys(x.meshMap || {}).length, meshFetch: x.meshFetch || null }; };
const placeFiles = id => { try { fs.readdirSync(FILES).filter(f => f.startsWith('place-' + id + '.')).forEach(f => fs.unlinkSync(path.join(FILES, f))); } catch (e) {} };
function parseRbxlx(text) {
  const boxes = [], ext = [], names = [], scripts = [], textures = [], models = [], objs = [], texts = [], partBox = {}; let spawn = null, sky = null;
  const parts = text.split('<Item class="'), num = s => { const n = parseFloat(s); return Number.isFinite(n) ? n : 0; }, r2 = n => Math.round(n * 100) / 100;
  for (let i = 1; i < parts.length && boxes.length < PLACE_MAX_BOXES; i++) {
    const seg = parts[i], cls = seg.slice(0, seg.indexOf('"'));
    if (!/^(Part|WedgePart|CornerWedgePart|TrussPart|SpawnLocation|Seat|VehicleSeat|MeshPart|UnionOperation)$/.test(cls)) continue;
    const sz = seg.match(/<Vector3 name="size">\s*<X>([^<]+)<\/X>\s*<Y>([^<]+)<\/Y>\s*<Z>([^<]+)<\/Z>/i);
    const cf = seg.match(/<CoordinateFrame name="CFrame">\s*<X>([^<]+)<\/X>\s*<Y>([^<]+)<\/Y>\s*<Z>([^<]+)<\/Z>/);
    if (!sz || !cf) continue;
    const tr = seg.match(/<float name="Transparency">([^<]+)</); if (tr && num(tr[1]) >= 0.95) continue;
    const rm = seg.match(/<CoordinateFrame name="CFrame">[\s\S]*?<R00>([^<]+)<\/R00>\s*<R01>([^<]+)<\/R01>\s*<R02>([^<]+)<\/R02>\s*<R10>([^<]+)<\/R10>\s*<R11>([^<]+)<\/R11>\s*<R12>([^<]+)<\/R12>\s*<R20>([^<]+)<\/R20>\s*<R21>([^<]+)<\/R21>\s*<R22>([^<]+)<\/R22>/);
    const rmat = rm ? rm.slice(1, 10).map(num) : [1, 0, 0, 0, 1, 0, 0, 0, 1], rotated = rmat.some((v, i) => Math.abs(v - [1, 0, 0, 0, 1, 0, 0, 0, 1][i]) > 0.0005);
    const osz = [Math.abs(num(sz[1])), Math.abs(num(sz[2])), Math.abs(num(sz[3]))];
    const aex = a => Math.abs(rmat[a * 3]) * osz[0] + Math.abs(rmat[a * 3 + 1]) * osz[1] + Math.abs(rmat[a * 3 + 2]) * osz[2];   // axis-aligned bounds of a rotated part
    const x = Math.max(-1900, Math.min(1900, num(cf[1]))), y = Math.max(-90, Math.min(1900, num(cf[2]))), z = Math.max(-1900, Math.min(1900, num(cf[3])));
    const w = Math.max(0.2, Math.min(2200, aex(0))), h = Math.max(0.2, Math.min(2200, aex(1))), d = Math.max(0.2, Math.min(2200, aex(2)));
    const co = seg.match(/<Color3uint8 name="Color3uint8">(\d+)</); const c = co ? (+co[1]) & 0xffffff : 0xa3a2a5;
    if (cls === 'SpawnLocation' && !spawn) spawn = { x: r2(x), y: r2(y + h / 2 + 3), z: r2(z) };
    const shm = seg.match(/<token name="shape">(\d+)</), shp = cls === 'WedgePart' ? 3 : cls === 'CornerWedgePart' ? 4 : (cls === 'Part' || cls === 'SpawnLocation') && shm && +shm[1] === 0 ? 1 : (cls === 'Part' || cls === 'SpawnLocation') && shm && +shm[1] === 2 ? 2 : 0, ccm = seg.match(/<bool name="CanCollide">(true|false)</);
    ext.push([rotated ? rmat.map(v => Math.round(v * 10000) / 10000) : 0, shp, tr ? r2(num(tr[1])) : 0, ccm && ccm[1] === 'false' ? 0 : 1, r2(Math.max(0.05, Math.min(2200, osz[0]))), r2(Math.max(0.05, Math.min(2200, osz[1]))), r2(Math.max(0.05, Math.min(2200, osz[2])))]);
    const bi = boxes.length, nmm = seg.match(/<string name="Name">([^<]*)</); names.push(nmm ? xmlText(nmm[1]).slice(0, 60) : '');
    boxes.push([r2(x), r2(y), r2(z), r2(w), r2(h), r2(d), r2(((c >> 16) & 255) / 255), r2(((c >> 8) & 255) / 255), r2((c & 255) / 255)]);
    const mt = cls === 'MeshPart' ? seg.match(/<Content name="TextureI[dD]">\s*<url>([^<]+)<\/url>/) : null;
    if (mt && textures.length < 1500) textures.push({ b: bi, u: xmlText(mt[1]), f: 'mesh' });
    const mi = cls === 'MeshPart' ? seg.match(/<Content name="MeshI[dD]">\s*<url>([^<]+)<\/url>/) : null;
    if (mi && models.length < 1500) models.push({ b: bi, u: xmlText(mi[1]) });
    partBox[i] = bi;
  }
  /* Decal / Texture: walk the Item nesting with a stack so each one lands on its real parent part */
  const stack = [];
  for (let i = 1; i < parts.length && textures.length < 1500; i++) {
    const seg = parts[i], cls = seg.slice(0, seg.indexOf('"')), parent = stack.length ? stack[stack.length - 1] : undefined;
    if ((cls === 'Decal' || cls === 'Texture') && parent !== undefined && parent >= 0) {
      const tu = seg.match(/<Content name="Texture">\s*<url>([^<]+)<\/url>/); if (tu) { const fm = seg.match(/<token name="Face">(\d)</); textures.push({ b: parent, u: xmlText(tu[1]), f: cls.toLowerCase(), fc: fm ? +fm[1] : 1 }); }
    }
    stack.push(partBox[i] !== undefined ? partBox[i] : -1);
    for (let n = (seg.match(/<\/Item>/g) || []).length; n > 0 && stack.length; n--) stack.pop();
  }
  /* everything else: Folders / Values / RemoteEvents / Animations / Sounds (scripts look these up), SpecialMesh shapes, and text on screens / parts */
  { const OBJ = /^(Folder|Configuration|Animation|StringValue|IntValue|NumberValue|BoolValue|RemoteEvent|RemoteFunction|BindableEvent|BindableFunction|Sound)$/, TXT = /^(TextLabel|TextButton|TextBox)$/, st = [];
    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i], cls = seg.slice(0, seg.indexOf('"')), par = st.length ? st[st.length - 1] : null, nm = seg.match(/<string name="Name">([^<]*)</), name = nm ? xmlText(nm[1]).slice(0, 60) : cls;
      const gs = k => { const m = seg.match(new RegExp('<(?:string|Content)[^>]*name="' + k + '"[^>]*>\\s*(?:<url>)?([^<]*)')); return m ? xmlText(m[1]) : ''; };
      if (OBJ.test(cls) && objs.length < 4000) {
        const o = { c: cls, n: name, p: par ? par.n : '' }, vm = seg.match(/<(?:string|int|int64|double|float|bool)\s+name="Value">([^<]*)</);
        if (vm) o.v = cls === 'BoolValue' ? vm[1] === 'true' : cls === 'StringValue' ? xmlText(vm[1]) : num(vm[1]);
        if (cls === 'Animation') o.a = gs('AnimationId'); if (cls === 'Sound') o.so = gs('SoundId'); objs.push(o);
      } else if (cls === 'SpecialMesh' && par && par.b >= 0) {
        const mi = seg.match(/<Content name="MeshId">\s*<url>([^<]+)<\/url>/), ti = seg.match(/<Content name="TextureId">\s*<url>([^<]+)<\/url>/);
        if (mi && models.length < 3000) { models.push({ b: par.b, u: xmlText(mi[1]) }); if (ti && textures.length < 3000) textures.push({ b: par.b, u: xmlText(ti[1]), f: 'mesh' }); }
      } else if (TXT.test(cls) && texts.length < 600) {
        const tm = seg.match(/<string name="Text">(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/string>/), tx = tm ? (tm[1] !== undefined ? tm[1] : xmlText(tm[2] || '')) : '';
        if (tx.trim()) { let bx = -1, scr = false; for (let k = st.length - 1; k >= 0 && k > st.length - 14; k--) { if (st[k].b >= 0) { bx = st[k].b; break; } if (st[k].cls === 'ScreenGui') { scr = true; break; } } if (bx >= 0 || scr) texts.push({ t: tx.slice(0, 200), b: bx }); }
      }
      st.push({ n: name, cls, b: partBox[i] !== undefined ? partBox[i] : -1 });
      for (let n = (seg.match(/<\/Item>/g) || []).length; n > 0 && st.length; n--) st.pop();
    } }
  for (let i = 1; i < parts.length && scripts.length < 3000; i++) {
    const seg = parts[i], cls = seg.slice(0, seg.indexOf('"'));
    if (cls === 'Sky') { const sk = ['Bk', 'Dn', 'Ft', 'Lf', 'Rt', 'Up'].map(f => { const m = seg.match(new RegExp('<Content name="Skybox' + f + '">\\s*<url>([^<]+)</url>')); return m ? xmlText(m[1]) : ''; }); if (sk.some(Boolean)) sky = sk; continue; }
    if (!/^(Script|LocalScript|ModuleScript)$/.test(cls)) continue;
    const nm = seg.match(/<string name="Name">([^<]*)</), src = seg.match(/<ProtectedString name="Source">(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/ProtectedString>/);
    if (!src) continue;
    scripts.push({ n: nm ? xmlText(nm[1]) : cls, c: cls, s: (src[1] !== undefined ? src[1] : xmlText(src[2] || '')).slice(0, 1000000), p: '' });
  }
  return { boxes, ext, names, spawn, scripts, textures, models, objs, texts, sky };
}
const xmlText = t => String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/* Roblox .mesh (v1 text, v2/v3 binary) -> Wavefront OBJ text, so it draws like any .obj */
function meshToObj(buf) {
  const head = buf.slice(0, 16).toString('latin1'); let v = [], vt = [], vn = [], faces = [];
  if (/^version 1\.0\d/.test(head)) {
    const lines = buf.toString('utf8').split(/\r?\n/), sc = /^version 1\.00/.test(head) ? 0.5 : 1;
    const nums = (lines.slice(2).join('').match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []).map(Number);
    const nf = Math.min(parseInt(lines[1], 10) || 0, 500000), n = Math.min(Math.floor(nums.length / 9), nf * 3);
    for (let i = 0; i < n; i++) { const o = i * 9; v.push([nums[o] * sc, nums[o + 1] * sc, nums[o + 2] * sc]); vn.push([nums[o + 3], nums[o + 4], nums[o + 5]]); vt.push([nums[o + 6], 1 - nums[o + 7]]); }
    for (let i = 0; i + 2 < n; i += 3) faces.push([i, i + 1, i + 2]);
  } else if (/^version [23]\.0\d/.test(head)) {
    const nl = buf.indexOf(10) + 1, ver = head[8]; let p = nl, hs, vs, nV, nF, lods = null;
    hs = buf.readUInt16LE(p); vs = buf[p + 2];
    if (ver === '2') { nV = buf.readUInt32LE(p + 4); nF = buf.readUInt32LE(p + 8); }
    else { const nLod = buf.readUInt16LE(p + 6); nV = buf.readUInt32LE(p + 8); nF = buf.readUInt32LE(p + 12); lods = nLod; }
    if (nV > 600000 || nF > 600000 || vs < 32) throw new Error('mesh too large or unsupported layout');
    p += hs; const vEnd = p + nV * vs; if (vEnd + nF * 12 > buf.length) throw new Error('truncated mesh');
    for (let i = 0; i < nV; i++) { const o = p + i * vs; v.push([buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8)]); vn.push([buf.readFloatLE(o + 12), buf.readFloatLE(o + 16), buf.readFloatLE(o + 20)]); vt.push([buf.readFloatLE(o + 24), 1 - buf.readFloatLE(o + 28)]); }
    let fCount = nF; if (lods && lods > 1) { const lo = vEnd + nF * 12; if (lo + 8 <= buf.length) fCount = Math.min(nF, buf.readUInt32LE(lo + 4)); }
    for (let i = 0; i < fCount; i++) { const o = vEnd + i * 12; faces.push([buf.readUInt32LE(o), buf.readUInt32LE(o + 4), buf.readUInt32LE(o + 8)]); }
  } else throw new Error('unsupported .mesh version (' + head.split('\n')[0].trim().slice(0, 20) + ')');
  if (!faces.length) throw new Error('no faces');
  const out = ['# converted from Roblox .mesh']; const L = a => out.push(a);
  v.forEach(a => L('v ' + a.join(' '))); vt.forEach(a => L('vt ' + a.join(' '))); vn.forEach(a => L('vn ' + a.join(' ')));
  faces.forEach(f => { if (f.every(i => i < v.length)) L('f ' + f.map(i => (i + 1) + '/' + (i + 1) + '/' + (i + 1)).join(' ')); });
  return Buffer.from(out.join('\n') + '\n');
}
const RENDERABLE_NOTE = {
  mtl: 'A .mtl only describes colours - upload the matching .obj mesh (the .mtl was stored but nothing will be drawn).',
  rbxm: 'Roblox .rbxm models cannot be drawn by Null - export the mesh as .obj (the file was stored but nothing will be drawn).',
  rbxmx: 'Roblox .rbxmx models cannot be drawn by Null - export the mesh as .obj (the file was stored but nothing will be drawn).',
  _: ''
};
function storeAssetFile(f) {
  if (!f) return null;
  const orig = String(f.name || 'asset').replace(/[^\w.\- ]/g, '_').slice(0, 80);
  const ext = (orig.split('.').pop() || '').toLowerCase();
  if (!ASSET_EXT.includes(ext)) fail(400, 'Asset file type not allowed (' + ASSET_EXT.join(', ') + ')');
  const raw = String(f.data || ''); let buf = Buffer.from(raw.slice(raw.indexOf(',') + 1), 'base64');
  if (!buf.length) fail(400, 'Asset file is empty');
  if (buf.length > 5 * 1048576) fail(400, 'Asset file too large (max 5 MB)');
  let outExt = ext, outOrig = orig, tex = null, warning = RENDERABLE_NOTE[ext] || null;
  if (ext === 'mesh') {
    try { buf = meshToObj(buf); outExt = 'obj'; warning = 'Converted the Roblox .mesh to .obj. It has no texture of its own - add one in the Texture box.'; }
    catch (e) { warning = 'Could not read that .mesh (' + e.message + '). Export it as .obj instead - the file was stored but nothing will be drawn.'; }
  }
  if (ext === 'png') {
    const t = sniffImage(buf);
    if (!t) fail(400, 'That .png is not a real image');
    tex = { buf, ext: t }; warning = 'A .png has no mesh - it was used as the TEXTURE. Add an .obj to draw something.';
  }
  if (ext === 'zip') {
    const es = readZip(buf), objE = es.filter(e => /\.obj$/i.test(e.name)).sort((a, b) => b.data.length - a.data.length)[0];
    if (!objE) fail(400, 'That .zip has no .obj mesh inside (found: ' + (es.map(e => e.name.split('/').pop()).slice(0, 6).join(', ') || 'nothing readable') + ')');
    buf = objE.data; outExt = 'obj'; outOrig = objE.name.split('/').pop().replace(/[^\w.\- ]/g, '_').slice(0, 80); warning = null;
    const te = es.filter(e => sniffImage(e.data) && e.data.length <= 3 * 1048576).sort((a, b) => b.data.length - a.data.length)[0];
    if (te) tex = { buf: te.data, ext: sniffImage(te.data) };
  }
  const name = crypto.randomBytes(16).toString('hex') + '.' + outExt;
  fs.writeFileSync(path.join(FILES, name), buf);
  return { file: name, orig: outOrig, tex, warning };
}
function takeAsset(body) {        // -> { assetFile, texture, warning }
  const a = storeAssetFile(body.assetFile); let texture = body.texture ? storeImage(body.texture, 3 * 1048576) : null, warning = null;
  if (a) { warning = a.warning; if (!texture && a.tex) { texture = crypto.randomBytes(16).toString('hex') + '.' + a.tex.ext; fs.writeFileSync(path.join(UPLOADS, texture), a.tex.buf); } delete a.tex; delete a.warning; }
  return { assetFile: a, texture, warning };
}
function delItemFiles(it) {
  try { fs.unlinkSync(path.join(UPLOADS, it.image)); } catch (e) {}
  if (it.texture) try { fs.unlinkSync(path.join(UPLOADS, it.texture)); } catch (e) {}
  if (it.assetFile) try { fs.unlinkSync(path.join(FILES, it.assetFile.file)); } catch (e) {}
}
/* turn a limited item back into a normal one: every owner keeps the item (one normal copy each), the numbered copies are removed,
 * resale listings vanish and open trades that used those copies are marked failed */
function makeNormal(it) {
  const copyIds = new Set(db.copies.filter(c => c.itemId === it.id).map(c => c.id));
  for (const c of db.copies) if (c.itemId === it.id) {
    const owner = db.users.find(u => u.id === c.ownerId);
    if (owner && !owner.inventory.includes(it.id)) owner.inventory.push(it.id);
  }
  db.copies = db.copies.filter(c => c.itemId !== it.id);
  for (const t of db.trades) if (t.status === 'pending' && [...(t.offer || []), ...(t.request || [])].some(id => copyIds.has(id))) {
    t.status = 'failed'; t.resolvedAt = Date.now(); t.reason = it.name + ' is not a limited item any more';
  }
  it.minted = 0; it.stock = 0; it.rap = 0; it.history = [];
}
function readLimited(body, it) {       // '' = normal, 'L' = Limited (resale only), 'U' = Limited U (numbered, Null sells `stock` copies)
  const prev = it.limited || '';
  const k = body.limited === undefined ? prev : String(body.limited).toUpperCase().replace('LIMITED', '').trim();
  if (!['', 'L', 'U'].includes(k)) fail(400, 'Limited must be blank, L or U');
  if (prev && !k) makeNormal(it);   // limited -> normal: works even when copies already exist
  it.limited = k || null;
  if (k === 'U') {
    const stock = body.stock === undefined ? (it.stock || 0) : Math.floor(Number(body.stock));
    if (!(stock >= 1 && stock <= 1000000)) fail(400, 'Limited U needs a stock of 1 - 1,000,000');
    if (stock < (it.minted || 0)) fail(400, 'Stock cannot be below the ' + it.minted + ' copies already made');
    it.stock = stock;
  } else it.stock = 0;
  if (it.limited === 'L') it.onSale = false;
}
function readPlacement(body, it) {
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  if (body.offset && typeof body.offset === 'object') it.offset = { x: num(body.offset.x, 0, -20, 20), y: num(body.offset.y, 0, -20, 20), z: num(body.offset.z, 0, -20, 20) };
  if (body.scale !== undefined) it.scale = num(body.scale, 0, 0, 100);
  if (body.rot !== undefined) it.rot = num(body.rot, 0, -360, 360);
  if (body.rotX !== undefined) it.rotX = num(body.rotX, 0, -360, 360);
  if (body.rotZ !== undefined) it.rotZ = num(body.rotZ, 0, -360, 360);
  if (body.arm && typeof body.arm === 'object') {   // arm pose for gear: f = forward, o = outwards, degrees
    const side = x => ({ f: num(x && x.f, 0, -180, 180), o: num(x && x.o, 0, -180, 180) });
    it.arm = { r: side(body.arm.r), l: side(body.arm.l) };
  }
  if (body.color !== undefined) it.color = /^#[0-9a-fA-F]{6}$/.test(String(body.color)) ? String(body.color) : null;
  if (body.effects !== undefined) {   // visual effects: list of ids, optional colour and intensity
    const list = Array.isArray(body.effects) ? body.effects.map(String).filter((e, i, a) => EFFECT_IDS.includes(e) && a.indexOf(e) === i) : [];
    if (list.length > MAX_EFFECTS) fail(400, 'Pick at most ' + MAX_EFFECTS + ' effects');
    it.effects = list;
  }
  if (body.fxOff && typeof body.fxOff === 'object') it.fxOff = { x: num(body.fxOff.x, 0, -10, 10), y: num(body.fxOff.y, 0, -10, 10), z: num(body.fxOff.z, 0, -10, 10) };
  if (body.fxCustom !== undefined) {   // [{id, x, y, z, k (size multiplier), anchor}] using effects from the library
    const arr = Array.isArray(body.fxCustom) ? body.fxCustom : [];
    if (arr.length > MAX_CUSTOM_FX) fail(400, 'Pick at most ' + MAX_CUSTOM_FX + ' custom effects');
    it.fxCustom = arr.filter(c => c && db.fxLib.some(e => e.id === c.id)).map(c => ({ id: String(c.id), x: num(c.x, 0, -10, 10), y: num(c.y, 0, -10, 10), z: num(c.z, 0, -10, 10), k: num(c.k, 1, 0.1, 6), anchor: FX_ANCHORS.includes(c.anchor) ? c.anchor : 'center' }));
  }
  if (body.fxColor !== undefined) it.fxColor = /^#[0-9a-fA-F]{6}$/.test(String(body.fxColor)) ? String(body.fxColor) : null;
  if (body.fxI !== undefined) it.fxI = num(body.fxI, 1, 0.2, 3);
  if (body.fxLen !== undefined) it.fxLen = num(body.fxLen, 1, 0.3, 5);   // how tall the flames are
}
function makePromo(body, admin) {
  let code = cleanText(body.code, 30).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) code = crypto.randomBytes(5).toString('hex').toUpperCase();
  if (code.length < 3) fail(400, 'Code must be at least 3 characters');
  if (db.promoCodes.some(p => p.code === code)) fail(409, 'That code already exists');
  let rewardType = String(body.rewardType || 'temps'); if (rewardType === 'currency') rewardType = 'temps';
  if (!['temps', 'tix', 'item'].includes(rewardType)) fail(400, 'Reward must be Robux, Tix or an item');
  const rewardValue = Math.floor(Number(body.rewardValue));
  if (!(rewardValue >= 1)) fail(400, rewardType === 'item' ? 'Enter the item ID' : 'Enter an amount of 1 or more');
  if (rewardType !== 'item' && rewardValue > 10000000) fail(400, 'Amount is too large');
  if (rewardType === 'item' && !db.items.some(i => i.id === rewardValue && i.status === 'approved')) fail(404, 'No approved item with that ID');
  const maxUses = Math.max(0, Math.floor(Number(body.maxUses || 0)));
  let ms = 0;
  if (body.activeSeconds) ms = Math.floor(Number(body.activeSeconds)) * 1000;            // older field name
  else if (Number(body.durationValue) > 0) {
    const u = UNIT_MS[String(body.durationUnit || 'hours').toLowerCase()]; if (!u) fail(400, 'Unit must be seconds, minutes, hours or days');
    ms = Math.floor(Number(body.durationValue)) * u;
  }
  if (ms < 0 || ms > 3650 * 86400000) fail(400, 'That time limit is out of range');
  const p = { id: nid(), code, rewardType, rewardValue, maxUses, uses: 0, createdAt: Date.now(), expiresAt: ms > 0 ? Date.now() + ms : null, active: true, claimedBy: [] };
  db.promoCodes.push(p); save(); log(admin, 'created promo code', code);
  return p;
}


/* ------------------------------------------------------- Builders Club */
const DAY_MS = 86400000;
const BC_TIERS = {
  none:       { key: 'none',       name: 'Free',       badge: '/img/bc-free.png',       daily: 0,  places: 1,   joinGroups: 5,   createGroups: 0,   bonus: 0,   share: 0.10, perks: false },
  classic:    { key: 'classic',    name: 'Classic',    badge: '/img/bc-classic.png',    daily: 15, places: 10,  joinGroups: 10,  createGroups: 10,  bonus: 100, share: 0.70, perks: true },
  turbo:      { key: 'turbo',      name: 'Turbo',      badge: '/img/bc-turbo.png',      daily: 35, places: 25,  joinGroups: 20,  createGroups: 20,  bonus: 100, share: 0.70, perks: true },
  outrageous: { key: 'outrageous', name: 'Outrageous', badge: '/img/bc-outrageous.png', daily: 60, places: 100, joinGroups: 100, createGroups: 100, bonus: 100, share: 0.70, perks: true }
};
const GROUP_COST = 100;
const USERNAME_CHANGE_COST = 500;   // Robux a player pays to change their own username
const bcKey = u => (u && BC_TIERS[u.bc] && u.bc !== 'none') ? u.bc : 'none';
const bcOf = u => BC_TIERS[bcKey(u)];
/* daily stipend: paid automatically the first time the member shows up after 24 hours */
function bcDaily(u) {
  const t = bcOf(u); if (!t.daily) return 0;
  if (u.bcLastDaily && Date.now() - u.bcLastDaily < DAY_MS) return 0;
  u.bcLastDaily = Date.now(); u.balance += t.daily; recordCredit(u, 'Builders Club Stipend', t.daily); save(); return t.daily;
}
const bcInfo = u => { const t = bcOf(u); return { tier: t.key, name: t.name, badge: t.badge, daily: t.daily, places: t.places, joinGroups: t.joinGroups, createGroups: t.createGroups,
  paidAccess: Math.round(t.share * 100), perks: t.perks, nextDaily: t.daily && u.bcLastDaily ? u.bcLastDaily + DAY_MS : null }; };
/* the old auto-made "Builders Club Hat / Gear" starter items are gone for good: delete them from the catalog and every inventory */
(function removeBcItems() {
  const ids = new Set(Object.values(db.bcItems || {}));
  db.items.forEach(i => { if (i.bcOnly) ids.add(i.id); });
  if (ids.size) {
    db.items.filter(i => ids.has(i.id)).forEach(i => { try { fs.unlinkSync(path.join(UPLOADS, i.image)); } catch (e) {} });
    db.items = db.items.filter(i => !ids.has(i.id));
    db.copies = db.copies.filter(c => !ids.has(c.itemId));
    db.users.forEach(u => { u.inventory = (u.inventory || []).filter(id => !ids.has(id)); u.wearing = (u.wearing || []).filter(id => !ids.has(id)); });
    db.promoCodes = db.promoCodes.filter(x => !(x.rewardType === 'item' && ids.has(x.rewardValue)));
    console.log('  Removed ' + ids.size + ' Builders Club starter item(s).');
  }
  delete db.bcItems;
})();
db.groups = db.groups || []; db.threads = db.threads || [];
db.users.forEach(u => { if (u.bc && !BC_TIERS[u.bc]) u.bc = null; });
save();

/* ----------------------------------------------------------------- forums */
const FORUM_CATS = [
  { name: 'Null', forums: [
    { id: 'all-things', name: 'All Things Null', desc: 'The area for discussions purely about Null \u2013 the features, the games, and community news.' },
    { id: 'help', name: 'Help (Technical Support and Account Issues)', desc: 'Seeking account or technical help? Post your questions here.' },
    { id: 'suggestions', name: 'Suggestions & Ideas', desc: 'Do you have a suggestion and ideas for Null? Share your feedback here.' },
    { id: 'events', name: 'Null Events & Contests', desc: 'Check here to see the crazy things Null is doing. Contest information can be found here. Discuss those events here!' } ] },
  { name: 'Club Houses', forums: [
    { id: 'talk', name: 'Null Talk', desc: 'A popular hangout where Null members talk about various topics.' },
    { id: 'off-topic', name: 'Off Topic', desc: 'When no other forum makes sense for your post, Off Topic will help it make even less sense.' },
    { id: 'clans', name: 'Clans & Guilds', desc: "Talk about what's going on in your Clans, Groups, Companies, and Guilds, and about the Groups feature in general." },
    { id: 'deal', name: "Let's Make a Deal", desc: 'A fast paced community dedicated to mastering the Limited Trades and Sales market, and divining the subtleties of the Null Currency Exchange.' } ] }
];
const FORUM_IDS = FORUM_CATS.reduce((a, c) => a.concat(c.forums.map(f => f.id)), []);
const lastPostOf = th => th.posts[th.posts.length - 1];
const userName = id => { const x = db.users.find(u => u.id === id); return x ? x.username : 'Deleted'; };
const threadRow = th => { const lp = lastPostOf(th); return { id: th.id, title: th.title, author: userName(th.authorId), authorId: th.authorId, createdAt: th.createdAt,
  replies: th.posts.length - 1, last: { t: lp.at, user: userName(lp.authorId) }, pinned: !!th.pinned, locked: !!th.locked }; };
const groupRow = (gr, viewer) => ({ id: gr.id, name: gr.name, description: gr.description, emblem: gr.emblem ? '/uploads/' + gr.emblem : null, members: gr.members.length,
  owner: userName(gr.ownerId), ownerId: gr.ownerId, createdAt: gr.createdAt, isMember: !!(viewer && gr.members.includes(viewer.id)), isOwner: !!(viewer && gr.ownerId === viewer.id),
  verified: !!gr.verified, joinMode: gr.joinMode === 'closed' ? 'closed' : 'open', shopEnabled: !!gr.shopEnabled, shopLocked: !!gr.shopLocked,
  funds: viewer && gr.ownerId === viewer.id ? (gr.funds || 0) : undefined });
/* member cards: name + avatar data (the page draws the avatar picture from colours + worn items). Owner first, then in join order */
function groupMembers(gr, offset, limit) {
  const ids = [gr.ownerId].concat(gr.members.filter(id => id !== gr.ownerId));
  const rows = [];
  for (let k = offset; k < ids.length && rows.length < limit; k++) {
    const mu = db.users.find(x => x.id === ids[k]); if (!mu || isBanned(mu)) continue;
    rows.push({ id: mu.id, username: mu.username, verified: isVerified(mu), isOwner: mu.id === gr.ownerId, colors: mu.colors || {},
      wearing: (mu.wearing || []).map(i => db.items.find(x => x.id === i)).filter(Boolean).map(i => pubItem(i, true, true)), next: k + 1 });
  }
  return { members: rows, total: gr.members.length, next: rows.length ? rows[rows.length - 1].next : offset, hasMore: rows.length ? rows[rows.length - 1].next < ids.length : false };
}
const groupsJoined = u => db.groups.filter(g => g.members.includes(u.id)).length;
const groupsOwned = u => db.groups.filter(g => g.ownerId === u.id).length;

/* ------------------------------------------------------------ Discord OAuth2 */
/* Flow: /auth/discord?mode=signup|login|link  ->  discord.com consent  ->  /auth/discord/callback
 *  signup: verified Discord identity is parked in dPending (cookie "dpend") and consumed by POST /api/signup
 *  login:  a verified-linked account is logged straight in
 *  link:   an existing account (just passed the password step, or logged in) is bound to the verified Discord identity */
const dStates = new Map(), dPending = new Map(), dLink = new Map();
setInterval(() => { const n = Date.now(); for (const m of [dStates, dPending, dLink]) for (const [k, v] of m) if (n > v.exp) m.delete(k); }, 60000).unref();
const peekPending = req => { const t = parseCookies(req).dpend; const v = t && dPending.get(t); return v && Date.now() < v.exp ? Object.assign({ token: t }, v) : null; };
const takePending = peekPending;
function baseUrl(req) {
  if (config.publicUrl) return String(config.publicUrl).trim().replace(/\/+$/, '');
  const proto = (config.trustProxy && req.headers['x-forwarded-proto']) ? String(req.headers['x-forwarded-proto']).split(',')[0].trim() : 'http';
  return proto + '://' + (config.trustProxy && req.headers['x-forwarded-host'] ? req.headers['x-forwarded-host'] : req.headers.host);
}
const redirect = (res, loc, cookies) => { const h = { Location: loc, 'Cache-Control': 'no-store' }; if (cookies && cookies.length) h['Set-Cookie'] = cookies; res.writeHead(302, h); res.end(); };
const dBack = (mode, code) => (mode === 'signup' ? '/signup' : '/login') + '?derr=' + code;

async function discordAuth(req, res, url) {
  const p = url.pathname, ip = clientIp(req);
  if (!discordOn()) return redirect(res, '/login?derr=off');
  if (limited('da:' + ip, 40, 600000)) return redirect(res, '/login?derr=rate');
  const clear = [cookieStr('dstate', '', 0)];
  if (p === '/auth/discord') {
    const mode = ['signup', 'login', 'link'].includes(url.searchParams.get('mode')) ? url.searchParams.get('mode') : 'login';
    let uid = null;
    if (mode === 'link') {
      const lt = parseCookies(req).dlink, l = lt && dLink.get(lt);
      if (l && Date.now() < l.exp) uid = l.uid; else { const u = getUser(req); if (u) uid = u.id; }
      if (!uid) return redirect(res, '/login?derr=expired');
    }
    const state = crypto.randomBytes(24).toString('hex');
    dStates.set(state, { mode, uid, exp: Date.now() + 10 * 60000 });
    const q = new URLSearchParams({ client_id: DISCORD.id, response_type: 'code', redirect_uri: baseUrl(req) + '/auth/discord/callback',
      scope: DISCORD.guildId ? 'identify guilds' : 'identify', state, prompt: 'consent' });
    return redirect(res, DISCORD.authUrl + '?' + q, [cookieStr('dstate', state, 600)]);
  }
  /* callback */
  const state = url.searchParams.get('state') || '', st = dStates.get(state); dStates.delete(state);
  if (!st || Date.now() > st.exp || parseCookies(req).dstate !== state) return redirect(res, '/login?derr=state', clear);
  const mode = st.mode;
  if (url.searchParams.get('error') || !url.searchParams.get('code')) return redirect(res, dBack(mode, 'denied'), clear);
  let du;
  try {
    const tr = await fetch(DISCORD.api + '/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: DISCORD.id, client_secret: DISCORD.secret, grant_type: 'authorization_code', code: url.searchParams.get('code'),
        redirect_uri: baseUrl(req) + '/auth/discord/callback' }) });
    if (!tr.ok) throw new Error('token ' + tr.status + ' ' + (await tr.text()).slice(0, 200) + ' (redirect_uri sent: ' + baseUrl(req) + '/auth/discord/callback)');
    const tok = (await tr.json()).access_token; const H = { Authorization: 'Bearer ' + tok };
    const ur = await fetch(DISCORD.api + '/users/@me', { headers: H }); if (!ur.ok) throw new Error('user ' + ur.status);
    du = await ur.json();
    if (DISCORD.guildId) {
      const gr = await fetch(DISCORD.api + '/users/@me/guilds', { headers: H }); if (!gr.ok) throw new Error('guilds ' + gr.status);
      if (!(await gr.json()).some(x => x.id === DISCORD.guildId)) return redirect(res, dBack(mode, 'noguild'), clear);
    }
  } catch (e) { console.error('Discord OAuth failed:', e.message); return redirect(res, dBack(mode, 'failed'), clear); }
  if (!du || !/^\d{17,20}$/.test(String(du.id))) return redirect(res, dBack(mode, 'failed'), clear);
  const dId = String(du.id);
  const dName = cleanText(du.discriminator && du.discriminator !== '0' ? du.username + '#' + du.discriminator : du.username, 37).replace(/[^A-Za-z0-9_.#]/g, '') || ('user' + dId.slice(-4));
  const owner = db.users.find(u => u.discordId === dId && u.discordVerified);

  if (mode === 'signup') {
    if (owner) return redirect(res, '/signup?derr=taken', clear);
    const t = crypto.randomBytes(24).toString('hex'); dPending.set(t, { id: dId, username: dName, exp: Date.now() + 20 * 60000 });
    return redirect(res, '/signup?discord=ok', clear.concat(cookieStr('dpend', t, 1200)));
  }
  if (mode === 'login') {
    if (!owner) return redirect(res, '/login?derr=nolink', clear);
    if (isBanned(owner)) return redirect(res, '/login?derr=banned', clear);
    startSession(res, owner); res.setHeader('Set-Cookie', [].concat(res.getHeader('Set-Cookie') || [], clear));
    return redirect(res, '/');
  }
  /* link */
  const u = db.users.find(x => x.id === st.uid);
  if (!u) return redirect(res, '/login?derr=expired', clear);
  if (owner && owner.id !== u.id) return redirect(res, '/login?derr=taken', clear);
  /* an old, never-verified self-typed claim to this ID loses to the real owner */
  db.users.forEach(x => { if (x.id !== u.id && x.discordId === dId && !x.discordVerified) { x.discordId = ''; x.discordUsername = ''; } });
  u.discordId = dId; u.discordUsername = dName; u.discordVerified = true; save();
  if (isConfigAdmin(u) && u.role !== 'owner') { u.role = 'owner'; save(); }
  if (isBanned(u)) return redirect(res, '/login?derr=banned', clear);
  startSession(res, u); res.setHeader('Set-Cookie', [].concat(res.getHeader('Set-Cookie') || [], clear, cookieStr('dlink', '', 0)));
  return redirect(res, '/settings?discord=linked');
}

/* ------------------------------------------------------------------- API */

/* ------------------------------------------------------------------ OWNER PANEL (separate from /admin)
 * Its own password that only the server owner knows. It is NOT a normal account password and does not depend on roles.
 * Set it with:  node set-owner-password.js   (stores a scrypt hash in data/owner.json)   or the OWNER_PASSWORD env variable. */
const OWNER_FILE = path.join(DATA, 'owner.json');
const OWNER_PATH = '/' + String(E.OWNER_PATH || config.ownerPath || 'owner').replace(/^\/+|\/+$/g, '');
const ownerSessions = new Map();   // token hash -> expiry (memory only: a restart logs the owner out)
const OWNER_TTL = 2 * 3600000;
function ownerStored() { try { return JSON.parse(fs.readFileSync(OWNER_FILE, 'utf8')); } catch (e) { return null; } }
const ownerEnv = () => (E.OWNER_PASSWORD ? String(E.OWNER_PASSWORD) : '');
const ownerConfigured = () => !!(ownerEnv() || ownerStored());
async function ownerCheck(pw) {
  pw = String(pw || '');
  const env = ownerEnv();
  if (env) { const a = crypto.createHash('sha256').update(pw).digest(), b = crypto.createHash('sha256').update(env).digest(); return crypto.timingSafeEqual(a, b); }
  const st = ownerStored(); if (!st || !st.hash) return false;
  return checkPw(pw, st.hash);
}
function ownerAuthed(req) {
  const tok = parseCookies(req).tex_owner; if (!tok) return false;
  const k = sha(tok), exp = ownerSessions.get(k);
  if (!exp || Date.now() > exp) { ownerSessions.delete(k); return false; }
  ownerSessions.set(k, Date.now() + OWNER_TTL); return true;
}
const OWNER_ACTOR = { username: '[Owner panel]' };
const ownerUserRow = u => ({ id: u.id, username: u.username, discordId: u.discordId, discordUsername: u.discordUsername, discordVerified: !!u.discordVerified, role: u.role, roleLabel: ROLE_LABEL[u.role], verified: !!u.verified, banned: isBanned(u) ? u.banned : null,
  createdAt: u.createdAt, lastSeen: u.lastSeen || null, items: (u.inventory || []).length, discord: u.discordUsername || '', configLocked: isConfigAdmin(u) });
/* change a user's ID everywhere it is referenced (optionally swapping with whoever has the target ID) */
function changeUserId(u, newId, swap) {
  if (!Number.isInteger(newId) || newId < 1 || newId > 999999999) fail(400, 'ID must be a whole number between 1 and 999999999');
  if (newId === u.id) return;
  const other = db.users.find(x => x.id === newId);
  if (other && !swap) fail(409, 'ID ' + newId + ' already belongs to ' + other.username + ' - tick "swap" to trade IDs with them');
  const old = u.id, TMP = -1;
  const remap = (from, to) => {
    db.users.forEach(x => { x.following = (x.following || []).map(i => i === from ? to : i); });
    (db.copies || []).forEach(c => { if (c.ownerId === from) c.ownerId = to; });
    (db.items || []).forEach(i => { if (i.creatorId === from) i.creatorId = to; });
    (db.groups || []).forEach(gr => { if (gr.ownerId === from) gr.ownerId = to; gr.members = (gr.members || []).map(i => i === from ? to : i); });
    (db.threads || []).forEach(t => { if (t.authorId === from) t.authorId = to; (t.posts || []).forEach(po => { if (po.authorId === from) po.authorId = to; }); });
    (db.promoCodes || []).forEach(pc => { pc.claimedBy = (pc.claimedBy || []).map(i => i === from ? to : i); });
    Object.keys(db.sessions || {}).forEach(k => { if (db.sessions[k].uid === from) db.sessions[k].uid = to; });
  };
  const target = other;
  if (target) { remap(newId, TMP); target.id = TMP; }
  remap(old, newId); u.id = newId;
  if (target) { remap(TMP, old); target.id = old; }
  db.nextUserId = Math.max(db.nextUserId || 1, newId + 1, old + 1);
}
async function ownerApi(req, res, url, m, p, body) {
  const ip = clientIp(req);
  if (m === 'GET' && p === '/api/owner/status') return send(res, 200, { configured: ownerConfigured(), authed: ownerAuthed(req), envLocked: !!ownerEnv(), roles: ROLES.map(r => ({ role: r, label: ROLE_LABEL[r] })) });
  if (m === 'POST' && p === '/api/owner/login') {
    if (!ownerConfigured()) fail(503, 'No owner password is set yet. Run set-owner-password.bat (or: node set-owner-password.js) on the server.');
    if (limited('ownerlogin:' + ip, 5, 15 * 60000)) fail(429, 'Too many tries. Wait 15 minutes.');
    const ok = await ownerCheck(body.password);
    if (!ok) { await new Promise(r => setTimeout(r, 700)); fail(403, 'Wrong password'); }
    const tok = crypto.randomBytes(32).toString('hex'); ownerSessions.set(sha(tok), Date.now() + OWNER_TTL);
    log(OWNER_ACTOR, 'owner login', ip);
    return send(res, 200, { ok: true }, { 'Set-Cookie': `tex_owner=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${OWNER_TTL / 1000}` + (config.secureCookies ? '; Secure' : '') });
  }
  if (m === 'POST' && p === '/api/owner/logout') { const t = parseCookies(req).tex_owner; if (t) ownerSessions.delete(sha(t)); return send(res, 200, { ok: true }, { 'Set-Cookie': 'tex_owner=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }); }
  if (!ownerAuthed(req)) fail(401, 'Owner login required', { code: 'owner' });

  if (m === 'GET' && p === '/api/owner/users') {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const rows = db.users.filter(u => !q || String(u.id) === q.replace(/^#/, '') || u.usernameLower.includes(q) || String(u.discordUsername || '').toLowerCase().includes(q))
      .sort((a, b) => a.id - b.id).slice(0, 200).map(ownerUserRow);
    return send(res, 200, { users: rows, total: db.users.length });
  }
  if (m === 'GET' && p === '/api/owner/log') return send(res, 200, { log: db.logs.filter(l => l.admin === OWNER_ACTOR.username).slice(0, 100) });
  if (m === 'POST' && p === '/api/owner/password') {
    if (ownerEnv()) fail(400, 'The password comes from the OWNER_PASSWORD environment variable - change it there.');
    if (!(await ownerCheck(body.current))) fail(403, 'Current password is wrong');
    const np = String(body.password || ''); if (np.length < 10) fail(400, 'Use at least 10 characters');
    fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(OWNER_FILE, JSON.stringify({ hash: await hashPw(np), at: Date.now() }));
    ownerSessions.clear(); log(OWNER_ACTOR, 'changed owner password', ''); return send(res, 200, { ok: true });
  }
  let g;
  if (m === 'POST' && (g = p.match(/^\/api\/owner\/users\/(\d+)\/(update|password|logout)$/))) {
    const u = db.users.find(x => x.id === +g[1]); if (!u) fail(404, 'No such user');
    if (g[2] === 'logout') { killSessions(u.id); save(); log(OWNER_ACTOR, 'forced logout', u.username); return send(res, 200, { user: ownerUserRow(u) }); }
    if (g[2] === 'password') {
      const np = String(body.password || ''); if (np.length < 8 || np.length > 200) fail(400, 'Password must be 8-200 characters');
      u.passHash = await hashPw(np); killSessions(u.id); save(); log(OWNER_ACTOR, 'set password', u.username); return send(res, 200, { user: ownerUserRow(u) });
    }
    const notes = [], oldName = u.username, oldId = u.id;
    if (body.username !== undefined && String(body.username) !== u.username) {
      const nn = cleanText(body.username, 20);
      if (!/^[A-Za-z0-9_]{3,20}$/.test(nn)) fail(400, 'Username must be 3-20 letters, numbers or underscores');
      if (db.users.some(x => x.id !== u.id && x.usernameLower === nn.toLowerCase())) fail(409, 'That username is taken');
      u.username = nn; u.usernameLower = nn.toLowerCase(); notes.push('username ' + oldName + ' -> ' + nn);
    }
    if (body.role !== undefined && body.role !== u.role) {
      if (!ROLES.includes(body.role)) fail(400, 'Unknown role');
      if (isConfigAdmin(u) && body.role !== 'owner') fail(400, 'This account is listed as an Owner in config.json / ADMINS and is re-promoted on every start - remove it from there first');
      notes.push('role ' + u.role + ' -> ' + body.role); u.role = body.role;
    }
    if (body.verified !== undefined && !!body.verified !== !!u.verified) { u.verified = !!body.verified; notes.push(u.verified ? 'verified' : 'unverified'); }
    if (body.newId !== undefined && body.newId !== '' && Number(body.newId) !== u.id) { changeUserId(u, Math.floor(Number(body.newId)), !!body.swap); notes.push('id ' + oldId + ' -> ' + u.id + (body.swap ? ' (swap)' : '')); }
    if (notes.length) { save(); log(OWNER_ACTOR, 'edited user #' + oldId, notes.join(', ')); }
    return send(res, 200, { user: ownerUserRow(u) });
  }
  fail(404, 'Unknown owner route');
}
/* ------------------------------------------------------------ item trading
 * Players trade LIMITED copies only (db.copies), up to TRADE_SLOTS on each side, plus an optional Robux amount per side.
 * The person who RECEIVES Robux keeps (100 - TRADE_FEE*100)% of it. A trade is a request: nothing moves until the receiver accepts.
 * db.trades: { id, fromId, toId, offer:[copyId], request:[copyId], offerRobux, requestRobux, status, createdAt, resolvedAt, reason }
 * status: pending | accepted | declined | cancelled | expired | failed (an item changed hands / was removed before it was accepted) */
const TRADE_FEE = 0.30, TRADE_SLOTS = 4, TRADE_TTL = 1 * DAY_MS, MAX_OUTBOUND_TRADES = 25;
const tradeStatus = t => (t.status === 'pending' && Date.now() > t.createdAt + TRADE_TTL) ? 'expired' : t.status;
function tradeCheck(t, sendOnly) {       // null = fine, otherwise { msg, dead } (dead = this trade can never go through)
  const from = db.users.find(x => x.id === t.fromId), to = db.users.find(x => x.id === t.toId);
  if (!from || !to || isBanned(from) || isBanned(to)) return { msg: 'One of the traders is no longer available', dead: true };
  const chk = (ids, owner) => {
    for (const cid of ids) {
      const cp = db.copies.find(c => c.id === cid), it = cp && db.items.find(i => i.id === cp.itemId);
      if (!cp || !it || !it.limited) return { msg: 'Only limited items can be traded', dead: true };
      if (cp.ownerId !== owner.id) return { msg: owner.username + ' no longer owns ' + it.name + ' #' + cp.serial, dead: true };
      if (cp.price) return { msg: it.name + ' #' + cp.serial + ' is for sale - take it off sale before trading it', dead: false };
    }
    return null;
  };
  const bad = chk(t.offer, from) || chk(t.request, to); if (bad) return bad;
  if (from.balance < t.offerRobux) return { msg: sendOnly ? 'You do not have enough Robux for that offer' : from.username + ' does not have enough Robux right now', dead: false };
  if (!sendOnly && to.balance < t.requestRobux) return { msg: 'You do not have enough Robux to accept this trade', dead: false };
  return null;
}
function tradeCopyView(cid) {
  const cp = db.copies.find(c => c.id === cid), it = cp && db.items.find(i => i.id === cp.itemId);
  return it ? Object.assign(pubItem(it, false, false), { copyId: cp.id, serial: cp.serial, listed: !!cp.price }) : null;
}
function tradeView(t, me) {
  const inbound = t.toId === me.id, pid = inbound ? t.fromId : t.toId;
  return { id: t.id, status: tradeStatus(t), createdAt: t.createdAt, resolvedAt: t.resolvedAt || null, expiresAt: t.createdAt + TRADE_TTL, reason: t.reason || '',
    direction: inbound ? 'inbound' : 'outbound', partner: { id: pid, username: userName(pid) }, fee: TRADE_FEE,
    offer: { items: t.offer.map(tradeCopyView).filter(Boolean), robux: t.offerRobux },
    request: { items: t.request.map(tradeCopyView).filter(Boolean), robux: t.requestRobux } };
}
function settleTrades() {                // lazily close trades that expired or can no longer happen
  let changed = false;
  db.trades.forEach(t => {
    if (t.status !== 'pending') return;
    if (tradeStatus(t) === 'expired') { t.status = 'expired'; t.resolvedAt = t.createdAt + TRADE_TTL; changed = true; return; }
    const e = tradeCheck(t); if (e && e.dead) { t.status = 'failed'; t.resolvedAt = Date.now(); t.reason = e.msg; changed = true; }
  });
  if (changed) save();
}
/* ------------------------------------------------------------ group ads
 * A group owner buys an ad for their group: a BANNER (728x90, shown above most pages) or a SKYSCRAPER (160x600, shown on the sides of the home page).
 * Ads cost Robux per day (AD_PRICE), are reviewed by staff (status pending > approved / rejected, rejected = refunded) and the run time starts when approved.
 * db.ads: { id, groupId, ownerId, kind, image, days, price, status, rejectReason, createdAt, approvedAt, runUntil, views, clicks } */
const AD_KINDS = { banner: { w: 728, h: 90, price: 100 }, skyscraper: { w: 160, h: 600, price: 150 } };
const AD_MAX_DAYS = 7, AD_MAX_OPEN = 3;
const adLive = a => a.status === 'approved' && a.runUntil > Date.now();
function imageSize(buf) {                // width/height of a PNG, GIF, JPEG or WEBP
  try {
    if (buf[0] === 0x89) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.slice(0, 3).toString() === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf[0] === 0xff) { let i = 2; while (i < buf.length) { if (buf[i] !== 0xff) { i++; continue; } const mk = buf[i + 1]; if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + buf.readUInt16BE(i + 2); } }
    if (buf.slice(0, 4).toString() === 'RIFF') {
      const t = buf.slice(12, 16).toString();
      if (t === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (t === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
      if (t === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    }
  } catch (e) { /* fall through */ }
  return null;
}
function adPub(a, forOwner) {
  const gr = db.groups.find(x => x.id === a.groupId);
  const o = { id: a.id, groupId: a.groupId, group: gr ? gr.name : '(deleted group)', kind: a.kind, imageUrl: '/uploads/' + a.image };
  if (forOwner) Object.assign(o, { days: a.days, price: a.price, status: a.status === 'approved' && !adLive(a) ? 'finished' : a.status, rejectReason: a.rejectReason || '', createdAt: a.createdAt, runUntil: a.runUntil || null, views: a.views || 0, clicks: a.clicks || 0 });
  return o;
}
function adRefund(a) { const u = db.users.find(x => x.id === a.ownerId); if (u) { u.balance += a.price; recordCredit(u, 'Ad Refund', a.price); } }
/* ----------------------------------------------------------------- backup: export / import everything (Admin > Backup, Owner only)
 * The zip holds db.json (users, items, groups, forums, sessions, ...), uploads/ (thumbnails + textures), assets/ (raw mesh files) and owner.json.
 * It contains password hashes, so only an Owner can export or import it. Import adds / overwrites files and replaces the database in place. */
const BACKUP = require('./backup');
const BACKUP_MAX = 1024 * 1048576;                                   // biggest zip accepted by an import (1 GB)
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'That zip is too big (limit ' + Math.round(limit / 1048576) + ' MB)')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function listDataFiles() {                                           // everything worth backing up inside DATA, as { name, full }
  const out = [];
  const walk = (dir, prefix) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const en of ents) {
      const rel = prefix + en.name, full = path.join(dir, en.name);
      if (en.isDirectory()) { walk(full, rel + '/'); continue; }
      if (!en.isFile()) continue;
      if (rel === 'db.json' || /\.tmp$/i.test(rel) || /^db\.backup/i.test(rel) || /\.zip$/i.test(rel)) continue;
      if (rel === 'owner.json' || /^uploads\/[a-f0-9]{32}\.(png|jpg|gif|webp)$/.test(rel) || /^assets\/[\w.\-]+$/.test(rel)) out.push({ name: rel, full });
    }
  };
  walk(DATA, ''); return out;
}
async function backupApi(req, res, m, p) {
  const admin = needUser(req); if (userRank(admin) < 4) fail(403, 'Only the Owner can export or import data', { code: 'perm' });
  if (m === 'GET' && p === '/api/admin/export') {
    if (limited('bkx:' + admin.id, 6, 600000)) fail(429, 'Slow down - too many exports. Try again in a few minutes.');
    const files = [], list = listDataFiles();
    files.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify({ app: 'aquaration', format: 1, exportedAt: new Date().toISOString(), exportedBy: admin.username, users: db.users.length, items: db.items.length, files: list.length }, null, 2)) });
    files.push({ name: 'db.json', data: Buffer.from(JSON.stringify(db)) });
    for (const f of list) { try { files.push({ name: f.name, data: fs.readFileSync(f.full) }); } catch (e) { /* file vanished: skip */ } }
    const zip = BACKUP.makeZip(files); log(admin, 'exported all data', files.length + ' files');
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Content-Disposition': 'attachment; filename="aquaration-backup-' + new Date().toISOString().slice(0, 10) + '.zip"', 'Cache-Control': 'no-store' });
    return res.end(zip);
  }
  if (m === 'POST' && p === '/api/admin/import') {
    if (!/^application\/(zip|x-zip-compressed|octet-stream)/i.test(req.headers['content-type'] || '')) fail(415, 'Send the backup .zip file');
    if (limited('bki:' + admin.id, 5, 600000)) fail(429, 'Slow down - too many imports. Try again in a few minutes.');
    const raw = await readRaw(req, BACKUP_MAX); let entries;
    try { entries = BACKUP.readZip(raw); } catch (e) { fail(400, e.message); }
    const dbEntry = entries.find(x => x.name === 'db.json'); if (!dbEntry) fail(400, 'This zip has no db.json - it is not a Null backup');
    let imp; try { imp = JSON.parse(dbEntry.data.toString('utf8')); } catch (e) { fail(400, 'db.json inside the zip is damaged'); }
    if (!imp || typeof imp !== 'object' || Array.isArray(imp) || !Array.isArray(imp.users)) fail(400, 'db.json does not look like a Null database');
    if (!imp.users.some(u => u && (rankOf(u.role) >= 4 || isConfigAdmin(u)))) fail(400, 'This backup has no Owner account - importing it would lock you out of the panel');
    const keepTok = parseCookies(req).tsid, me = { id: admin.id, name: admin.usernameLower };
    let nf = 0, skipped = 0, ownerData = null; const writes = [];
    for (const en of entries) {
      if (en.name === 'db.json' || en.name === 'manifest.json') continue;
      if (en.name === 'owner.json') { try { JSON.parse(en.data.toString('utf8')); ownerData = en.data; } catch (e) { skipped++; } continue; }
      if (/^uploads\/[a-f0-9]{32}\.(png|jpg|gif|webp)$/.test(en.name) || /^assets\/[\w.\-]+$/.test(en.name)) writes.push(en); else skipped++;
    }
    try { fs.copyFileSync(DB_FILE, path.join(DATA, 'db.backup-before-import-' + Date.now() + '.json')); } catch (e) { /* nothing to back up yet */ }
    fs.mkdirSync(UPLOADS, { recursive: true }); fs.mkdirSync(FILES, { recursive: true });
    for (const en of writes) { fs.writeFileSync(path.join(DATA, en.name), en.data); nf++; }
    if (ownerData) fs.writeFileSync(OWNER_FILE, ownerData);
    /* swap the database in place (the multiplayer module and everything else keeps pointing at the same object) */
    Object.keys(db).forEach(k => { delete db[k]; }); Object.assign(db, imp);
    db.users = db.users || []; db.items = db.items || []; db.sessions = db.sessions || {}; db.logs = db.logs || []; db.settings = db.settings || {}; db.nextId = db.nextId || 1;
    migrate(); db.groups = db.groups || []; db.threads = db.threads || []; db.users.forEach(u => { if (u.bc && !BC_TIERS[u.bc]) u.bc = null; });
    let stay = false;                                                    // keep the importing Owner logged in when they exist in the backup
    const same = db.users.find(u => u.id === me.id && u.usernameLower === me.name);
    if (same && keepTok) { db.sessions[sha(keepTok)] = { uid: same.id, exp: Date.now() + SESSION_MS }; stay = true; }
    log(same || { username: admin.username }, 'imported all data', db.users.length + ' users, ' + db.items.length + ' items, ' + nf + ' files');
    saveNow();
    return send(res, 200, { ok: true, users: db.users.length, items: db.items.length, files: nf, skipped, stayLoggedIn: stay });
  }
  fail(404, 'Not found');
}

async function api(req, res, url) {
  const m = req.method, p = url.pathname;
  if (p === '/api/admin/export' || p === '/api/admin/import') return await backupApi(req, res, m, p);   // raw zip in / out, handled before the JSON body parser
  let body = {};
  if (m === 'POST') {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) fail(415, 'JSON only');
    body = await readBody(req, 14 * 1048576);
  }
  if (p.startsWith('/api/owner/')) return ownerApi(req, res, url, m, p, body);
  let g;

  /* ---- public ---- */
  if (m === 'GET' && p === '/api/stats') return send(res, 200, { users: db.users.length, announcement: db.settings.announcement || '' });
  if (m === 'POST' && p === '/api/me/username') {
    const u = needUser(req);
    if (isBanned(u)) fail(403, 'This account cannot change its username');
    const nn = cleanText(body.username, 20);
    if (!/^[A-Za-z0-9_]{3,20}$/.test(nn)) fail(400, 'Username must be 3-20 letters, numbers or underscores');
    if (nn === u.username) fail(400, 'That is already your username');
    if (!isNameOk(nn)) fail(400, 'That username is not allowed - please pick a different one');
    const low = nn.toLowerCase();
    if (db.users.some(x => x.id !== u.id && x.usernameLower === low)) fail(409, 'That username is taken');
    if (RESERVED.includes(low)) fail(400, 'That username is reserved');
    if (CONFIG_ADMINS.includes(low) || isConfigAdmin(u)) fail(403, 'This name is tied to the Owner list in config.json - ask an Owner to change it from the admin panel');
    if (u.balance < USERNAME_CHANGE_COST) fail(402, 'Changing your username costs R$ ' + USERNAME_CHANGE_COST + ' and you do not have enough Robux');
    if (limited('un:' + u.id, 5, 3600000)) fail(429, 'You changed your username a lot just now - try again in an hour');   // only counts real changes, typos are free
    const old = u.username;
    u.balance -= USERNAME_CHANGE_COST;
    u.username = nn; u.usernameLower = low;
    u.previousNames = (u.previousNames || []).concat({ name: old, at: Date.now() }).slice(-20);
    db.items.forEach(i => { if (i.creatorId === u.id && !i.groupId) i.creatorName = nn; });   // items you made show the new name
    recordDebit(u, 'Username Change', USERNAME_CHANGE_COST, old + ' -> ' + nn);
    log(u, 'changed username', old + ' -> ' + nn);
    save(); return send(res, 200, { user: ownUser(u), balance: u.balance });
  }
  if (m === 'GET' && p === '/api/me') { const u = getUser(req); const paid = u ? bcDaily(u) : 0; return send(res, 200, { user: u ? ownUser(u) : null, dailyPaid: paid, usernameCost: USERNAME_CHANGE_COST, dailyIn: u ? Math.max(0, (u.dailyAt || 0) + DAILY_MS - Date.now()) : 0, dailyAmount: DAILY_ROBUX, bgCost: BG_COST }); }
  const BASEPLATE = () => ({ id: 0, name: 'Baseplate', imageUrl: '/img/logo.png?v=22', creator: 'Null', playing: MP.count(0), visits: 0, uploaded: false });
  if (m === 'GET' && p === '/api/places') return send(res, 200, { places: [BASEPLATE()].concat(db.places.filter(placeLive).map(placePub)) });
  if (m === 'GET' && p === '/api/places/mine') { const u = needUser(req); return send(res, 200, { places: db.places.filter(x => x.ownerId === u.id).map(placePub) }); }
  if (m === 'GET' && (g = p.match(/^\/api\/places\/(\d+)\/info$/))) {
    if (+g[1] === 0) return send(res, 200, { id: 0, name: 'Baseplate', creator: 'Null' });
    const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
    if (!placeLive(pl)) { const u = getUser(req); if (!u || (u.id !== pl.ownerId && !isStaff(u))) fail(404, 'No such game'); }
    return send(res, 200, { id: pl.id, name: pl.name, creator: pl.creator });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/places\/(\d+)\/map$/))) {
    const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
    if (!placeLive(pl)) { const u = getUser(req); if (!u || (u.id !== pl.ownerId && !isStaff(u))) fail(404, 'No such game'); }
    let map = null; try { map = JSON.parse(fs.readFileSync(path.join(FILES, 'place-' + pl.id + '.map.json'), 'utf8')); } catch (e) {}
    return send(res, 200, { boxes: map ? map.boxes : null, names: map && map.names ? map.names : [], placeId: pl.id, spawn: map ? map.spawn : null, scripts: map && map.scripts ? map.scripts : [], textures: map && map.textures ? map.textures : [], texMap: pl.texMap || {}, models: map && map.models ? map.models : [], meshIds: Object.keys(pl.meshMap || {}), sky: map && map.sky ? map.sky : null, ext: map && map.ext ? map.ext : [], objs: map && map.objs ? map.objs : [], texts: map && map.texts ? map.texts : [] });
  }
  /* the raw .rbxl / .rbxlx of a game, so the 01.html client can load it when you join */
  if (m === 'GET' && (g = p.match(/^\/api\/places\/(\d+)\/file$/))) {
    const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
    if (!placeLive(pl)) { const u = getUser(req); if (!u || (u.id !== pl.ownerId && !isStaff(u))) fail(404, 'No such game'); }
    const ext = pl.binary ? '.rbxl' : '.rbxlx', fp = path.join(FILES, 'place-' + pl.id + ext);
    if (!fs.existsSync(fp)) fail(404, 'This game has no place file');
    const fname = (String(pl.name || 'place').replace(/[^\w .-]+/g, '').trim() || 'place') + ext;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(fp).size, 'X-Place-File': encodeURIComponent(fname), 'Cache-Control': 'no-store' });
    return fs.createReadStream(fp).pipe(res);
  }
  if (m === 'POST' && p === '/api/places/upload') {
    const u = needUser(req);
    const name = cleanText(body.name, 50); if (name.length < 2) fail(400, 'Give your game a name');
    const fname = cleanText(body.fileName, 120); if (!/\.rbxlx?$/i.test(fname)) fail(400, 'Upload a .rbxl or .rbxlx Roblox place file');
    const buf = Buffer.from(String(body.file || ''), 'base64');
    if (buf.length < 16) fail(400, 'That file is empty');
    if (buf.length > 10 * 1048576) fail(413, 'File too big (max 10 MB)');
    const head = buf.slice(0, 400).toString('latin1'), binary = head.startsWith('<roblox!');
    if (!binary && head.indexOf('<roblox') < 0) fail(400, 'That is not a real Roblox place file');
    let map = null; try { map = binary ? parseRbxl(new Uint8Array(buf.buffer, buf.byteOffset, buf.length)) : parseRbxlx(buf.toString('utf8')); } catch (e) { map = null; }
    const id = nid();
    fs.writeFileSync(path.join(FILES, 'place-' + id + (binary ? '.rbxl' : '.rbxlx')), buf);
    if (map && map.boxes.length) fs.writeFileSync(path.join(FILES, 'place-' + id + '.map.json'), JSON.stringify(map));
    const image = body.image ? storeImage(body.image, 3 * 1048576) : null;
    const live = isStaff(u);   /* everyone else (verified or not) waits for staff approval */
    const pl = { id, name, image, creator: u.username, ownerId: u.id, status: live ? 'live' : 'pending', hasMap: !!(map && map.boxes.length), scriptCount: map && map.scripts ? map.scripts.length : 0, textureCount: map && map.textures ? map.textures.length : 0, binary, spawn: map ? map.spawn : null, playing: 0, createdAt: Date.now() };
    db.places.push(pl); save(); log(u, 'uploaded game', name);
    if (pl.textureCount || (map && map.sky)) fetchPlaceTextures(pl).catch(() => { if (pl.texFetch) pl.texFetch.state = 'done'; });   /* textures come straight from Roblox */
    if (map && map.models && map.models.length) { pl.modelCount = map.models.length; fetchPlaceModels(pl).catch(() => { if (pl.meshFetch) pl.meshFetch.state = 'done'; }); }   /* so do the 3D shapes of MeshParts */
    const note = live ? (pl.hasMap ? 'Published! ' + map.boxes.length + ' blocks, ' + (map.scripts || []).length + ' scripts and ' + (map.textures || []).length + ' texture links imported.' : 'Published, but your map was not decoded' + (binary ? ' (could not read parts from this .rbxl; try re-saving it in Roblox Studio, or save as .rbxlx).' : ' (no parts found).'))
      : 'Uploaded. It goes live after staff approve it.';
    return send(res, 200, { ok: true, live, place: placePub(pl), message: note });
  }
  /* attach a picture to an asset id used by the game's Decal / Texture / MeshPart links (owner or staff, max 80 pictures, 2 MB each) */
  if (m === 'POST' && (g = p.match(/^\/api\/places\/(\d+)\/textures$/))) {
    const u = needUser(req), pl = db.places.find(x => x.id === +g[1]); if (!pl || (pl.ownerId !== u.id && !isStaff(u))) fail(404, 'No such game');
    const key = String(body.assetId || '').match(/\d{3,}/); if (!key) fail(400, 'Give the asset id (the number in rbxassetid://...)');
    pl.texMap = pl.texMap || {}; if (!pl.texMap[key[0]] && Object.keys(pl.texMap).length >= 1000) fail(400, 'Max 1000 pictures per game');
    const old = pl.texMap[key[0]]; pl.texMap[key[0]] = '/uploads/' + storeImage(body.image, 2 * 1048576);
    if (old) { try { fs.unlinkSync(path.join(UPLOADS, old.replace('/uploads/', ''))); } catch (e) {} }
    save(); log(u, 'attached texture', pl.name + ' #' + key[0]); return send(res, 200, { ok: true, texMap: pl.texMap });
  }
  /* 3D models: GET one converted / attached .obj, POST an .obj of your own for an asset id, POST .../fetch to download them all from Roblox again */
  if (m === 'GET' && (g = p.match(/^\/api\/places\/(\d+)\/mesh\/(\d{3,})$/))) {
    const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
    if (!placeLive(pl)) { const u = getUser(req); if (!u || (u.id !== pl.ownerId && !isStaff(u))) fail(404, 'No such game'); }
    let txt; try { txt = fs.readFileSync(meshFile(pl.id, g[2]), 'utf8'); } catch (e) { fail(404, 'No such model'); }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, max-age=300' }); return res.end(txt);
  }
  if (m === 'POST' && (g = p.match(/^\/api\/places\/(\d+)\/models$/))) {
    const u = needUser(req), pl = db.places.find(x => x.id === +g[1]); if (!pl || (pl.ownerId !== u.id && !isStaff(u))) fail(404, 'No such game');
    const key = String(body.assetId || '').match(/\d{3,}/); if (!key) fail(400, 'Give the asset id (the number in rbxassetid://...)');
    let txt = String(body.obj || ''); const dm = txt.match(/^data:[^,]*;base64,(.*)$/s); if (dm) txt = Buffer.from(dm[1], 'base64').toString('utf8');
    if (txt.length > MESH_BYTES) fail(413, 'That model is too big (max 3 MB)');
    if (!/^v\s+-?[\d.]+/m.test(txt) || !/^f\s+/m.test(txt)) fail(400, 'That does not look like an .obj model (needs "v" and "f" lines)');
    pl.meshMap = pl.meshMap || {}; if (!pl.meshMap[key[0]] && Object.keys(pl.meshMap).length >= MESH_MAX) fail(400, 'Max ' + MESH_MAX + ' models per game');
    fs.writeFileSync(meshFile(pl.id, key[0]), txt); pl.meshMap[key[0]] = txt.length;
    save(); log(u, 'attached model', pl.name + ' #' + key[0]); return send(res, 200, { ok: true, meshIds: Object.keys(pl.meshMap) });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/places\/(\d+)\/models\/fetch$/))) {
    const u = needUser(req), pl = db.places.find(x => x.id === +g[1]); if (!pl || (pl.ownerId !== u.id && !isStaff(u))) fail(404, 'No such game');
    if (pl.meshFetch && pl.meshFetch.state === 'running') return send(res, 200, { ok: true, meshFetch: pl.meshFetch });
    fetchPlaceModels(pl).catch(() => { if (pl.meshFetch) pl.meshFetch.state = 'done'; });
    return send(res, 200, { ok: true, meshFetch: pl.meshFetch || { state: 'running', total: 0, done: 0, failed: 0 } });
  }
  /* (re)download this game's pictures from Roblox */
  if (m === 'POST' && (g = p.match(/^\/api\/places\/(\d+)\/textures\/fetch$/))) {
    const u = needUser(req), pl = db.places.find(x => x.id === +g[1]); if (!pl || (pl.ownerId !== u.id && !isStaff(u))) fail(404, 'No such game');
    if (pl.texFetch && pl.texFetch.state === 'running') return send(res, 200, { ok: true, texFetch: pl.texFetch });
    fetchPlaceTextures(pl).catch(() => { if (pl.texFetch) pl.texFetch.state = 'done'; });
    return send(res, 200, { ok: true, texFetch: pl.texFetch || { state: 'running', total: 0, done: 0, failed: 0 } });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/places\/(\d+)\/delete$/))) {
    const u = needUser(req), pl = db.places.find(x => x.id === +g[1]); if (!pl || pl.ownerId !== u.id) fail(404, 'No such game');
    try { fs.unlinkSync(path.join(UPLOADS, pl.image)); } catch (e) {} placeFiles(pl.id); Object.values(pl.texMap || {}).forEach(f => { try { fs.unlinkSync(path.join(UPLOADS, String(f).replace('/uploads/', ''))); } catch (e) {} });
    db.places = db.places.filter(x => x !== pl); save(); return send(res, 200, { ok: true });
  }

  /* is this username free? (the sign-up form asks while you type) */
  if (m === 'GET' && p === '/api/username-available') {
    const nm = cleanText(url.searchParams.get('name'), 20), low = nm.toLowerCase();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(nm)) return send(res, 200, { ok: false, reason: 'Username must be 3-20 letters, numbers or underscores' });
    if ((RESERVED.includes(low) && !OWNER_NAMES.includes(low)) || db.users.some(u => u.usernameLower === low)) return send(res, 200, { ok: false, reason: 'That username is already used' });
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/signup') {
    if (db.settings.signupsClosed && db.users.length) fail(403, 'Sign-ups are closed right now. Please check back later.');
    if (limited('su:' + clientIp(req), 20, 3600000)) fail(429, 'Too many sign-ups from this connection. Try again later.');
    const username = cleanText(body.username, 20);
    const password = String(body.password || '');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) fail(400, 'Username must be 3-20 letters, numbers or underscores');
    if (!isNameOk(username) && !isConfigAdmin({ usernameLower: username.toLowerCase() })) fail(400, 'That username is not allowed - please pick a different one');
    if (password.length < 8 || password.length > 128) fail(400, 'Password must be 8-128 characters');
    const lower = username.toLowerCase();
    const willBeAdmin = isConfigAdmin({ usernameLower: lower }) || (!PRODUCTION && !adminExists());
    if (RESERVED.includes(lower) && !willBeAdmin) fail(400, 'That username is reserved');
    if (db.users.some(u => u.usernameLower === lower)) fail(409, 'That username is already used - pick another one');
    const passHash = await hashPw(password);
    if (db.users.some(u => u.usernameLower === lower)) fail(409, 'That username is already used - pick another one');   // checked again after the (slow) hashing so two sign-ups at once cannot both get it
    const user = { id: nuid(), username, usernameLower: lower, passHash, discordId: '', discordUsername: '', discordVerified: false,
      role: willBeAdmin ? 'owner' : 'user', balance: 100, tickets: 0, inventory: [], wearing: [], colors: {}, following: [], friends: [], rankIds: [], links: {}, bio: '', privacy: {}, verified: false,
      createdAt: Date.now(), banned: null };
    db.users.push(user); save();
    if (willBeAdmin) console.log('  * "' + username + '" was made an OWNER (the name Null / first account / listed in config.json).');
    startSession(res, user, body.remember !== false);
    return send(res, 200, { user: ownUser(user) });
  }

  if (m === 'POST' && p === '/api/login') {
    const id = cleanText(body.username, 254).toLowerCase(), password = String(body.password || '');
    const key = 'li:' + clientIp(req) + ':' + id;
    if (limited(key, 8, 600000)) fail(429, 'Too many attempts. Wait 10 minutes and try again.');
    const user = db.users.find(u => u.usernameLower === id);
    const ok = user && await checkPw(password, user.passHash);
    if (!ok) fail(401, 'Invalid username or password');
    if (isBanned(user)) fail(403, 'banned', { reason: user.banned.reason, until: user.banned.until });
    hits.delete(key); startSession(res, user, !!body.remember);
    return send(res, 200, { user: ownUser(user) });
  }
  if (m === 'GET' && p === '/api/auth-config') return send(res, 200, { discord: discordOn(), invite: DISCORD.invite || null, guildRequired: !!DISCORD.guildId });
  if (m === 'GET' && p === '/api/discord/pending') { const pd = peekPending(req); return send(res, 200, { pending: pd ? { username: pd.username } : null }); }
  if (m === 'POST' && p === '/api/logout') {
    const tok = parseCookies(req).tsid; if (tok) { delete db.sessions[sha(tok)]; save(); }
    setCookie(res, '', 0); return send(res, 200, { ok: true });
  }

  /* ---- catalog / items ---- */
  if (m === 'GET' && p === '/api/items') {
    const u = getUser(req); const type = url.searchParams.get('type') || '', q = (url.searchParams.get('q') || '').toLowerCase();
    const inv = new Set(u ? u.inventory : []), wear = new Set(u ? u.wearing : []);
    const items = db.items.filter(i => i.status === 'approved' && (i.onSale || i.limited) && (!type || i.type === type) && (!q || i.name.toLowerCase().includes(q)))
      .sort((a, b) => b.createdAt - a.createdAt).map(i => pubItem(i, u && inv.has(i.id), u && wear.has(i.id)));
    return send(res, 200, { items });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/items\/(\d+)$/))) {
    const u = getUser(req); const it = db.items.find(i => i.id === +g[1]);
    const allowed = it && (it.status === 'approved' || (u && (isStaff(u) || u.id === it.creatorId)));
    if (!allowed) fail(404, 'Item not found');
    const c = creatorOf(it);
    const owner = id => db.users.find(x => x.id === id);
    const listings = listingsOf(it.id).map(l => { const o = owner(l.ownerId); return { copyId: l.id, serial: l.serial, price: l.price, sellerId: l.ownerId, seller: o ? o.username : '?', sellerVerified: o ? isVerified(o) : false, mine: !!(u && u.id === l.ownerId) }; });
    const mine = u ? db.copies.filter(x => x.itemId === it.id && x.ownerId === u.id).sort((a, b) => a.serial - b.serial).map(x => ({ copyId: x.id, serial: x.serial, price: x.price })) : [];
    const owners = new Set(db.copies.filter(x => x.itemId === it.id).map(x => x.ownerId)).size;
    return send(res, 200, { item: Object.assign(pubItem(it, u && u.inventory.includes(it.id), u && u.wearing.includes(it.id)),
      { status: it.status, creator: groupOf(it) ? groupOf(it).name : (it.creatorName || 'Null'), creatorUser: (c && !it.groupId) ? { id: c.id, username: c.username, verified: isVerified(c) } : null,
        market: it.limited ? { listings, mine, owners, history: (it.history || []).slice(-400), fee: RESALE_FEE } : null }) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/items\/(\d+)\/mesh$/))) {
    const u = getUser(req); const it = db.items.find(i => i.id === +g[1]);
    if (!it || !it.assetFile || !/\.obj$/i.test(it.assetFile.file) || !(it.status === 'approved' || (u && isStaff(u)))) fail(404, 'No mesh');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
    return fs.createReadStream(path.join(FILES, it.assetFile.file)).pipe(res);
  }

  /* ---- search (people / catalog / clothes / games) ---- */
  if (m === 'GET' && p === '/api/search') {
    const q = (url.searchParams.get('q') || '').toLowerCase().trim();
    const type = url.searchParams.get('type') || 'people';
    if (!q) return send(res, 200, []);
    let out = [];
    if (type === 'people') {
      const idq = /^#?\d+$/.test(q) ? +q.replace('#', '') : null;
      out = db.users.filter(x => !isBanned(x) && (x.usernameLower.includes(q) || x.id === idq)).slice(0, 24)
        .map(x => ({ id: x.id, username: x.username, online: isOnline(x), verified: isVerified(x), followers: followersOf(x.id) }));
    } else if (type === 'catalog') {
      out = db.items.filter(i => i.status === 'approved' && !USER_TYPES.includes(i.type) && i.name.toLowerCase().includes(q)).slice(0, 24)
        .map(i => ({ id: i.id, name: i.name, price: i.price, type: i.type, imageUrl: '/uploads/' + i.image, creator: i.creatorName || 'Null' }));
    } else if (type === 'clothes') {
      out = db.items.filter(i => i.status === 'approved' && USER_TYPES.includes(i.type) && i.name.toLowerCase().includes(q)).slice(0, 24)
        .map(i => ({ id: i.id, name: i.name, price: i.price, type: i.type, imageUrl: '/uploads/' + i.image, creator: i.creatorName || 'Null' }));
    } else if (type === 'games') {
      out = db.places.filter(x => placeLive(x) && x.name.toLowerCase().includes(q)).slice(0, 24).map(x => ({ id: x.id, name: x.name, imageUrl: placeImg(x), creator: x.creator }));
    }
    return send(res, 200, out);
  }

  /* ---- profiles / follow ---- */
  if (m === 'GET' && (g = p.match(/^\/api\/users\/(\d+)$/))) {
    const t = db.users.find(x => x.id === +g[1]); if (!t) fail(404, 'User not found');
    const viewer = getUser(req);
    if ((!viewer || viewer.id !== t.id) && !isBanned(t) && !limited('pv:' + clientIp(req) + ':' + t.id, 1, 3600000)) { t.profileViews = (t.profileViews || 0) + 1; save(); }   // one view per visitor per hour
    return send(res, 200, { user: profileOf(t, viewer) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/users\/(\d+)\/(followers|following)$/))) {
    const t = db.users.find(x => x.id === +g[1]); if (!t) fail(404, 'User not found');
    if (g[2] === 'following' && !canSee(t, getUser(req), 'showFollowing')) return send(res, 200, { users: [], hidden: true });
    const list = g[2] === 'followers' ? db.users.filter(x => x.following.includes(t.id)) : t.following.map(id => db.users.find(x => x.id === id)).filter(Boolean);
    return send(res, 200, { users: list.filter(x => !isBanned(x)).slice(0, 200).map(x => ({ id: x.id, username: x.username, verified: isVerified(x), online: isOnline(x), colors: x.colors || {}, wearing: wornPub(x) })) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/users\/(\d+)\/friends$/))) {
    const t = db.users.find(x => x.id === +g[1]); if (!t) fail(404, 'User not found');
    if (!canSee(t, getUser(req), 'showFollowing')) return send(res, 200, { users: [], hidden: true });
    return send(res, 200, { users: t.friends.map(id => db.users.find(x => x.id === id)).filter(x => x && !isBanned(x)).slice(0, 200).map(x => ({ id: x.id, username: x.username, verified: isVerified(x), online: isOnline(x), colors: x.colors || {}, wearing: wornPub(x) })) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/users\/(\d+)\/creations$/))) {
    const t = db.users.find(x => x.id === +g[1]); if (!t || isBanned(t)) fail(404, 'User not found');
    return send(res, 200, { items: db.items.filter(i => i.creatorId === t.id && !i.groupId && i.status === 'approved').sort((a, b) => b.createdAt - a.createdAt).map(i => pubItem(i)) });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/users\/(\d+)\/follow$/))) {
    const u = needUser(req); const t = db.users.find(x => x.id === +g[1]);
    if (!t || isBanned(t)) fail(404, 'User not found');
    if (t.id === u.id) fail(400, "You can't follow yourself");
    const has = u.following.includes(t.id);
    if (body.follow !== false && !has) u.following.push(t.id);
    if (body.follow === false && has) u.following = u.following.filter(id => id !== t.id);
    save(); return send(res, 200, { isFollowing: u.following.includes(t.id), followers: followersOf(t.id), verified: isVerified(t) });
  }

  if (m === 'POST' && (g = p.match(/^\/api\/users\/(\d+)\/friend$/))) {
    const u = needUser(req); const t = db.users.find(x => x.id === +g[1]);
    if (!t || isBanned(t)) fail(404, 'User not found');
    if (t.id === u.id) fail(400, "You can't friend yourself");
    const act = String(body.action || 'add'), st = friendStatus(t, u);
    const drop = (a, b) => { db.friendReqs = db.friendReqs.filter(r => !(r.from === a && r.to === b)); };
    if (act === 'add') {
      if (st === 'friends' || st === 'sent') return send(res, 200, { friendStatus: st });
      if (st === 'received') { drop(t.id, u.id); u.friends.push(t.id); t.friends.push(u.id); save(); return send(res, 200, { friendStatus: 'friends' }); }
      if ((t.privacy || {}).friendRequests === 'none') fail(403, 'This person is not accepting friend requests');
      if (db.friendReqs.filter(r => r.from === u.id).length >= 100) fail(429, 'Too many pending requests');
      db.friendReqs.push({ from: u.id, to: t.id, at: Date.now() }); save(); return send(res, 200, { friendStatus: 'sent' });
    }
    if (act === 'accept' && st === 'received') { drop(t.id, u.id); u.friends.push(t.id); t.friends.push(u.id); save(); return send(res, 200, { friendStatus: 'friends' }); }
    if (act === 'decline') { drop(t.id, u.id); save(); return send(res, 200, { friendStatus: 'none' }); }
    if (act === 'cancel') { drop(u.id, t.id); save(); return send(res, 200, { friendStatus: 'none' }); }
    if (act === 'remove') { u.friends = u.friends.filter(i => i !== t.id); t.friends = t.friends.filter(i => i !== u.id); save(); return send(res, 200, { friendStatus: 'none' }); }
    fail(400, 'Nothing to do');
  }
  if (m === 'GET' && p === '/api/friends') {
    const u = needUser(req); const pub = x => ({ id: x.id, username: x.username, verified: isVerified(x), online: isOnline(x), colors: x.colors || {}, wearing: wornPub(x) });
    return send(res, 200, {
      friends: u.friends.map(id => db.users.find(x => x.id === id)).filter(x => x && !isBanned(x)).map(pub),
      incoming: db.friendReqs.filter(r => r.to === u.id).map(r => db.users.find(x => x.id === r.from)).filter(x => x && !isBanned(x)).map(pub),
      outgoing: db.friendReqs.filter(r => r.from === u.id).map(r => db.users.find(x => x.id === r.to)).filter(x => x && !isBanned(x)).map(pub) });
  }
  if (m === 'GET' && p === '/api/settings') {
    const u = needUser(req);
    return send(res, 200, { bio: u.bio, birthday: u.birthday || '', links: u.links, privacy: u.privacy, theme: u.theme || 'light' });
  }
  if (m === 'POST' && p === '/api/settings') {
    const u = needUser(req);
    if (body.bio !== undefined) u.bio = String(body.bio).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, 300);
    if (body.birthday !== undefined) { const b = String(body.birthday); if (b && !/^\d{4}-\d{2}-\d{2}$/.test(b)) fail(400, 'Birthday must look like 2010-04-23'); u.birthday = b; }
    if (body.theme !== undefined) u.theme = ['light', 'gray', 'dark'].includes(body.theme) ? body.theme : 'light';
    if (body.links && typeof body.links === 'object') {
      const out = {};
      LINK_SITES.forEach(k => { const v = String(body.links[k] || '').trim().replace(/^@/, '').slice(0, 60); if (v) { if (!/^[A-Za-z0-9_.\-]{1,60}$/.test(v)) fail(400, 'Use just your username for ' + k + ', with letters, numbers, dots, dashes or underscores'); out[k] = v; } });
      u.links = out;
    }
    if (body.privacy && typeof body.privacy === 'object') {
      const pr = {}, ok = ['everyone', 'friends', 'me'];
      if (['everyone', 'none'].includes(body.privacy.friendRequests)) pr.friendRequests = body.privacy.friendRequests;
      ['showLinks', 'showFollowing', 'showStatus'].forEach(k => { if (ok.includes(body.privacy[k])) pr[k] = body.privacy[k]; });
      u.privacy = Object.assign({}, u.privacy, pr);
    }
    save(); return send(res, 200, { ok: true, bio: u.bio, birthday: u.birthday || '', links: u.links, privacy: u.privacy, theme: u.theme || 'light' });
  }
  if (m === 'POST' && p === '/api/status') {
    const u = needUser(req); const text = String(body.text || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
    if (!text) fail(400, 'Write something first'); if (text.length > 200) fail(400, 'Status updates are 200 characters at most');
    const recent = db.statuses.filter(x => x.userId === u.id && Date.now() - x.at < 60000).length;
    if (recent >= 3) fail(429, 'Slow down a little. Try again in a minute.');
    db.statuses.push({ id: nid(), userId: u.id, text, at: Date.now() });
    if (db.statuses.length > 5000) db.statuses = db.statuses.slice(-5000);
    save(); return send(res, 200, { ok: true });
  }
  if (m === 'DELETE' && (g = p.match(/^\/api\/status\/(\d+)$/))) {
    const u = needUser(req); const st = db.statuses.find(x => x.id === +g[1]);
    if (!st || (st.userId !== u.id && !can(u, 'mod'))) fail(404, 'Status not found');
    db.statuses = db.statuses.filter(x => x.id !== st.id); save(); return send(res, 200, { ok: true });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/users\/(\d+)\/statuses$/))) {
    const t = db.users.find(x => x.id === +g[1]); if (!t || isBanned(t)) fail(404, 'User not found');
    if (!canSee(t, getUser(req), 'showStatus')) return send(res, 200, { statuses: [], hidden: true });
    return send(res, 200, { statuses: db.statuses.filter(x => x.userId === t.id).sort((a, b) => b.at - a.at).slice(0, 30).map(x => ({ id: x.id, text: x.text, at: x.at })) });
  }
  if (m === 'GET' && p === '/api/status/feed') {      // what the people you follow or are friends with posted lately
    const u = needUser(req); const ids = new Set(u.following.concat(u.friends, [u.id]));
    return send(res, 200, { statuses: db.statuses.filter(x => ids.has(x.userId)).sort((a, b) => b.at - a.at).slice(0, 40).map(x => { const w = db.users.find(y => y.id === x.userId); return { id: x.id, text: x.text, at: x.at, userId: x.userId, username: w ? w.username : '?' }; }) });
  }
  if (m === 'GET' && p === '/api/ranks') return send(res, 200, { ranks: db.ranks });


  /* ---- Builders Club ---- */
  if (m === 'GET' && p === '/api/bc') {
    const u = getUser(req); const paid = u ? bcDaily(u) : 0;
    return send(res, 200, { tiers: Object.values(BC_TIERS).map(t => ({ key: t.key, name: t.name, badge: t.badge, daily: t.daily, places: t.places, joinGroups: t.joinGroups, createGroups: t.createGroups, bonus: t.bonus, paidAccess: Math.round(t.share * 100), perks: t.perks })),
      me: u ? bcInfo(u) : null, bonusPaid: !!(u && u.bcBonusPaid), dailyPaid: paid, balance: u ? u.balance : null });
  }
  if (m === 'POST' && p === '/api/bc/join') {
    const u = needUser(req); const k = String(body.tier || '');
    if (!BC_TIERS[k] || k === 'none') fail(400, 'Pick Classic, Turbo or Outrageous');
    const t = BC_TIERS[k]; let bonus = 0;
    u.bc = k; u.bcSince = u.bcSince || Date.now();
    if (!u.bcBonusPaid) { u.bcBonusPaid = true; bonus = t.bonus; u.balance += bonus; recordCredit(u, 'Builders Club Stipend Bonus', bonus); }      // signing bonus: first membership only
    const daily = bcDaily(u); save();
    return send(res, 200, { me: bcInfo(u), bonus, daily, balance: u.balance });
  }

  /* ---- groups ---- */
  if (m === 'GET' && p === '/api/groups') {
    const u = getUser(req); const q = (url.searchParams.get('q') || '').toLowerCase().trim(); const mine = url.searchParams.get('mine') === '1';
    let list = db.groups.slice();
    if (mine) { if (!u) fail(401, 'Please log in'); list = list.filter(g => g.members.includes(u.id)); }
    if (q) list = list.filter(g => g.name.toLowerCase().includes(q));
    list.sort((a, b) => b.members.length - a.members.length || b.createdAt - a.createdAt);
    return send(res, 200, { groups: list.slice(0, 60).map(g => groupRow(g, u)),
      limits: u ? { joined: groupsJoined(u), owned: groupsOwned(u), join: bcOf(u).joinGroups, create: bcOf(u).createGroups, cost: GROUP_COST } : null });
  }
  if (m === 'POST' && p === '/api/groups') {
    const u = needUser(req);
    const name = cleanText(body.name, 50), description = cleanText(body.description, 1000);
    if (limited('gc:' + u.id, 10, 3600000)) fail(429, 'Slow down - too many groups created this hour');
    if (name.length < 3) fail(400, 'Group names need at least 3 characters');
    if (bcOf(u).createGroups <= 0) fail(403, 'Free accounts cannot create groups. Get a Builders Club membership on the Upgrade page.', { needBC: true });
    if (groupsOwned(u) >= bcOf(u).createGroups) fail(403, 'You have reached your group creation limit (' + bcOf(u).createGroups + ') for ' + bcOf(u).name + ' Builders Club');
    if (groupsJoined(u) >= bcOf(u).joinGroups) fail(403, 'You are in the maximum number of groups (' + bcOf(u).joinGroups + ')');
    if (db.groups.some(x => x.name.toLowerCase() === name.toLowerCase())) fail(409, 'That group name is already taken');
    if (u.balance < GROUP_COST) fail(402, 'Creating a group costs R$ ' + GROUP_COST + ' and you do not have enough Robux');
    const emblem = body.image ? storeImage(body.image, 2 * 1048576) : null;
    u.balance -= GROUP_COST;
    const gr = { id: nid(), name, description, ownerId: u.id, emblem, members: [u.id], createdAt: Date.now() };
    db.groups.push(gr); save();
    return send(res, 200, { group: groupRow(gr, u), balance: u.balance });
  }
  if ((g = p.match(/^\/api\/groups\/(\d+)(?:\/(join|leave|members|settings|kick|payout|deposit|delete|shop|shop-toggle))?$/))) {
    const gr = db.groups.find(x => x.id === +g[1]); if (!gr) fail(404, 'Group not found');
    const needOwner = () => { const u = needUser(req); if (gr.ownerId !== u.id) fail(403, 'Only the group owner can do that'); return u; };
    const needMember = () => { const u = needUser(req); if (gr.ownerId !== u.id && !gr.members.includes(u.id)) fail(403, 'Only group members can do that'); return u; };
    if (m === 'GET' && !g[2]) { const u = getUser(req);
      const shop = db.items.filter(i => i.groupId === gr.id && i.status === 'approved' && i.onSale).sort((a, b) => b.createdAt - a.createdAt)
        .map(i => pubItem(i, !!(u && u.inventory.includes(i.id)), false));
      /* the owner sees every group item, a member sees the ones they submitted themselves */
      const isMem = !!(u && (gr.ownerId === u.id || gr.members.includes(u.id)));
      const mineItems = isMem ? db.items.filter(i => i.groupId === gr.id && (gr.ownerId === u.id || i.creatorId === u.id)).sort((a, b) => b.createdAt - a.createdAt)
        .map(i => Object.assign(pubItem(i), { status: i.status, rejectReason: i.rejectReason || '', mine: i.creatorId === u.id, canPrice: true })) : [];
      const payouts = u && gr.ownerId === u.id ? (gr.payouts || []).slice(-20).reverse() : [];
      const deposits = u && gr.ownerId === u.id ? (gr.deposits || []).slice(-20).reverse() : [];
      return send(res, 200, Object.assign({ group: groupRow(gr, u), shop, myItems: mineItems, payouts, deposits }, groupMembers(gr, 0, 36))); }
    if (m === 'GET' && g[2] === 'members') {
      return send(res, 200, groupMembers(gr, Math.max(0, Math.floor(Number(url.searchParams.get('offset')) || 0)), 36)); }
    if (m === 'POST' && g[2] === 'join') { const u = needUser(req);
      if (gr.members.includes(u.id)) fail(409, 'You are already in this group');
      if (gr.joinMode === 'closed') fail(403, 'This group is closed to new members');
      if (groupsJoined(u) >= bcOf(u).joinGroups) fail(403, 'You are in the maximum number of groups for ' + bcOf(u).name + (bcOf(u).perks ? ' Builders Club' : ' accounts') + ' (' + bcOf(u).joinGroups + ')', { needBC: !bcOf(u).perks });
      gr.members.push(u.id); save(); return send(res, 200, { group: groupRow(gr, u) }); }
    if (m === 'POST' && g[2] === 'leave') { const u = needUser(req);
      if (gr.ownerId === u.id) fail(400, 'Owners cannot leave their own group');
      gr.members = gr.members.filter(id => id !== u.id); save(); return send(res, 200, { group: groupRow(gr, u) }); }
    /* ---- owner tools ---- */
    if (m === 'POST' && g[2] === 'settings') { const u = needOwner();
      if (body.name !== undefined) {
        const name = cleanText(body.name, 50);
        if (name.length < 3) fail(400, 'Group names need at least 3 characters');
        if (db.groups.some(x => x.id !== gr.id && x.name.toLowerCase() === name.toLowerCase())) fail(409, 'That group name is already taken');
        gr.name = name;
      }
      if (body.description !== undefined) gr.description = cleanText(body.description, 1000);
      if (body.image) gr.emblem = storeImage(body.image, 2 * 1048576);
      if (body.joinMode !== undefined) gr.joinMode = body.joinMode === 'closed' ? 'closed' : 'open';
      if (body.shopEnabled !== undefined) {
        if (body.shopEnabled && gr.shopLocked) fail(403, 'Staff have switched the shop off for this group');
        gr.shopEnabled = !!body.shopEnabled;
      }
      save(); return send(res, 200, { group: groupRow(gr, u) }); }
    if (m === 'POST' && g[2] === 'kick') { const u = needOwner(); const t = +body.userId;
      if (t === gr.ownerId) fail(400, 'You cannot remove the owner');
      if (!gr.members.includes(t)) fail(404, 'That person is not in the group');
      gr.members = gr.members.filter(id => id !== t); save(); return send(res, 200, { group: groupRow(gr, u) }); }
    if (m === 'POST' && g[2] === 'payout') { const u = needOwner();
      /* funds can be paid out to anyone in the group: pass userId (or username); with neither, it goes to the owner */
      let to = u;
      if (body.userId !== undefined && body.userId !== '' && body.userId !== null) to = db.users.find(x => x.id === +body.userId);
      else if (body.username) { const nm = String(body.username).trim().toLowerCase(); to = db.users.find(x => x.username.toLowerCase() === nm); }
      if (!to || (to.id !== gr.ownerId && !gr.members.includes(to.id))) fail(404, 'That person is not in the group');
      if (isBanned(to)) fail(403, 'That account cannot receive a payout');
      const amt = Math.floor(Number(body.amount));
      if (!(amt >= 1)) fail(400, 'Enter an amount of at least 1');
      if (amt > (gr.funds || 0)) fail(400, 'The group only has R$ ' + (gr.funds || 0) + ' in funds');
      gr.funds -= amt; to.balance += amt; recordCredit(to, 'Group Payouts', amt);
      gr.payouts = (gr.payouts || []).concat({ to: to.id, toName: to.username, amount: amt, at: Date.now() }).slice(-100);
      save(); return send(res, 200, { group: groupRow(gr, u), balance: u.balance, paidTo: to.username }); }
    if (m === 'POST' && g[2] === 'deposit') { const u = needOwner();
      /* move Robux from the owner's own balance into the group's funds */
      if (isBanned(u)) fail(403, 'This account cannot deposit');
      if (limited('gd:' + u.id, 30, 3600000)) fail(429, 'Slow down - too many deposits this hour');
      const amt = Math.floor(Number(body.amount));
      if (!(amt >= 1)) fail(400, 'Enter an amount of at least 1');
      if (amt > 100000000) fail(400, 'That is too much to deposit at once');
      if (amt > u.balance) fail(402, 'You only have R$ ' + u.balance + ' Robux');
      u.balance -= amt; gr.funds = (gr.funds || 0) + amt;
      recordDebit(u, 'Group Deposit', amt, gr.name);
      gr.deposits = (gr.deposits || []).concat({ from: u.id, fromName: u.username, amount: amt, at: Date.now() }).slice(-100);
      save(); return send(res, 200, { group: groupRow(gr, u), balance: u.balance }); }
    if (m === 'POST' && g[2] === 'delete') { const u = needOwner();
      if (u.balance + (gr.funds || 0) < 0) fail(400, 'Bad balance');
      u.balance += gr.funds || 0;   // leftover funds go to the owner
      db.items.forEach(i => { if (i.groupId === gr.id) { i.onSale = false; i.creatorName = gr.name; } });
      db.groups = db.groups.filter(x => x !== gr); save(); return send(res, 200, { ok: true, balance: u.balance }); }
    /* ---- group shop: members add clothes and pick the price, staff approve them like any other asset ---- */
    if (m === 'POST' && g[2] === 'shop') { const u = needMember();
      if (!gr.shopEnabled) fail(403, 'Turn the shop on in the group settings first');
      if (gr.shopLocked) fail(403, 'Staff have switched the shop off for this group');
      if (limited('gs:' + gr.id, 10, 3600000)) fail(429, 'Slow down - too many uploads this hour');
      if (db.items.filter(i => i.groupId === gr.id && i.status === 'pending').length >= 5) fail(400, 'This group already has 5 items waiting for review');
      const name = cleanText(body.name, 50), type = String(body.type || ''), price = Math.floor(Number(body.price));
      if (name.length < 2) fail(400, 'Give the item a name');
      if (!USER_TYPES.includes(type)) fail(400, 'Choose Shirt, T-Shirt or Pants');
      if (!(price >= 0 && price <= 1000000)) fail(400, 'Price must be between 0 and 1,000,000');
      const image = storeImage(body.image, 2 * 1048576);
      const it = { id: nid(), name, description: cleanText(body.description, 300), type, price, image, assetFile: null, creatorId: u.id, creatorName: gr.name,
        groupId: gr.id, status: 'pending', rejectReason: '', onSale: false, createdAt: Date.now(), sales: 0 };
      db.items.push(it); save(); return send(res, 200, { item: adminItem(it) }); }
    if (m === 'POST' && g[2] === 'shop-toggle') { const u = needOwner();
      const it = db.items.find(i => i.id === +body.itemId && i.groupId === gr.id && i.status === 'approved'); if (!it) fail(404, 'Item not found');
      it.onSale = !it.onSale; save(); return send(res, 200, { item: pubItem(it) }); }
  }

  /* ---- forums ---- */
  if (m === 'GET' && p === '/api/forums') {
    return send(res, 200, { now: Date.now(), categories: FORUM_CATS.map(c => ({ name: c.name, forums: c.forums.map(f => {
      const ths = db.threads.filter(t => t.forum === f.id); let last = null;
      ths.forEach(t => { const lp = lastPostOf(t); if (!last || lp.at > last.t) last = { t: lp.at, user: userName(lp.authorId), threadId: t.id }; });
      return { id: f.id, name: f.name, desc: f.desc, threads: ths.length, posts: ths.reduce((n, t) => n + t.posts.length, 0), last };
    }) })) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/forums\/([a-z-]+)$/))) {
    const f = FORUM_CATS.reduce((a, c) => a.concat(c.forums), []).find(x => x.id === g[1]); if (!f) fail(404, 'Forum not found');
    const rows = db.threads.filter(t => t.forum === f.id).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || lastPostOf(b).at - lastPostOf(a).at).slice(0, 100).map(threadRow);
    return send(res, 200, { now: Date.now(), forum: { id: f.id, name: f.name, desc: f.desc }, threads: rows });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/forums\/([a-z-]+)\/threads$/))) {
    const u = needUser(req); if (!FORUM_IDS.includes(g[1])) fail(404, 'Forum not found');
    if (limited('ft:' + u.id, 6, 600000)) fail(429, 'Slow down - you are posting too fast');
    const title = cleanText(body.title, 100), text = String(body.body == null ? '' : body.body).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 5000);
    if (title.length < 3) fail(400, 'Give your thread a title (3+ characters)'); if (text.length < 2) fail(400, 'Write something in your post');
    const th = { id: nid(), forum: g[1], title, authorId: u.id, createdAt: Date.now(), posts: [{ id: nid(), authorId: u.id, body: text, at: Date.now() }] };
    db.threads.push(th); save(); return send(res, 200, { thread: threadRow(th) });
  }
  if ((g = p.match(/^\/api\/threads\/(\d+)(?:\/(posts|delete|lock))?$/))) {
    const th = db.threads.find(x => x.id === +g[1]); if (!th) fail(404, 'Thread not found');
    if (m === 'GET' && !g[2]) {
      const f = FORUM_CATS.reduce((a, c) => a.concat(c.forums), []).find(x => x.id === th.forum);
      return send(res, 200, { now: Date.now(), forum: { id: f.id, name: f.name }, thread: { id: th.id, title: th.title, locked: !!th.locked }, posts: th.posts.map(po => { const a = db.users.find(x => x.id === po.authorId);
        return { id: po.id, body: po.body, at: po.at, authorId: po.authorId, author: a ? a.username : 'Deleted', verified: a ? isVerified(a) : false, starCreator: !!(a && a.starCreator), bugFinder: !!(a && a.bugFinder), donator: !!(a && a.donator), admin: !!(a && isStaff(a)), role: (a && isStaff(a)) ? a.role : 'user',
          joined: a ? a.createdAt : null, posts: db.threads.reduce((n, t) => n + t.posts.filter(x => x.authorId === po.authorId).length, 0), bc: a && bcOf(a).perks ? bcOf(a).badge : null }; }) });
    }
    if (m === 'POST' && g[2] === 'posts') {
      const u = needUser(req); if (th.locked) fail(403, 'This thread is locked');
      if (limited('fp:' + u.id, 12, 600000)) fail(429, 'Slow down - you are posting too fast');
      const text = String(body.body == null ? '' : body.body).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 5000);
      if (text.length < 2) fail(400, 'Write something in your reply');
      if (th.posts.length >= 2000) fail(400, 'This thread is full');
      th.posts.push({ id: nid(), authorId: u.id, body: text, at: Date.now() }); save(); return send(res, 200, { ok: true });
    }
    if (m === 'POST' && (g[2] === 'delete' || g[2] === 'lock')) {
      const u = needMod(req);
      if (g[2] === 'delete') { db.threads = db.threads.filter(x => x.id !== th.id); log(u, 'deleted forum thread', th.title); }
      else { th.locked = !th.locked; log(u, (th.locked ? 'locked' : 'unlocked') + ' forum thread', th.title); }
      save(); return send(res, 200, { ok: true });
    }
  }

  /* ---- logged-in ---- */
  if (m === 'POST' && (g = p.match(/^\/api\/items\/(\d+)\/buy$/))) {
    const u = needUser(req); const it = db.items.find(i => i.id === +g[1]);
    if (db.settings.marketFrozen) fail(503, 'The shop is paused right now. Please try again later.');
    if (!it || it.status !== 'approved' || (!it.onSale && !it.limited)) fail(404, 'Item not available');
    if (!it.onSale && it.limited) fail(409, 'This item is not sold by Null - check the resellers');
    if (it.limited) {
      if (it.limited !== 'U' || remainingOf(it) <= 0) fail(409, 'This item is sold out - check the resellers');
      if (u.inventory.includes(it.id) || db.copies.some(c => c.itemId === it.id && c.ownerId === u.id)) fail(409, 'You can only buy one copy of a limited item from Null. You already own one.');   // one per person; more only through resale / trades
    }
    else if (u.inventory.includes(it.id)) fail(409, 'You already own this item');
    if (u.balance < it.price) fail(402, 'Not enough Robux');
    grantItem(u, it); u.balance -= it.price; it.sales = (it.sales || 0) + 1;
    let sellerId = null, sellerGroupId = null, earned = 0;
    if (it.groupId) { const gp = groupOf(it); if (gp) { earned = Math.floor(it.price * GROUP_SHOP_SHARE); gp.funds = (gp.funds || 0) + earned; sellerGroupId = gp.id; } }   // group shop: the group keeps 70%
    else if (it.creatorId) { const c = db.users.find(x => x.id === it.creatorId); if (c) { earned = Math.floor(it.price * bcOf(c).share); c.balance += earned; sellerId = c.id; } }   // Paid Access: creators keep 10% (free) or 70% (Builders Club)
    recordSale({ kind: 'shop', itemId: it.id, itemName: it.name, buyerId: u.id, sellerId, sellerGroupId, price: it.price, earned });
    save();
    return send(res, 200, { balance: u.balance, item: pubItem(it, true, u.wearing.includes(it.id)) });
  }
  /* ---- buy a normal item with Tix (Tix are earned by playing, so the creator / group gets no Robux from these sales) ---- */
  if (m === 'POST' && (g = p.match(/^\/api\/items\/(\d+)\/buy-tix$/))) {
    const u = needUser(req); const it = db.items.find(i => i.id === +g[1]);
    if (db.settings.marketFrozen) fail(503, 'The shop is paused right now. Please try again later.');
    if (!it || it.status !== 'approved' || !it.onSale) fail(404, 'Item not available');
    const cost = tixPriceOf(it); if (!cost) fail(409, 'This item cannot be bought with Tix');
    if (u.inventory.includes(it.id)) fail(409, 'You already own this item');
    if ((u.tickets || 0) < cost) fail(402, 'Not enough Tix');
    grantItem(u, it); u.tickets -= cost; it.sales = (it.sales || 0) + 1;
    recordSale({ kind: 'shop', itemId: it.id, itemName: it.name, buyerId: u.id, sellerId: null, sellerGroupId: null, price: 0, earned: 0, tix: cost });
    save();
    return send(res, 200, { tickets: u.tickets, balance: u.balance, item: pubItem(it, true, u.wearing.includes(it.id)) });
  }

  /* ---- profile frames (like Discord avatar decorations): free ones do not exist, each costs Robux or Tix ---- */
  if (m === 'GET' && p === '/api/frames') {
    const u = needUser(req);
    return send(res, 200, { frames: FRAMES.map(f => Object.assign({}, f, { owned: (u.frames || []).includes(f.id) })), equipped: u.frame || null, balance: u.balance, tickets: u.tickets || 0 });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/frames\/([a-z]+)\/buy$/))) {
    const u = needUser(req), f = FRAMES.find(x => x.id === g[1]); if (!f) fail(404, 'No such frame');
    u.frames = u.frames || []; if (u.frames.includes(f.id)) fail(400, 'You already own this frame');
    if (f.cur === 'robux') { if (u.balance < f.price) fail(402, 'Not enough Robux'); u.balance -= f.price; recordDebit(u, 'Profile Frame', f.price, f.name); }
    else { if ((u.tickets || 0) < f.price) fail(402, 'Not enough Tix'); u.tickets -= f.price; }
    u.frames.push(f.id); u.frame = f.id; save(); log(u, 'bought frame', f.name);
    return send(res, 200, { ok: true, equipped: u.frame, balance: u.balance, tickets: u.tickets || 0 });
  }
  if (m === 'POST' && p === '/api/frames/equip') {
    const u = needUser(req), id = body.id === null || body.id === '' ? null : String(body.id);
    if (id !== null && !(u.frames || []).includes(id)) fail(403, 'You do not own that frame');
    u.frame = id; save(); return send(res, 200, { ok: true, equipped: u.frame });
  }
  /* ---- profile background (a picture or GIF everyone sees on your profile). Costs R$ BG_COST, a moderator must approve it, a rejection refunds the Robux ---- */
  if (m === 'POST' && p === '/api/me/background') {
    const u = needUser(req);
    if (u.bgPending) fail(400, 'You already have a background waiting for review');
    if (limited('bg:' + u.id, 5, 3600000)) fail(429, 'Too many uploads - try again later');
    if (u.balance < BG_COST) fail(402, 'A profile background costs R$ ' + BG_COST + ' and you do not have enough Robux');
    const file = storeImage(body.image, 4 * 1048576);
    u.balance -= BG_COST; recordDebit(u, 'Profile Background', BG_COST, file);
    u.bgPending = { file, at: Date.now() }; save(); log(u, 'uploaded profile background', file);
    return send(res, 200, { ok: true, balance: u.balance, pending: '/uploads/' + file });
  }
  if (m === 'POST' && p === '/api/me/background/remove') {
    const u = needUser(req);
    if (body.which === 'pending' && u.bgPending) {   // taking back a background that is still waiting: you get the Robux back
      try { fs.unlinkSync(path.join(UPLOADS, u.bgPending.file)); } catch (e) { /* gone */ }
      u.bgPending = null; u.balance += BG_COST; recordCredit(u, 'Background Refund', BG_COST);
    } else if (u.bg) { try { fs.unlinkSync(path.join(UPLOADS, u.bg)); } catch (e) { /* gone */ } u.bg = null; }
    save(); return send(res, 200, { ok: true, balance: u.balance });
  }
  /* ---- daily reward ---- */
  if (m === 'POST' && p === '/api/daily') {
    const u = needUser(req), left = (u.dailyAt || 0) + DAILY_MS - Date.now();
    if (left > 0) fail(429, 'Come back in ' + Math.ceil(left / 3600000) + ' hour(s) for your next reward', { wait: left });
    u.dailyAt = Date.now(); u.balance += DAILY_ROBUX; recordCredit(u, 'Daily Reward', DAILY_ROBUX); save();
    return send(res, 200, { ok: true, amount: DAILY_ROBUX, balance: u.balance, next: DAILY_MS });
  }
  /* ---- Memorial: "Rip to Alex" counter ---- */
  if (p === '/api/memorial' && (m === 'GET' || m === 'POST')) {
    const me = getUser(req), ck = parseCookies(req).memid, newTok = !me && !/^[a-f0-9]{32}$/.test(ck || '') ? crypto.randomBytes(16).toString('hex') : null;
    const key = me ? 'u' + me.id : 'a' + (newTok || ck), has = () => Object.prototype.hasOwnProperty.call(db.memorial.clicks, key);
    if (m === 'POST') {
      if (limited('mem:' + clientIp(req), 40, 3600000)) fail(429, 'Slow down');
      if (!has()) { db.memorial.clicks[key] = Date.now(); save(); }
      if (newTok) res.setHeader('Set-Cookie', cookieStr('memid', newTok, 315360000));
    }
    return send(res, 200, { count: Object.keys(db.memorial.clicks).length, clicked: has(), musicUrl: db.memorial.music ? '/uploads/' + db.memorial.music : null });
  }
  if (m === 'POST' && p === '/api/me/music') {
    const u = needUser(req); if (limited('mus:' + u.id, 6, 3600000)) fail(429, 'Slow down');
    const f = storeMp3(body.audio); dropFile(u.musicFile); u.musicFile = f; save(); return send(res, 200, { musicUrl: '/uploads/' + f });
  }
  if (m === 'POST' && p === '/api/me/music/remove') { const u = needUser(req); dropFile(u.musicFile); u.musicFile = null; save(); return send(res, 200, { ok: true }); }
  /* auto-join lobby for the game: a host advertises its room, a joiner asks for the fullest one */
  if (m === 'POST' && p === '/api/rooms/advertise') {
    const u = needUser(req); const code = String(body.code || '').toUpperCase(); if (!/^[A-Z0-9]{6}$/.test(code)) fail(400, 'Bad room code');
    const place = String(+body.place || 0); const count = Math.max(1, Math.min(60, Math.floor(+body.count || 1)));
    for (const [k, r] of ROOMS) if (r.uid === u.id) ROOMS.delete(k);   // one room per account
    if (body.close) return send(res, 200, { ok: true });
    ROOMS.set(place + ':' + code, { place, code, count, uid: u.id, at: Date.now() }); return send(res, 200, { ok: true });
  }
  if (m === 'GET' && p === '/api/rooms') {
    needUser(req); const place = String(+url.searchParams.get('place') || 0), now = Date.now(), list = [];
    for (const [k, r] of ROOMS) { if (now - r.at > 25000) { ROOMS.delete(k); continue; } if (r.place === place) list.push({ code: r.code, count: r.count }); }
    list.sort((a, b) => b.count - a.count); return send(res, 200, { rooms: list.slice(0, 8) });
  }
  if (m === 'GET' && p === '/api/site-status') return send(res, 200, { closed: siteClosed() });
  /* ---- values (Rolimons-style): items, players, owners ---- */
  if (m === 'GET' && p === '/api/values/items') {
    const q = (url.searchParams.get('q') || '').toLowerCase().trim(), sort = url.searchParams.get('sort') || 'value', type = url.searchParams.get('type') || '';
    const { items, owners } = valuesTable();
    let list = items.filter(i => (!q || i.name.toLowerCase().includes(q) || String(i.id) === q) && (!type || (type === 'limited' ? !!i.limited : i.type === type)))
      .map(i => ({ id: i.id, name: i.name, imageUrl: '/uploads/' + i.image, type: i.type, limited: i.limited || null, price: i.price || 0, rap: i.rap || 0, value: valueOf(i), custom: i.value > 0, owners: owners.get(i.id) || 0, stock: i.stock || 0 }));
    const key = { value: (a, b) => b.value - a.value, rap: (a, b) => b.rap - a.rap, owners: (a, b) => b.owners - a.owners, name: (a, b) => a.name.localeCompare(b.name) }[sort] || ((a, b) => b.value - a.value);
    list.sort((a, b) => key(a, b) || a.id - b.id);
    return send(res, 200, { total: list.length, items: list.slice(0, 300), totalValue: list.reduce((n, x) => n + x.value, 0) });
  }
  if (m === 'GET' && p === '/api/values/players') {
    const q = (url.searchParams.get('q') || '').toLowerCase().trim(), sort = url.searchParams.get('sort') || 'value';
    const { items, per } = valuesTable(), total = items.length;
    let rows = [...per.values()].map(({ u, n, val }) => ({ id: u.id, username: u.username, verified: isVerified(u), value: val, rap: userRap(u), items: n, hasAll: total > 0 && n >= total }));
    rows = rows.filter(r => r.items > 0 || (q && r.username.toLowerCase().includes(q)));
    const key = { value: (a, b) => b.value - a.value, rap: (a, b) => b.rap - a.rap, items: (a, b) => b.items - a.items }[sort] || ((a, b) => b.value - a.value);
    rows.sort((a, b) => key(a, b) || a.id - b.id); rows.forEach((r, i) => { r.rank = i + 1; });
    if (q) rows = rows.filter(r => r.username.toLowerCase().includes(q));
    return send(res, 200, { totalItems: total, completionists: rows.filter(r => r.hasAll).length, players: rows.slice(0, 100) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/values\/item\/(\d+)$/))) {
    const it = db.items.find(i => i.id === +g[1] && i.status === 'approved'); if (!it) fail(404, 'No such item');
    const list = [];
    for (const u of db.users) { if (isBanned(u)) continue; const cps = db.copies.filter(c => c.ownerId === u.id && c.itemId === it.id);
      if (cps.length) cps.forEach(c => list.push({ id: u.id, username: u.username, serial: c.serial }));
      else if ((u.inventory || []).includes(it.id)) list.push({ id: u.id, username: u.username, serial: null }); }
    list.sort((a, b) => (a.serial || 1e9) - (b.serial || 1e9) || a.id - b.id);
    return send(res, 200, { item: { id: it.id, name: it.name, imageUrl: '/uploads/' + it.image, value: valueOf(it), rap: it.rap || 0, limited: it.limited || null, price: it.price || 0 }, total: list.length, owners: list.slice(0, 300) });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/values\/player\/(\d+)$/))) {
    const u = db.users.find(x => x.id === +g[1]); if (!u || isBanned(u)) fail(404, 'No such player');
    const { items, per } = valuesTable(), ids = ownedItemIds(u);
    const mine = items.filter(i => ids.has(i.id)).map(i => ({ id: i.id, name: i.name, imageUrl: '/uploads/' + i.image, limited: i.limited || null, value: valueOf(i), rap: i.rap || 0, copies: db.copies.filter(c => c.ownerId === u.id && c.itemId === i.id).map(c => c.serial) })).sort((a, b) => b.value - a.value);
    const missing = items.length - mine.length;
    return send(res, 200, { player: { id: u.id, username: u.username, verified: isVerified(u) }, value: (per.get(u.id) || {}).val || 0, rap: userRap(u), count: mine.length, catalog: items.length, hasAll: items.length > 0 && missing === 0, items: mine });
  }
  /* ---- leaderboards: most Tix / most Robux ---- */
  if (m === 'GET' && p === '/api/leaderboard') {
    const top = key => db.users.filter(x => !isBanned(x) && (x[key] || 0) > 0).sort((a, b) => (b[key] || 0) - (a[key] || 0) || a.id - b.id).slice(0, 50)
      .map((x, i) => ({ rank: i + 1, id: x.id, username: x.username, verified: isVerified(x), value: x[key] || 0 }));
    return send(res, 200, { tix: top('tickets'), robux: top('balance') });
  }
  /* ---- transaction history ---- */
  if (m === 'GET' && p === '/api/transactions') {
    const u = needUser(req); const type = url.searchParams.get('type') || 'purchases';
    const days = { day: 1, week: 7, month: 30, year: 365 }[url.searchParams.get('period')] || 1;
    const ownedGroups = new Set(db.groups.filter(x => x.ownerId === u.id).map(x => x.id));
    const nameOf = id => id ? userName(id) : 'Null';
    if (type === 'summary') {
      const since = Date.now() - days * DAY_MS, tot = {};
      db.sales.forEach(x => { if (x.t >= since && x.sellerId === u.id) tot['Sale of Goods'] = (tot['Sale of Goods'] || 0) + x.earned; });
      db.credits.forEach(x => { if (x.t >= since && x.userId === u.id) tot[x.cat] = (tot[x.cat] || 0) + x.amount; });
      const cats = ['Builders Club Stipend', 'Builders Club Stipend Bonus', 'Sale of Goods', 'Currency Purchase', 'Trade System Trades', 'Promoted Page Conversion Revenue', 'Game Page Conversion Revenue', 'Pending Sales', 'Group Payouts'];
      return send(res, 200, { rows: cats.map(c => ({ name: c, credit: tot[c] || 0 })), total: cats.reduce((n, c) => n + (tot[c] || 0), 0) });
    }
    let list;
    if (type === 'sales') list = db.sales.filter(x => x.sellerId === u.id || (x.sellerGroupId && ownedGroups.has(x.sellerGroupId)))
      .map(x => ({ t: x.t, itemId: x.itemId, memberId: x.buyerId, member: nameOf(x.buyerId), amount: x.earned,
        description: 'Sold ' + x.itemName + (x.kind === 'resale' ? ' (#' + x.serial + ', resale)' : x.sellerGroupId ? ' (group shop, paid to group funds)' : '') }));
    else list = db.sales.filter(x => x.buyerId === u.id)
      .map(x => ({ t: x.t, itemId: x.itemId, memberId: x.sellerId, member: x.sellerGroupId ? ((db.groups.find(g => g.id === x.sellerGroupId) || {}).name || 'Group') : nameOf(x.sellerId), amount: -x.price,
        description: 'Purchased ' + x.itemName + (x.kind === 'resale' ? ' (#' + x.serial + ', resale)' : '') + (x.tix ? ' for ' + x.tix.toLocaleString('en-US') + ' Tix' : '') }));
    if (type !== 'sales' && type !== 'summary') list = list.concat(db.debits.filter(x => x.userId === u.id)
      .map(x => ({ t: x.t, itemId: null, memberId: null, member: x.note || 'Group', amount: -x.amount, description: x.cat + (x.note ? ' (' + x.note + ')' : '') })));
    return send(res, 200, { entries: list.sort((a, b) => b.t - a.t).slice(0, 200) });
  }
  /* ---- resale ---- */
  if (m === 'POST' && (g = p.match(/^\/api\/copies\/(\d+)\/(sell|unsell|buy)$/))) {
    const u = needUser(req); const cp = db.copies.find(c => c.id === +g[1]); const it = cp && db.items.find(i => i.id === cp.itemId);
    if (!cp || !it) fail(404, 'That copy does not exist');
    if (db.settings.marketFrozen && g[2] !== 'unsell') fail(503, 'Trading is paused right now. Please try again later.');
    if (g[2] === 'sell') {
      if (cp.ownerId !== u.id) fail(403, 'You do not own that copy');
      const price = Math.floor(Number(body.price));
      if (!(price >= 1 && price <= MAX_RESALE)) fail(400, 'Price must be between 1 and ' + MAX_RESALE.toLocaleString('en-US'));
      cp.price = price; save(); return send(res, 200, { ok: true, copy: { copyId: cp.id, serial: cp.serial, price } });
    }
    if (g[2] === 'unsell') {
      if (cp.ownerId !== u.id) fail(403, 'You do not own that copy');
      cp.price = null; save(); return send(res, 200, { ok: true });
    }
    /* buy */
    if (!cp.price) fail(409, 'That copy is no longer for sale');
    if (cp.ownerId === u.id) fail(400, "You can't buy your own copy");
    const seller = db.users.find(x => x.id === cp.ownerId); if (!seller) fail(409, 'The seller no longer exists');
    if (isBanned(seller)) fail(409, 'That copy is not available');
    const price = cp.price;
    if (u.balance < price) fail(402, 'Not enough Robux');
    const earned = price - Math.floor(price * RESALE_FEE);
    u.balance -= price; seller.balance += earned;
    recordSale({ kind: 'resale', itemId: it.id, itemName: it.name, serial: cp.serial, buyerId: u.id, sellerId: seller.id, sellerGroupId: null, price, earned });
    cp.ownerId = u.id; cp.price = null; cp.at = Date.now();
    dropIfNoCopies(seller, it.id); if (!u.inventory.includes(it.id)) u.inventory.push(it.id);
    it.rap = it.rap ? Math.max(1, Math.round(it.rap + (price - it.rap) / 10)) : price;       // RAP: moves 1/10 of the way toward each resale price
    it.history = it.history || []; it.history.push({ t: Date.now(), price, rap: it.rap }); if (it.history.length > 1000) it.history.splice(0, it.history.length - 1000);
    it.sales = (it.sales || 0) + 1; it.resales = (it.resales || 0) + 1;
    save(); return send(res, 200, { balance: u.balance, serial: cp.serial });
  }
  /* ---- item trading (limited items only) ---- */
  if (m === 'GET' && (g = p.match(/^\/api\/trade\/inventory\/(\d+)$/))) {      // a person's tradable (limited) copies
    const u = needUser(req); const who = db.users.find(x => x.id === +g[1]);
    if (!who || isBanned(who)) fail(404, 'That user does not exist');
    const items = db.copies.filter(c => c.ownerId === who.id).map(c => {
      const it = db.items.find(i => i.id === c.itemId);
      return it && it.limited && it.status === 'approved' ? Object.assign(pubItem(it, false, false), { copyId: c.id, serial: c.serial, listed: !!c.price }) : null;
    }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name) || a.serial - b.serial);
    return send(res, 200, { user: { id: who.id, username: who.username }, items, fee: TRADE_FEE, slots: TRADE_SLOTS, balance: u.balance });
  }
  if (m === 'POST' && p === '/api/trades') {
    const u = needUser(req);
    if (db.settings.marketFrozen) fail(503, 'Trading is paused right now. Please try again later.');
    if (limited('trade:' + u.id, 30, 3600000)) fail(429, 'You are sending trades too quickly. Please try again later.');
    const to = db.users.find(x => x.id === Math.floor(Number(body.toUserId)));
    if (!to || isBanned(to)) fail(404, 'That user does not exist');
    if (to.id === u.id) fail(400, "You can't trade with yourself");
    const ids = v => {
      const a = (Array.isArray(v) ? v : []).map(x => Math.floor(Number(x)));
      if (a.some(n => !(n > 0))) fail(400, 'Invalid item in the trade');
      if (new Set(a).size !== a.length) fail(400, 'The same item was added twice');
      if (a.length > TRADE_SLOTS) fail(400, 'You can trade up to ' + TRADE_SLOTS + ' items on each side');
      return a;
    };
    const robux = v => { const n = (v === '' || v == null) ? 0 : Math.floor(Number(v)); if (!(n >= 0 && n <= MAX_RESALE)) fail(400, 'Enter a valid Robux amount'); return n; };
    const offer = ids(body.offerCopies), request = ids(body.requestCopies), offerRobux = robux(body.offerRobux), requestRobux = robux(body.requestRobux);
    if (!offer.length && !request.length) fail(400, 'Add at least one item to the trade');
    if (!offer.length && !offerRobux) fail(400, 'Your offer is empty');
    if (!request.length && !requestRobux) fail(400, 'Your request is empty');
    if (db.trades.filter(t => t.fromId === u.id && tradeStatus(t) === 'pending').length >= MAX_OUTBOUND_TRADES) fail(429, 'You already have ' + MAX_OUTBOUND_TRADES + ' open trade requests - cancel some first');
    const t = { id: nid(), fromId: u.id, toId: to.id, offer, request, offerRobux, requestRobux, status: 'pending', createdAt: Date.now() };
    const err = tradeCheck(t, true); if (err) fail(409, err.msg);
    db.trades.push(t); save();
    return send(res, 200, { ok: true, trade: { id: t.id } });
  }
  if (m === 'GET' && p === '/api/trades') {
    const u = needUser(req); const type = url.searchParams.get('type') || 'inbound';
    settleTrades();
    const mine = db.trades.filter(t => t.fromId === u.id || t.toId === u.id);
    const counts = { inbound: mine.filter(t => t.status === 'pending' && t.toId === u.id).length, outbound: mine.filter(t => t.status === 'pending' && t.fromId === u.id).length };
    const list = mine.filter(t => type === 'outbound' ? (t.status === 'pending' && t.fromId === u.id) : type === 'completed' ? t.status === 'accepted'
      : type === 'inactive' ? (t.status !== 'pending' && t.status !== 'accepted') : (t.status === 'pending' && t.toId === u.id))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
    return send(res, 200, { trades: list.map(t => tradeView(t, u)), counts });
  }
  if (m === 'GET' && (g = p.match(/^\/api\/trades\/(\d+)$/))) {
    const u = needUser(req); settleTrades();
    const t = db.trades.find(x => x.id === +g[1]);
    if (!t || (t.fromId !== u.id && t.toId !== u.id)) fail(404, 'Trade not found');
    return send(res, 200, { trade: tradeView(t, u) });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/trades\/(\d+)\/(accept|decline|cancel)$/))) {
    const u = needUser(req); const t = db.trades.find(x => x.id === +g[1]);
    if (!t || (t.fromId !== u.id && t.toId !== u.id)) fail(404, 'Trade not found');
    if (t.status !== 'pending') fail(409, 'This trade is no longer open');
    const close = (s, reason) => { t.status = s; t.resolvedAt = Date.now(); if (reason) t.reason = reason; save(); };
    if (tradeStatus(t) === 'expired') { close('expired'); fail(409, 'This trade has expired'); }
    if (g[2] === 'cancel') { if (t.fromId !== u.id) fail(403, 'Only the sender can cancel a trade'); close('cancelled'); return send(res, 200, { ok: true, status: 'cancelled' }); }
    if (t.toId !== u.id) fail(403, 'Only the person who received the trade can ' + g[2] + ' it');
    if (g[2] === 'decline') { close('declined'); return send(res, 200, { ok: true, status: 'declined' }); }
    if (db.settings.marketFrozen) fail(503, 'Trading is paused right now. Please try again later.');
    const err = tradeCheck(t);
    if (err) { if (err.dead) close('failed', err.msg); fail(409, err.msg); }
    const from = db.users.find(x => x.id === t.fromId), to = u;
    const moved = new Set();
    const move = (ids, dst) => ids.forEach(cid => {
      const cp = db.copies.find(c => c.id === cid); moved.add(cp.itemId);
      cp.ownerId = dst.id; cp.price = null; cp.at = Date.now();
      if (!dst.inventory.includes(cp.itemId)) dst.inventory.push(cp.itemId);
    });
    move(t.offer, to); move(t.request, from);
    moved.forEach(itemId => { dropIfNoCopies(from, itemId); dropIfNoCopies(to, itemId); });      // a worn item that left is taken off
    const pay = (src, dst, amount) => { if (!amount) return; const got = amount - Math.floor(amount * TRADE_FEE); src.balance -= amount; dst.balance += got; recordCredit(dst, 'Trade System Trades', got); };
    pay(from, to, t.offerRobux); pay(to, from, t.requestRobux);
    close('accepted');
    return send(res, 200, { ok: true, status: 'accepted', balance: u.balance });
  }
  /* ---- group ads ---- */
  if (m === 'GET' && p === '/api/ads/serve') {       // public: random live ads of one kind
    const kind = AD_KINDS[url.searchParams.get('kind')] ? url.searchParams.get('kind') : 'banner';
    const n = Math.max(1, Math.min(3, Math.floor(Number(url.searchParams.get('n')) || 1)));
    const pool = db.ads.filter(a => a.kind === kind && adLive(a) && db.groups.some(x => x.id === a.groupId));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const ads = pool.slice(0, n); ads.forEach(a => { a.views = (a.views || 0) + 1; });
    if (ads.length) save();
    return send(res, 200, { ads: ads.map(a => adPub(a)) });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/ads\/(\d+)\/click$/))) {
    const a = db.ads.find(x => x.id === +g[1]);
    if (a && adLive(a) && !limited('adclick:' + clientIp(req) + ':' + a.id, 5, 60000)) { a.clicks = (a.clicks || 0) + 1; save(); }
    return send(res, 200, { ok: true });
  }
  if (m === 'GET' && p === '/api/ads/mine') {
    const u = needUser(req); const owned = db.groups.filter(x => x.ownerId === u.id);
    return send(res, 200, { groups: owned.map(x => ({ id: x.id, name: x.name })), ads: db.ads.filter(a => a.ownerId === u.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(a => adPub(a, true)),
      kinds: Object.keys(AD_KINDS).map(k => Object.assign({ kind: k }, AD_KINDS[k])), maxDays: AD_MAX_DAYS, balance: u.balance });
  }
  if (m === 'POST' && p === '/api/ads') {
    const u = needUser(req);
    if (limited('adc:' + u.id, 10, 3600000)) fail(429, 'Slow down - too many ads created this hour');
    const gr = db.groups.find(x => x.id === Math.floor(Number(body.groupId)));
    if (!gr || gr.ownerId !== u.id) fail(403, 'You can only advertise groups you own');
    const k = AD_KINDS[body.kind]; if (!k) fail(400, 'Pick an ad type');
    const days = Math.floor(Number(body.days)); if (!(days >= 1 && days <= AD_MAX_DAYS)) fail(400, 'Ads run for 1 to ' + AD_MAX_DAYS + ' days');
    if (db.ads.filter(a => a.groupId === gr.id && (a.status === 'pending' || adLive(a))).length >= AD_MAX_OPEN) fail(400, 'This group already has ' + AD_MAX_OPEN + ' ads waiting or running');
    const { buf } = decodeImage(body.image, 1048576); const sz = imageSize(buf);
    if (!sz || sz.w !== k.w || sz.h !== k.h) fail(400, 'This ad type must be exactly ' + k.w + 'x' + k.h + ' pixels');
    const price = k.price * days; if (u.balance < price) fail(402, 'That ad costs R$ ' + price + ' and you do not have enough Robux');
    const image = storeImage(body.image, 1048576); u.balance -= price;
    const a = { id: nid(), groupId: gr.id, ownerId: u.id, kind: body.kind, image, days, price, status: 'pending', rejectReason: '', createdAt: Date.now(), runUntil: 0, views: 0, clicks: 0 };
    db.ads.push(a); save();
    return send(res, 200, { ad: adPub(a, true), balance: u.balance });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/ads\/(\d+)\/cancel$/))) {
    const u = needUser(req); const a = db.ads.find(x => x.id === +g[1]);
    if (!a || a.ownerId !== u.id) fail(404, 'Ad not found');
    if (a.status === 'pending') { a.status = 'cancelled'; adRefund(a); } else if (adLive(a)) { a.status = 'cancelled'; } else fail(409, 'This ad is already over');
    save(); return send(res, 200, { ok: true, balance: u.balance });
  }
  if (m === 'GET' && p === '/api/inventory') {
    const u = needUser(req);
    return send(res, 200, { items: u.inventory.map(id => db.items.find(i => i.id === id)).filter(Boolean).map(i => Object.assign(pubItem(i, true, u.wearing.includes(i.id)), { copies: db.copies.filter(c => c.itemId === i.id && c.ownerId === u.id).length })) });
  }
  if (m === 'POST' && p === '/api/wear') {
    const u = needUser(req); const it = db.items.find(i => i.id === +body.itemId);
    if (!it || !u.inventory.includes(it.id)) fail(404, 'You do not own that item');
    if (it.status !== 'approved') fail(400, 'That item is not available');
    const on = body.wear !== false;
    u.wearing = u.wearing.filter(id => id !== it.id);
    if (on) {
      if (ACCESSORY_TYPES.includes(it.type)) {
        const count = u.wearing.map(id => db.items.find(i => i.id === id)).filter(i => i && ACCESSORY_TYPES.includes(i.type)).length;
        if (count >= MAX_ACCESSORIES) fail(400, 'You can wear up to ' + MAX_ACCESSORIES + ' accessories - take one off first');
      } else {
        u.wearing = u.wearing.filter(id => { const o = db.items.find(i => i.id === id); return o && o.type !== it.type; });   // one per slot
      }
      u.wearing.push(it.id);
    }
    save(); return send(res, 200, { wearing: u.wearing });
  }
  if (m === 'POST' && p === '/api/avatar') {
    const u = needUser(req); const c = body.colors || {};
    BODY_PARTS.forEach(part => { if (c[part] !== undefined) { if (!PALETTE.includes(String(c[part]).toLowerCase())) fail(400, 'Unknown colour'); u.colors[part] = String(c[part]).toLowerCase(); } });
    if (c.build !== undefined) { if (!['classic', 'woman'].includes(c.build)) fail(400, 'Unknown body type'); u.colors.build = c.build; }
    save(); return send(res, 200, { colors: u.colors });
  }
  if (m === 'POST' && p === '/api/assets') {
    const u = needUser(req);
    if (!bcOf(u).perks) fail(403, 'Selling items needs a Builders Club membership - it is free, grab one on the Upgrade page', { needBC: true });
    if (limited('as:' + u.id, 10, 3600000)) fail(429, 'Slow down - too many uploads this hour');
    if (db.items.filter(i => i.creatorId === u.id && i.status === 'pending').length >= 5) fail(400, 'You already have 5 assets waiting for review');
    const name = cleanText(body.name, 50), type = String(body.type || '');
    const price = body.price === undefined || body.price === '' ? 0 : Math.floor(Number(body.price));   // the creator picks the price
    if (name.length < 2) fail(400, 'Give your asset a name');
    if (!USER_TYPES.includes(type)) fail(400, 'Choose Shirt, T-Shirt or Pants');
    if (!(price >= 0 && price <= 1000000)) fail(400, 'Price must be between 0 and 1,000,000');
    const image = storeImage(body.image, 2 * 1048576);
    const it = { id: nid(), name, description: cleanText(body.description, 300), type, price, image, assetFile: null, creatorId: u.id,
      creatorName: u.username, status: 'pending', rejectReason: '', onSale: false, createdAt: Date.now(), sales: 0 };
    db.items.push(it); save(); return send(res, 200, { item: adminItem(it) });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/assets\/(\d+)\/delete$/))) {
    const u = needUser(req); const it = db.items.find(i => i.id === +g[1]);
    if (!it || it.creatorId !== u.id || it.groupId) fail(404, 'No such item');
    if (!USER_TYPES.includes(it.type)) fail(403, 'Only your own clothes can be deleted here');
    db.items = db.items.filter(i => i !== it);
    db.copies = db.copies.filter(c => c.itemId !== it.id);
    db.users.forEach(x => { x.inventory = (x.inventory || []).filter(id => id !== it.id); x.wearing = (x.wearing || []).filter(id => id !== it.id); });
    db.promoCodes = db.promoCodes.filter(x => !(x.rewardType === 'item' && x.rewardValue === it.id));
    delItemFiles(it); save(); log(u, 'deleted own item', it.name);
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && (g = p.match(/^\/api\/assets\/(\d+)\/price$/))) {
    const u = needUser(req); const it = db.items.find(i => i.id === +g[1]);
    if (!it || !USER_TYPES.includes(it.type)) fail(404, 'No such item');
    const gp = it.groupId ? groupOf(it) : null;
    const allowed = it.groupId ? !!(gp && (gp.ownerId === u.id || it.creatorId === u.id) && (gp.ownerId === u.id || gp.members.includes(u.id))) : it.creatorId === u.id;
    if (!allowed) fail(404, 'No such item');
    if (limited('ap:' + u.id, 30, 600000)) fail(429, 'Slow down - too many price changes');
    const price = Math.floor(Number(body.price));
    if (!(price >= 0 && price <= 1000000)) fail(400, 'Price must be between 0 and 1,000,000');
    it.price = price; save();
    return send(res, 200, { item: pubItem(it) });
  }
  if (m === 'GET' && p === '/api/tix') { return send(res, 200, { perRobux: TIX_PER_ROBUX, perPlay: PLAY_TIX, perMinute: MINUTE_ROBUX, perMinuteRobux: MINUTE_ROBUX, dailyCap: PLAY_DAILY_CAP, playSeconds: Math.round(PLAY_MS / 1000) }); }
  if (m === 'POST' && p === '/api/convert-tix') {
    const u = needUser(req); const amt = Math.floor(Number(body.amount));
    if (!(amt >= 1 && amt <= 1000000)) fail(400, 'Enter a whole number of Robux between 1 and 1,000,000');
    if (limited('cx:' + u.id, 30, 600000)) fail(429, 'Slow down');
    if (u.balance < amt) fail(402, 'You only have R$ ' + u.balance);
    u.balance -= amt; u.tickets = (u.tickets || 0) + amt * TIX_PER_ROBUX; save();
    return send(res, 200, { balance: u.balance, tickets: u.tickets, gained: amt * TIX_PER_ROBUX });
  }
  if (m === 'GET' && p === '/api/avatars') {
    const ids = String(url.searchParams.get('ids') || '').split(',').map(Number).filter(n => n > 0).slice(0, 80), out = {};
    ids.forEach(id => { const x = db.users.find(y => y.id === id); if (x && !isBanned(x)) out[id] = { colors: x.colors || {}, wearing: (x.wearing || []).map(i => db.items.find(z => z.id === i)).filter(Boolean).map(i => pubItem(i, true, true)) }; });
    return send(res, 200, { users: out });
  }
  if (m === 'GET' && p === '/api/my-assets') {
    const u = needUser(req);
    return send(res, 200, { items: db.items.filter(i => i.creatorId === u.id && !i.groupId).sort((a, b) => b.createdAt - a.createdAt).map(adminItem) });
  }
  if (m === 'POST' && (p === '/api/promocodes/redeem' || p === '/api/promo/redeem')) {
    const u = needUser(req);
    if (limited('pr:' + u.id, 15, 600000)) fail(429, 'Too many tries. Wait a few minutes.');
    const code = cleanText(body.code, 30).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const promo = db.promoCodes.find(x => x.code === code);
    if (!code || !promo || !promo.active) fail(404, 'Invalid or unrecognized promo code');
    if (promo.claimedBy.includes(u.id)) fail(409, 'You have already redeemed this promo code');
    if (promo.expiresAt && Date.now() > promo.expiresAt) fail(410, 'This promo code has expired');
    if (promo.maxUses > 0 && promo.uses >= promo.maxUses) fail(410, 'This promo code has reached its usage limit');
    let message;
    if (promo.rewardType === 'item') {
      const it = db.items.find(i => i.id === promo.rewardValue);
      if (!it) fail(410, 'The reward for this code no longer exists');
      if (!it.limited && u.inventory.includes(it.id)) fail(409, 'You already own the reward item');
      grantItem(u, it); message = 'You received the item "' + it.name + '"! Check your Inventory.';
    } else if (promo.rewardType === 'tix') { u.tickets = (u.tickets || 0) + promo.rewardValue; message = 'You received ' + promo.rewardValue + ' Tix!'; }
    else { u.balance += promo.rewardValue; message = 'You received ' + promo.rewardValue + ' R$!'; }
    promo.uses++; promo.claimedBy.push(u.id); save();
    return send(res, 200, { message, balance: u.balance, tickets: u.tickets || 0 });
  }
  if (m === 'POST' && p === '/api/change-password') {
    const u = needUser(req);
    if (!(await checkPw(String(body.current || ''), u.passHash))) fail(403, 'Current password is wrong');
    const np = String(body.password || ''); if (np.length < 8 || np.length > 128) fail(400, 'New password must be 8-128 characters');
    u.passHash = await hashPw(np);
    const keep = parseCookies(req).tsid; killSessions(u.id);
    if (keep) db.sessions[sha(keep)] = { uid: u.id, exp: Date.now() + SESSION_MS };
    save(); return send(res, 200, { ok: true });
  }

  /* ---- admin ---- */
  if (p.startsWith('/api/admin/')) {
    const admin = needStaff(req);
    const AP = [   /* which permission each admin route needs (see PERM_RANK) */
      ['GET', /^\/api\/admin\/stats$/, 'dash'], ['GET', /^\/api\/admin\/backgrounds$/, 'mod'], ['GET', /^\/api\/admin\/names$/, 'mod'], ['GET', /^\/api\/admin\/memorial$/, 'settings'], ['POST', /^\/api\/admin\/memorial\/music$/, 'settings'], ['GET', /^\/api\/admin\/site$/, 'dash'], ['POST', /^\/api\/admin\/site\/(close|reopen)$/, 'dash'], ['POST', /^\/api\/admin\/names\/words$/, 'mod'], ['POST', /^\/api\/admin\/names\/auto$/, 'mod'], ['POST', /^\/api\/admin\/names\/\d+\/rename$/, 'mod'], ['POST', /^\/api\/admin\/backgrounds\/\d+\/(approve|reject)$/, 'mod'], ['GET', /^\/api\/admin\/users$/, 'users'],
      ['POST', /^\/api\/admin\/users\/\d+\/(ban|unban)$/, 'ban'], ['POST', /^\/api\/admin\/users\/\d+\/role$/, 'role'],
      ['POST', /^\/api\/admin\/users\/\d+\/reset-password$/, 'reset'], ['POST', /^\/api\/admin\/announcement$/, 'announce'],
      ['POST', /^\/api\/admin\/give$/, 'give'], ['GET', /^\/api\/admin\/verified$/, 'verify'], ['POST', /^\/api\/admin\/verify$/, 'verify'], ['GET', /^\/api\/admin\/star-creators$/, 'verify'], ['POST', /^\/api\/admin\/star-creator$/, 'verify'], ['GET', /^\/api\/admin\/bug-finders$/, 'verify'], ['POST', /^\/api\/admin\/bug-finder$/, 'verify'], ['GET', /^\/api\/admin\/donators$/, 'verify'], ['POST', /^\/api\/admin\/donator$/, 'verify'],
      ['GET', /^\/api\/admin\/promos$/, 'promos'], ['POST', /^\/api\/admin\/(promos|promocodes)$/, 'promos'], ['POST', /^\/api\/admin\/promos\/\d+\/(toggle|delete)$/, 'promos'],
      ['GET', /^\/api\/admin\/places$/, 'games'], ['POST', /^\/api\/admin\/places$/, 'games'], ['POST', /^\/api\/admin\/places\/\d+\/(delete|approve|reject)$/, 'games'],
      ['GET', /^\/api\/admin\/items$/, 'items_view'], ['GET', /^\/api\/admin\/items\/\d+\/file$/, 'items_view'], ['POST', /^\/api\/admin\/items$/, 'items_make'],
      ['POST', /^\/api\/admin\/items\/\d+\/(approve|reject)$/, 'mod'], ['GET', /^\/api\/admin\/ads$/, 'mod'], ['POST', /^\/api\/admin\/ads\/\d+\/(approve|reject|remove)$/, 'mod'], ['POST', /^\/api\/admin\/items\/\d+\/update$/, 'items_edit'],
      ['POST', /^\/api\/admin\/items\/\d+\/delete$/, 'items_delete'], ['GET', /^\/api\/admin\/logs$/, 'logs'],
      ['GET', /^\/api\/admin\/groups$/, 'groups'], ['POST', /^\/api\/admin\/groups\/\d+\/(verify|delete|kick|shop|rename|transfer|funds)$/, 'groups'], ['GET', /^\/api\/admin\/economy$/, 'econ'],
      ['POST', /^\/api\/admin\/users\/\d+\/logout$/, 'ban'], ['POST', /^\/api\/admin\/users\/\d+\/rename$/, 'rename'],
      ['GET', /^\/api\/admin\/users\/\d+\/inventory$/, 'users'], ['POST', /^\/api\/admin\/users\/\d+\/take-item$/, 'inventory'],
      ['GET', /^\/api\/admin\/settings$/, 'settings'], ['POST', /^\/api\/admin\/settings$/, 'settings'], ['POST', /^\/api\/admin\/give-all$/, 'giveall'],
      ['POST', /^\/api\/admin\/items\/bulk$/, 'items_edit'], ['POST', /^\/api\/admin\/roblox-import$/, 'items_make'],
      ['GET', /^\/api\/admin\/fx$/, 'items_view'], ['POST', /^\/api\/admin\/fx$/, 'items_edit'], ['POST', /^\/api\/admin\/fx\/[\w-]+\/(update|delete)$/, 'items_edit']
    ];
    const hit = AP.find(r => r[0] === m && r[1].test(p));
    if (!hit && p !== '/api/admin/me' && userRank(admin) < 4) fail(403, 'Only the Owner can do that', { code: 'perm' });   // routes missing from the table are closed, not open
    if (hit && !can(admin, hit[2])) fail(403, 'Your role (' + ROLE_LABEL[admin.role] + ') cannot do that', { code: 'perm' });
    if (m === 'GET' && p === '/api/admin/ads') {
      const st = url.searchParams.get('status') || 'pending';
      const list = db.ads.filter(a => st === 'live' ? adLive(a) : a.status === st).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
      return send(res, 200, { ads: list.map(a => Object.assign(adPub(a, true), { owner: userName(a.ownerId), ownerId: a.ownerId })) });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/ads\/(\d+)\/(approve|reject|remove)$/))) {
      const a = db.ads.find(x => x.id === +g[1]); if (!a) fail(404, 'Ad not found');
      if (g[2] === 'approve') { if (a.status !== 'pending') fail(409, 'Only pending ads can be approved'); a.status = 'approved'; a.approvedAt = Date.now(); a.runUntil = Date.now() + a.days * DAY_MS; }
      else if (g[2] === 'reject') { if (a.status !== 'pending') fail(409, 'Only pending ads can be rejected'); a.status = 'rejected'; a.rejectReason = cleanText(body.reason, 200); adRefund(a); }
      else { if (a.status === 'pending') adRefund(a); a.status = 'removed'; a.rejectReason = cleanText(body.reason, 200) || a.rejectReason; }
      log(admin, 'Ad ' + g[2], '#' + a.id + ' (' + (db.groups.find(x => x.id === a.groupId) || {}).name + ')'); save();
      return send(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/admin/roblox-import') {      // fetch a Roblox catalog item (link or ID); the panel then uploads it through the normal item route
      if (limited('rbx:' + admin.id, 40, 600000)) fail(429, 'Slow down - too many imports. Try again in a few minutes.');
      let it; try { it = await RBXFETCH.importItem(body.input); } catch (e) { fail(e.status || 502, e.message); }
      return send(res, 200, { item: it });
    }
    /* Owner picks exactly what each staff member can do */
    if (m === 'GET' && p === '/api/admin/permissions') {
      if (userRank(admin) < 4) fail(403, 'Only the Owner can do that', { code: 'perm' });
      return send(res, 200, { perms: PERM_INFO.map(x => Object.assign({ defaultRank: PERM_RANK[x.key] }, x)), roles: ROLE_LABEL,
        staff: db.users.filter(u => userRank(u) >= 1 && userRank(u) < 4).sort((a, b) => userRank(b) - userRank(a) || a.id - b.id)
          .map(u => ({ id: u.id, username: u.username, role: u.role, custom: Array.isArray(u.perms), perms: PERM_INFO.map(x => x.key).filter(k => can(u, k)) })) });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/users\/(\d+)\/permissions$/))) {
      if (userRank(admin) < 4) fail(403, 'Only the Owner can do that', { code: 'perm' });
      const u = db.users.find(x => x.id === +g[1]); if (!u) fail(404, 'No such user');
      if (userRank(u) < 1) fail(400, 'Give them a staff role first (Staff & Roles)');
      if (userRank(u) >= 4) fail(400, 'Owners always have every permission');
      if (body.perms === null) u.perms = null;
      else {
        if (!Array.isArray(body.perms)) fail(400, 'perms must be a list or null');
        const bad = body.perms.filter(k => !PERM_INFO.some(x => x.key === k)); if (bad.length) fail(400, 'Unknown permission: ' + cleanText(String(bad[0]), 30));
        u.perms = [...new Set(body.perms)];
      }
      save(); log(admin, u.perms === null ? 'reset permissions to role defaults' : 'set permissions (' + u.perms.length + ')', u.username);
      return send(res, 200, { ok: true, custom: Array.isArray(u.perms), perms: PERM_INFO.map(x => x.key).filter(k => can(u, k)) });
    }
    if (m === 'GET' && p === '/api/admin/me') {
      return send(res, 200, { id: admin.id, username: admin.username, role: admin.role, label: ROLE_LABEL[admin.role], rank: userRank(admin),
        perms: Object.keys(PERM_RANK).filter(k => can(admin, k)), customPerms: Array.isArray(admin.perms),
        giveLimit: userRank(admin) >= 4 ? null : Object.assign({ perGive: 1000, perDay: 5000 }, (config.giveLimits || {})[admin.role] || {}),
        assignable: ROLES.filter(r => (r === 'owner' ? userRank(admin) >= 4 : rankOf(r) < userRank(admin))).map(r => ({ role: r, label: ROLE_LABEL[r] })) });
    }

    if (m === 'GET' && p === '/api/admin/stats') {
      const now = Date.now(), day = 86400000;
      const st = {
        users: db.users.length, admins: db.users.filter(isStaff).length,
        banned: db.users.filter(isBanned).length, online: db.users.filter(u => u.lastSeen && now - u.lastSeen < 300000).length,
        newToday: db.users.filter(u => now - u.createdAt < day).length,
        pending: db.items.filter(i => i.status === 'pending').length, approved: db.items.filter(i => i.status === 'approved').length,
        rejected: db.items.filter(i => i.status === 'rejected').length, announcement: db.settings.announcement || '', types: ITEM_TYPES, effects: EFFECTS,
        signupsOpen: db.settings.signupsClosed !== true, marketOpen: db.settings.marketFrozen !== true,
        promos: db.promoCodes.filter(x => promoStatus(x) === 'active').length, groups: db.groups.length, groupsVerified: db.groups.filter(x => x.verified).length
      };
      if (!can(admin, 'users')) ['users', 'admins', 'banned', 'online', 'newToday', 'promos', 'groups', 'groupsVerified'].forEach(k => delete st[k]);   // item makers only see item numbers
      return send(res, 200, st);
    }
    if (m === 'POST' && p === '/api/admin/ranks') {
      if (!can(admin, 'role')) fail(403, 'You do not have permission to make ranks');
      const name = String(body.name || '').trim().slice(0, 24), color = /^#[0-9a-fA-F]{6}$/.test(body.color || '') ? body.color : '#7a2fd0';
      if (!name) fail(400, 'Give the rank a name'); if (db.ranks.length >= 50) fail(400, 'Too many ranks');
      if (db.ranks.some(r => r.name.toLowerCase() === name.toLowerCase())) fail(409, 'A rank with that name already exists');
      const r = { id: nid(), name, color }; db.ranks.push(r); log(admin, 'created rank', name); save(); return send(res, 200, { rank: r, ranks: db.ranks });
    }
    if (m === 'DELETE' && (g = p.match(/^\/api\/admin\/ranks\/(\d+)$/))) {
      if (!can(admin, 'role')) fail(403, 'You do not have permission to delete ranks');
      const r = db.ranks.find(x => x.id === +g[1]); if (!r) fail(404, 'Rank not found');
      db.ranks = db.ranks.filter(x => x.id !== r.id); db.users.forEach(x => { x.rankIds = x.rankIds.filter(i => i !== r.id); });
      log(admin, 'deleted rank', r.name); save(); return send(res, 200, { ranks: db.ranks });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/users\/(\d+)\/ranks$/))) {
      if (!can(admin, 'role')) fail(403, 'You do not have permission to give ranks');
      const t = db.users.find(x => x.id === +g[1]); if (!t) fail(404, 'User not found');
      t.rankIds = (Array.isArray(body.rankIds) ? body.rankIds : []).map(Number).filter(i => db.ranks.some(r => r.id === i)).slice(0, 5);
      log(admin, 'set ranks for', t.username); save(); return send(res, 200, { ranks: ranksOf(t) });
    }
    if (m === 'GET' && p === '/api/admin/users') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const users = db.users.filter(u => !q || [u.username, u.discordId, u.discordUsername, String(u.id)].some(v => String(v).toLowerCase().includes(q)))
        .sort((a, b) => b.createdAt - a.createdAt).map(adminUser);
      return send(res, 200, { users, total: db.users.length });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/users\/(\d+)\/(ban|unban|role|reset-password)$/))) {
      const u = db.users.find(x => x.id === +g[1]); if (!u) fail(404, 'No such user');
      const act = g[2], outranks = userRank(admin) > userRank(u);
      if (act === 'ban') {
        if (u.id === admin.id) fail(400, "You can't ban yourself");
        if (!outranks) fail(403, 'You can only ban people ranked below you (' + ROLE_LABEL[u.role] + ' is not)', { code: 'perm' });
        const dd = Number(body.days) || 0;
        if (!can(admin, 'perm_ban') && !(dd > 0 && dd <= 7)) fail(403, 'Your role can only do temporary bans of 1 to 7 days', { code: 'perm' });
        const days = Number(body.days) || 0;
        u.banned = { reason: cleanText(body.reason, 200) || 'No reason given', at: Date.now(), by: admin.username, until: days > 0 ? Date.now() + days * 86400000 : null };
        killSessions(u.id); save(); log(admin, 'ban' + (days > 0 ? ' (' + days + 'd)' : ' (permanent)'), u.username + ': ' + u.banned.reason);
      } else if (act === 'unban') {
        if (!outranks) fail(403, 'You can only unban people ranked below you', { code: 'perm' });
        u.banned = null; save(); log(admin, 'unban', u.username);
      } else if (act === 'role') {
        const role = String(body.role || '');
        if (!ROLES.includes(role)) fail(400, 'Unknown role');
        if (role === 'owner' && userRank(admin) < 4) fail(403, 'Only an Owner can give the Owner role', { code: 'perm' });
        if (u.id === admin.id) fail(400, "You can't change your own role");
        if (!outranks) fail(403, "You can't change the role of someone at or above your level", { code: 'perm' });
        if (role !== 'owner' && rankOf(role) >= userRank(admin)) fail(403, 'You can only hand out roles below your own', { code: 'perm' });
        if (rankOf(role) >= 2 && isBanned(u)) fail(400, 'Unban this user first');
        const before = u.role; u.role = role; if (role === 'user') u.perms = null; save(); log(admin, 'role ' + ROLE_LABEL[before] + ' -> ' + ROLE_LABEL[role], u.username);
      } else {
        if (!outranks) fail(403, 'You can only reset passwords of people ranked below you', { code: 'perm' });
        const temp = crypto.randomBytes(8).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) + crypto.randomInt(10, 99);
        u.passHash = await hashPw(temp); killSessions(u.id); save(); log(admin, 'reset password', u.username);
        return send(res, 200, { tempPassword: temp });
      }
      return send(res, 200, { user: adminUser(u) });
    }
    if (m === 'GET' && p === '/api/admin/backgrounds') {
      return send(res, 200, { backgrounds: db.users.filter(x => x.bgPending).map(x => ({ id: x.id, username: x.username, url: '/uploads/' + x.bgPending.file, at: x.bgPending.at, current: x.bg ? '/uploads/' + x.bg : null })).sort((a, b) => a.at - b.at) });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/backgrounds\/(\d+)\/(approve|reject)$/))) {
      const t = userById(+g[1]); if (!t || !t.bgPending) fail(404, 'Nothing to review for that user');
      const f = t.bgPending.file; t.bgPending = null;
      if (g[2] === 'approve') { if (t.bg) { try { fs.unlinkSync(path.join(UPLOADS, t.bg)); } catch (e) { /* gone */ } } t.bg = f; log(admin, 'approved profile background', t.username); }
      else { try { fs.unlinkSync(path.join(UPLOADS, f)); } catch (e) { /* gone */ } t.balance += BG_COST; recordCredit(t, 'Background Refund', BG_COST); log(admin, 'rejected profile background (refunded R$ ' + BG_COST + ')', t.username); }
      save(); return send(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/admin/names') {
      const flagged = db.users.filter(x => !isBanned(x) && !isConfigAdmin(x) && nameBad(x.username)).map(x => ({ id: x.id, username: x.username, word: nameBad(x.username) }));
      return send(res, 200, { words: db.settings.badWords || [], builtIn: BASE_BAD_WORDS.length, flagged, auto: autoMod() });
    }
    if (m === 'POST' && p === '/api/admin/names/auto') {
      if (userRank(admin) < 4) fail(403, 'Only an Owner can switch this', { code: 'perm' });
      db.settings.autoNameMod = !!body.on; const n = body.on ? sweepNames(admin) : 0; save(); log(admin, 'auto name moderation ' + (body.on ? 'ON' : 'OFF'), n ? n + ' renamed' : '');
      return send(res, 200, { auto: autoMod(), renamed: n });
    }
    if (m === 'POST' && p === '/api/admin/names/words') {
      const w = cleanText(body.word, 30).toLowerCase(); db.settings.badWords = db.settings.badWords || [];
      if (body.remove) db.settings.badWords = db.settings.badWords.filter(x => x !== w);
      else { if (normName(w).length < 3) fail(400, 'Word is too short (3+ letters)'); if (!db.settings.badWords.includes(w)) db.settings.badWords.push(w); }
      const renamed = body.remove ? 0 : sweepNames(admin); save(); log(admin, body.remove ? 'name filter: removed word' : 'name filter: added word', w); return send(res, 200, { words: db.settings.badWords, renamed });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/names\/(\d+)\/rename$/))) {
      const t = userById(+g[1]); if (!t) fail(404, 'No such user'); if (isConfigAdmin(t)) fail(403, 'Owner names cannot be changed here');
      const { old, nn } = safeRename(t);
      save(); log(admin, 'moderated name', old + ' -> ' + nn); return send(res, 200, { ok: true, username: nn });
    }
    /* games (places shown on the Games page) */
    if (m === 'GET' && p === '/api/admin/places') return send(res, 200, { places: db.places.map(x => Object.assign(placePub(x), { playing: x.playing || 0 })) });
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/places\/(\d+)\/approve$/))) {
      const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
      pl.status = 'live'; save(); log(admin, 'approved game', pl.name); return send(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/admin/places') {
      const name = cleanText(body.name, 50); if (name.length < 2) fail(400, 'Name is required');
      const image = storeImage(body.image, 3 * 1048576);
      const pl = { id: nid(), name, image, creator: cleanText(body.creator, 30) || 'Null', playing: Math.max(0, Math.floor(Number(body.playing) || 0)) };
      db.places.push(pl); save(); log(admin, 'added game', name); return send(res, 200, { ok: true });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/places\/(\d+)\/delete$/))) {
      const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
      try { fs.unlinkSync(path.join(UPLOADS, pl.image)); } catch (e) {} placeFiles(pl.id); Object.values(pl.texMap || {}).forEach(f => { try { fs.unlinkSync(path.join(UPLOADS, String(f).replace('/uploads/', ''))); } catch (e) {} });
      db.places = db.places.filter(x => x !== pl); save(); log(admin, 'deleted game', pl.name); return send(res, 200, { ok: true });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/places\/(\d+)\/reject$/))) {
      const pl = db.places.find(x => x.id === +g[1]); if (!pl) fail(404, 'No such game');
      pl.status = 'rejected'; pl.rejectReason = cleanText(body.reason, 200) || 'Does not meet the rules'; save(); log(admin, 'rejected game', pl.name + ': ' + pl.rejectReason); return send(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/admin/site') { if (userRank(admin) < 4) fail(403, 'Only an Owner can do that', { code: 'perm' }); return send(res, 200, { closed: siteClosed(), since: (db.settings.siteClosed || {}).at || null, by: (db.settings.siteClosed || {}).by || null }); }
    if (m === 'POST' && (p === '/api/admin/site/close' || p === '/api/admin/site/reopen')) {
      if (userRank(admin) < 4) fail(403, 'Only an Owner can do that', { code: 'perm' });
      if (p.endsWith('/close')) { db.settings.siteClosed = { at: Date.now(), by: admin.username }; } else { delete db.settings.siteClosed; }
      save(); log(admin, p.endsWith('/close') ? 'CLOSED THE SITE' : 'reopened the site', ''); return send(res, 200, { closed: siteClosed() });
    }
    if (m === 'POST' && p === '/api/admin/memorial/music') {
      if (userRank(admin) < 3) fail(403, 'Admins only', { code: 'perm' });
      if (body.remove) { dropFile(db.memorial.music); db.memorial.music = null; save(); log(admin, 'memorial music removed', ''); return send(res, 200, { musicUrl: null }); }
      const f = storeMp3(body.audio); dropFile(db.memorial.music); db.memorial.music = f; save(); log(admin, 'memorial music changed', f); return send(res, 200, { musicUrl: '/uploads/' + f });
    }
    if (m === 'GET' && p === '/api/admin/memorial') return send(res, 200, { musicUrl: db.memorial.music ? '/uploads/' + db.memorial.music : null, clicks: Object.keys(db.memorial.clicks).length });
    if (m === 'POST' && p === '/api/admin/announcement') {
      db.settings.announcement = cleanText(body.text, 160); save(); log(admin, 'announcement', db.settings.announcement);
      return send(res, 200, { ok: true });
    }

    /* give currency / items */
    if (m === 'POST' && p === '/api/admin/give') {
      const u = findUser(body.user); if (!u) fail(404, 'No user found for "' + cleanText(body.user, 40) + '"');
      const num = v => { const n = Number(v === '' || v == null ? 0 : v); return Number.isFinite(n) ? Math.trunc(n) : NaN; };
      const temps = num(body.temps), tix = num(body.tix), itemId = num(body.itemId);
      if ([temps, tix, itemId].some(Number.isNaN)) fail(400, 'Amounts and the item ID must be plain numbers');
      if (itemId < 0) fail(400, 'Bad item ID');
      if (!temps && !tix && !itemId) fail(400, 'Enter an amount of Robux, Tix or an item ID');
      if (userRank(admin) >= 4) { if (Math.abs(temps) > 100000000 || Math.abs(tix) > 100000000) fail(400, 'Amount is too large'); }
      else {   /* Executives have a per-give and a per-day limit (config.json > giveLimits.executive); taking currency away is not limited */
        const lim = Object.assign({ perGive: 1000, perDay: 5000 }, (config.giveLimits || {})[admin.role] || {});
        const day = new Date().toISOString().slice(0, 10); if (!admin.gaveToday || admin.gaveToday.d !== day) admin.gaveToday = { d: day, temps: 0, tix: 0 };
        const addT = Math.max(0, temps), addX = Math.max(0, tix);
        if (addT > lim.perGive || addX > lim.perGive || -temps > lim.perGive || -tix > lim.perGive) fail(400, 'Too much at once - your limit is ' + lim.perGive.toLocaleString('en-US') + ' per give');
        if (admin.gaveToday.temps + addT > lim.perDay || admin.gaveToday.tix + addX > lim.perDay)
          fail(400, 'Daily limit reached - you can give ' + lim.perDay.toLocaleString('en-US') + ' R$ and ' + lim.perDay.toLocaleString('en-US') + ' Tix per day (given today: ' + admin.gaveToday.temps + ' R$, ' + admin.gaveToday.tix + ' Tix)');
      }
      if (u.balance + temps < 0 || (u.tickets || 0) + tix < 0) fail(400, 'That would make the balance negative');
      let item = null;
      if (itemId) { item = db.items.find(i => i.id === itemId); if (!item) fail(404, 'No item with that ID'); if (!item.limited && u.inventory.includes(itemId)) fail(409, 'They already own that item'); }
      if (item) grantItem(u, item);
      u.balance += temps; u.tickets = (u.tickets || 0) + tix;
      if (userRank(admin) < 4 && admin.gaveToday) { admin.gaveToday.temps += Math.max(0, temps); admin.gaveToday.tix += Math.max(0, tix); }
      save(); log(admin, 'gave', u.username + ' (#' + u.id + '): ' + [temps && temps + ' R$', tix && tix + ' Tix', item && 'item ' + item.name].filter(Boolean).join(', '));
      return send(res, 200, { user: adminUser(u) });
    }

    /* ---- more user tools ---- */
    if (m === 'GET' && (g = p.match(/^\/api\/admin\/users\/(\d+)\/inventory$/))) {
      const u = db.users.find(x => x.id === +g[1]); if (!u) fail(404, 'No such user');
      return send(res, 200, { user: adminUser(u), items: (u.inventory || []).map(id => db.items.find(i => i.id === id)).filter(Boolean)
        .map(i => ({ id: i.id, name: i.name, type: i.type, imageUrl: '/uploads/' + i.image, limited: i.limited || null, copies: db.copies.filter(c => c.itemId === i.id && c.ownerId === u.id).map(c => c.serial), worn: (u.wearing || []).includes(i.id) })) });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/users\/(\d+)\/(logout|rename|take-item)$/))) {
      const u = db.users.find(x => x.id === +g[1]); if (!u) fail(404, 'No such user');
      if (u.id !== admin.id && userRank(admin) <= userRank(u)) fail(403, 'You can only do that to people ranked below you', { code: 'perm' });
      if (g[2] === 'logout') { killSessions(u.id); save(); log(admin, 'forced logout', u.username); return send(res, 200, { ok: true }); }
      if (g[2] === 'rename') {
        const nn = cleanText(body.username, 20);
        if (!/^[A-Za-z0-9_]{3,20}$/.test(nn)) fail(400, 'Username must be 3-20 letters, numbers or underscores');
        if (db.users.some(x => x.id !== u.id && x.usernameLower === nn.toLowerCase())) fail(409, 'That username is taken');
        if (RESERVED.includes(nn.toLowerCase()) && userRank(admin) < 4) fail(400, 'That username is reserved');
        const old = u.username; u.username = nn; u.usernameLower = nn.toLowerCase(); save(); log(admin, 'renamed user', old + ' -> ' + nn);
        return send(res, 200, { user: adminUser(u) });
      }
      const itemId = Math.floor(Number(body.itemId)), it = db.items.find(i => i.id === itemId);
      if (!it || !(u.inventory || []).includes(itemId)) fail(404, 'They do not own that item');
      u.inventory = u.inventory.filter(x => x !== itemId); u.wearing = (u.wearing || []).filter(x => x !== itemId);
      db.copies = db.copies.filter(c => !(c.itemId === itemId && c.ownerId === u.id));
      save(); log(admin, 'took item', it.name + ' from ' + u.username);
      return send(res, 200, { user: adminUser(u) });
    }
    /* ---- custom effect library ---- */
    if (m === 'GET' && p === '/api/admin/fx') return send(res, 200, { effects: db.fxLib.map(fxPub), modes: FX_MODES });
    if (m === 'POST' && (p === '/api/admin/fx' || (g = p.match(/^\/api\/admin\/fx\/([\w-]+)\/(update|delete)$/)))) {
      const e = g ? db.fxLib.find(x => x.id === g[1]) : null;
      if (g && !e) fail(404, 'No such effect');
      if (g && g[2] === 'delete') {
        try { fs.unlinkSync(path.join(UPLOADS, e.file)); } catch (er) { /* already gone */ }
        db.fxLib = db.fxLib.filter(x => x !== e);
        db.items.forEach(i => { if (i.fxCustom) i.fxCustom = i.fxCustom.filter(c => c.id !== e.id); });
        save(); log(admin, 'deleted effect', e.name); return send(res, 200, { ok: true });
      }
      const nm = cleanText(body.name, 40) || (e && e.name) || ''; if (!nm) fail(400, 'Give the effect a name');
      const f = e || { id: 'fx' + nid(), createdAt: Date.now() };
      f.name = nm;
      f.mode = FX_MODES.includes(body.mode) ? body.mode : (f.mode || 'rise');
      f.size = Math.max(0.05, Math.min(5, Number(body.size) || f.size || 0.6));
      f.count = Math.max(1, Math.min(24, Math.round(Number(body.count) || f.count || 6)));
      f.speed = Math.max(0.1, Math.min(5, Number(body.speed) || f.speed || 1));
      f.opacity = Math.max(0.05, Math.min(1, Number(body.opacity) || f.opacity || 1));
      f.blend = body.blend === 'normal' ? 'normal' : (body.blend === 'add' ? 'add' : (f.blend || 'add'));
      if (body.image) {
        const nf = storeImage(body.image, 1048576);
        if (e) { try { fs.unlinkSync(path.join(UPLOADS, e.file)); } catch (er) { /* ignore */ } }
        f.file = nf;
      }
      if (!f.file) fail(400, 'Upload an image for the effect (PNG with transparency works best)');
      if (!e) db.fxLib.push(f);
      save(); log(admin, e ? 'edited effect' : 'created effect', f.name);
      return send(res, 200, { effect: fxPub(f) });
    }
    /* ---- site switches ---- */
    if (m === 'GET' && p === '/api/admin/settings') return send(res, 200, { signupsOpen: db.settings.signupsClosed !== true, marketOpen: db.settings.marketFrozen !== true });
    if (m === 'POST' && p === '/api/admin/settings') {
      if (body.signupsOpen !== undefined) { db.settings.signupsClosed = !body.signupsOpen; log(admin, body.signupsOpen ? 'opened sign-ups' : 'closed sign-ups', ''); }
      if (body.marketOpen !== undefined) { db.settings.marketFrozen = !body.marketOpen; log(admin, body.marketOpen ? 'resumed the shop + trading' : 'paused the shop + trading', ''); }
      save(); return send(res, 200, { signupsOpen: db.settings.signupsClosed !== true, marketOpen: db.settings.marketFrozen !== true });
    }
    /* ---- give to EVERYONE (Owner only): Robux, Tix and / or an item ---- */
    if (m === 'POST' && p === '/api/admin/give-all') {
      const num = v => { const n = Number(v === '' || v == null ? 0 : v); return Number.isFinite(n) ? Math.trunc(n) : NaN; };
      const temps = num(body.temps), tix = num(body.tix), itemId = num(body.itemId);
      if ([temps, tix, itemId].some(Number.isNaN) || temps < 0 || tix < 0 || itemId < 0) fail(400, 'Use plain positive numbers');
      if (!temps && !tix && !itemId) fail(400, 'Enter Robux, Tix or an item ID');
      if (temps > 1000000 || tix > 1000000) fail(400, 'Amount per person is too large (max 1,000,000)');
      let item = null; if (itemId) { item = db.items.find(i => i.id === itemId); if (!item) fail(404, 'No item with that ID'); if (item.limited) fail(400, 'Limited items cannot be given to everyone'); }
      let n = 0;
      db.users.forEach(u => { if (isBanned(u)) return; if (item && !u.inventory.includes(item.id)) u.inventory.push(item.id); u.balance += temps; u.tickets = (u.tickets || 0) + tix; n++; });
      save(); log(admin, 'gave to everyone', [temps && temps + ' R$', tix && tix + ' Tix', item && 'item ' + item.name].filter(Boolean).join(', ') + ' (' + n + ' people)');
      return send(res, 200, { ok: true, people: n });
    }

    /* verified checkmarks */
    if (m === 'GET' && p === '/api/admin/verified') {
      return send(res, 200, { users: db.users.filter(u => u.verified).map(adminUser) });
    }
    if (m === 'POST' && p === '/api/admin/verify') {
      const u = findUser(body.user); if (!u) fail(404, 'No user found for "' + cleanText(body.user, 40) + '"');
      u.verified = body.verified !== false; save(); log(admin, u.verified ? 'gave checkmark' : 'removed checkmark', u.username);
      return send(res, 200, { user: adminUser(u) });
    }
    /* Bug Finder badge (given to people who report real bugs) */
    if (m === 'GET' && p === '/api/admin/bug-finders') {
      return send(res, 200, { users: db.users.filter(u => u.bugFinder).map(adminUser) });
    }
    if (m === 'POST' && p === '/api/admin/bug-finder') {
      const u = findUser(body.user); if (!u) fail(404, 'No user found for "' + cleanText(body.user, 40) + '"');
      u.bugFinder = body.bugFinder !== false; save(); log(admin, u.bugFinder ? 'gave Bug Finder badge' : 'removed Bug Finder badge', u.username);
      return send(res, 200, { user: adminUser(u) });
    }
    /* Donator badge (gold hexagon coin, given to people who support the site) */
    if (m === 'GET' && p === '/api/admin/donators') {
      return send(res, 200, { users: db.users.filter(u => u.donator).map(adminUser) });
    }
    if (m === 'POST' && p === '/api/admin/donator') {
      const u = findUser(body.user); if (!u) fail(404, 'No user found for "' + cleanText(body.user, 40) + '"');
      u.donator = body.donator !== false; save(); log(admin, u.donator ? 'gave Donator badge' : 'removed Donator badge', u.username);
      return send(res, 200, { user: adminUser(u) });
    }
    /* Star Creator badge (blue shooting star on the profile) */
    if (m === 'GET' && p === '/api/admin/star-creators') {
      return send(res, 200, { users: db.users.filter(u => u.starCreator).map(adminUser) });
    }
    if (m === 'POST' && p === '/api/admin/star-creator') {
      const u = findUser(body.user); if (!u) fail(404, 'No user found for "' + cleanText(body.user, 40) + '"');
      u.starCreator = body.starCreator !== false; save(); log(admin, u.starCreator ? 'gave Star Creator badge' : 'removed Star Creator badge', u.username);
      return send(res, 200, { user: adminUser(u) });
    }

    /* promo codes */
    if (m === 'GET' && p === '/api/admin/promos') return send(res, 200, { promos: db.promoCodes.slice().sort((a, b) => b.createdAt - a.createdAt).map(adminPromo) });
    if (m === 'POST' && (p === '/api/admin/promos' || p === '/api/admin/promocodes')) { const pr = makePromo(body, admin); return send(res, 200, { ok: true, promo: adminPromo(pr), code: pr.code }); }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/promos\/(\d+)\/(toggle|delete)$/))) {
      const pr = db.promoCodes.find(x => x.id === +g[1]); if (!pr) fail(404, 'No such code');
      if (g[2] === 'toggle') { pr.active = !pr.active; log(admin, pr.active ? 'enabled promo' : 'disabled promo', pr.code); }
      else { db.promoCodes = db.promoCodes.filter(x => x !== pr); log(admin, 'deleted promo', pr.code); }
      save(); return send(res, 200, { ok: true });
    }


    /* items / moderation */
    if (m === 'GET' && p === '/api/admin/items') {
      const st = url.searchParams.get('status') || '';
      const items = db.items.filter(i => !st || i.status === st).sort((a, b) => b.createdAt - a.createdAt).map(adminItem);
      return send(res, 200, { items });
    }
    if (m === 'POST' && p === '/api/admin/items') {           // official item / accessory upload
      const name = cleanText(body.name, 50), type = String(body.type || ''), price = Math.floor(Number(body.price));
      if (name.length < 2) fail(400, 'Name is required');
      if (!ITEM_TYPES.includes(type)) fail(400, 'Pick a valid type');
      if (!(price >= 0 && price <= 1000000)) fail(400, 'Price must be 0 - 1,000,000');
      const image = storeImage(body.image, 3 * 1048576);
      const { assetFile, texture, warning } = takeAsset(body);
      const it = { id: nid(), name, description: cleanText(body.description, 300), type, price, image, texture, assetFile, creatorId: admin.id,
        creatorName: admin.username, official: true, status: 'approved', rejectReason: '', onSale: body.onSale !== false, createdAt: Date.now(), sales: 0 };
      readLimited(body, it);
      readPlacement(body, it);
      db.items.push(it); save(); log(admin, 'uploaded item', it.name + ' (' + type + ')');
      return send(res, 200, { item: adminItem(it), warning: warning || undefined });
    }
    if (m === 'POST' && p === '/api/admin/items/bulk') {   // several official items at once: on sale / off sale / change price by a percentage
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(n => Number.isInteger(n)).slice(0, 500);
      const its = db.items.filter(i => ids.includes(i.id) && i.official && !i.groupId);
      if (!its.length) fail(400, 'Pick at least one official item');
      const act = String(body.action || '');
      if (act === 'onsale') its.forEach(i => { if (i.limited !== 'L') i.onSale = true; });
      else if (act === 'offsale') its.forEach(i => { i.onSale = false; });
      else if (act === 'percent') {
        const pc = Number(body.percent); if (!Number.isFinite(pc) || pc < -90 || pc > 1000) fail(400, 'Percent must be between -90 and 1000');
        its.forEach(i => { i.price = Math.max(0, Math.min(1000000, Math.round(i.price * (1 + pc / 100)))); });
      } else fail(400, 'Unknown bulk action');
      save(); log(admin, 'bulk ' + act + (act === 'percent' ? ' ' + body.percent + '%' : ''), its.length + ' item(s)');
      return send(res, 200, { ok: true, changed: its.length });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/items\/(\d+)\/(approve|reject|delete|update)$/))) {
      const it = db.items.find(i => i.id === +g[1]); if (!it) fail(404, 'No such item');
      const act = g[2];
      if (act === 'approve') {
        const price = body.price === undefined ? it.price : Math.floor(Number(body.price));
        if (!(price >= 0 && price <= 1000000)) fail(400, 'Bad price');
        it.status = 'approved'; it.rejectReason = ''; it.price = price; it.onSale = true; save(); log(admin, 'approved asset', it.name + ' by ' + it.creatorName);
      } else if (act === 'reject') {
        it.status = 'rejected'; it.onSale = false; it.rejectReason = cleanText(body.reason, 200) || 'Does not meet the rules'; save();
        db.users.forEach(u => { u.wearing = u.wearing.filter(id => id !== it.id); });
        log(admin, 'rejected asset', it.name + ' by ' + it.creatorName + ': ' + it.rejectReason);
      } else if (act === 'update') {
        if (body.price !== undefined) { const pr = Math.floor(Number(body.price)); if (!(pr >= 0 && pr <= 1000000)) fail(400, 'Bad price'); it.price = pr; }
        if (body.value !== undefined) { const v = Math.floor(Number(body.value)); if (!(v >= 0 && v <= 1000000000)) fail(400, 'Bad value'); it.value = v; }
        if (body.onSale !== undefined) it.onSale = !!body.onSale;
        if (body.limited !== undefined || body.stock !== undefined) readLimited(body, it);
        if (body.name !== undefined) { const n = cleanText(body.name, 50); if (n.length < 2) fail(400, 'Bad name'); it.name = n; }
        if (body.description !== undefined) it.description = cleanText(body.description, 300);
        if (body.type !== undefined && body.type !== it.type) {
          if (!ITEM_TYPES.includes(String(body.type))) fail(400, 'Pick a valid type');
          const wasAcc = ACCESSORY_TYPES.includes(it.type); it.type = String(body.type);
          if (wasAcc !== ACCESSORY_TYPES.includes(it.type)) db.users.forEach(u => { u.wearing = (u.wearing || []).filter(id => id !== it.id); });   // slot changed: everyone takes it off
        }
        readPlacement(body, it);
        save(); log(admin, 'edited item', it.name);
      } else {
        db.items = db.items.filter(i => i !== it);
        db.copies = db.copies.filter(c => c.itemId !== it.id);
        db.users.forEach(u => { u.inventory = (u.inventory || []).filter(id => id !== it.id); u.wearing = (u.wearing || []).filter(id => id !== it.id); });
        db.promoCodes = db.promoCodes.filter(x => !(x.rewardType === 'item' && x.rewardValue === it.id));
        delItemFiles(it); save(); log(admin, 'deleted item', it.name);
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { item: adminItem(it) });
    }
    if (m === 'GET' && (g = p.match(/^\/api\/admin\/items\/(\d+)\/file$/))) {
      const it = db.items.find(i => i.id === +g[1]);
      if (!it || !it.assetFile) fail(404, 'No file');
      const fp = path.join(FILES, it.assetFile.file);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="' + it.assetFile.orig + '"', 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(fp).pipe(res);
    }
    if (m === 'GET' && p === '/api/admin/logs') return send(res, 200, { logs: db.logs.slice(0, 100) });
    /* ---- groups (admin) ---- */
    if (m === 'GET' && p === '/api/admin/groups') {
      const q = (url.searchParams.get('q') || '').toLowerCase().trim();
      const list = db.groups.filter(x => !q || x.name.toLowerCase().includes(q) || String(x.id) === q || userName(x.ownerId).toLowerCase().includes(q))
        .sort((a, b) => (b.verified ? 1 : 0) - (a.verified ? 1 : 0) || b.members.length - a.members.length).slice(0, 200)
        .map(x => ({ id: x.id, name: x.name, emblem: x.emblem ? '/uploads/' + x.emblem : null, owner: userName(x.ownerId), ownerId: x.ownerId, members: x.members.length,
          verified: !!x.verified, shopEnabled: !!x.shopEnabled, shopLocked: !!x.shopLocked, funds: x.funds || 0, items: db.items.filter(i => i.groupId === x.id).length, createdAt: x.createdAt }));
      return send(res, 200, { groups: list, total: db.groups.length, verified: db.groups.filter(x => x.verified).length });
    }
    if (m === 'POST' && (g = p.match(/^\/api\/admin\/groups\/(\d+)\/(verify|delete|kick|shop|rename|transfer|funds)$/))) {
      const gr = db.groups.find(x => x.id === +g[1]); if (!gr) fail(404, 'No such group');
      if (g[2] === 'rename') {
        const nm = cleanText(body.name, 50); if (nm.length < 3) fail(400, 'Group names need at least 3 characters');
        if (db.groups.some(x => x.id !== gr.id && x.name.toLowerCase() === nm.toLowerCase())) fail(409, 'That group name is already taken');
        const old = gr.name; gr.name = nm; db.items.forEach(i => { if (i.groupId === gr.id) i.creatorName = nm; }); save(); log(admin, 'renamed group', old + ' -> ' + nm);
        return send(res, 200, { ok: true });
      }
      if (g[2] === 'transfer') {
        const nu = findUser(body.user); if (!nu) fail(404, 'No user found for "' + cleanText(body.user, 40) + '"');
        if (nu.id === gr.ownerId) fail(400, 'They already own it');
        if (!gr.members.includes(nu.id)) gr.members.push(nu.id);
        const old = userName(gr.ownerId); gr.ownerId = nu.id; db.items.forEach(i => { if (i.groupId === gr.id) i.creatorId = nu.id; }); save(); log(admin, 'transferred group', gr.name + ': ' + old + ' -> ' + nu.username);
        return send(res, 200, { ok: true, owner: nu.username });
      }
      if (g[2] === 'funds') {
        if (userRank(admin) < 4) fail(403, 'Only Owners can change group funds', { code: 'perm' });
        const f = Math.floor(Number(body.funds)); if (!(f >= 0 && f <= 100000000)) fail(400, 'Funds must be between 0 and 100,000,000');
        log(admin, 'set group funds', gr.name + ': ' + (gr.funds || 0) + ' -> ' + f); gr.funds = f; save(); return send(res, 200, { ok: true });
      }
      if (g[2] === 'verify') { gr.verified = body.verified === undefined ? !gr.verified : !!body.verified; save(); log(admin, gr.verified ? 'verified group' : 'removed group checkmark', gr.name + ' (#' + gr.id + ')'); }
      else if (g[2] === 'shop') { gr.shopLocked = body.locked === undefined ? !gr.shopLocked : !!body.locked; if (gr.shopLocked) gr.shopEnabled = false; save(); log(admin, gr.shopLocked ? 'locked group shop' : 'unlocked group shop', gr.name + ' (#' + gr.id + ')'); }
      else if (g[2] === 'kick') {
        const t = +body.userId; if (t === gr.ownerId) fail(400, 'You cannot remove the owner - delete the group instead');
        if (!gr.members.includes(t)) fail(404, 'That person is not in the group');
        gr.members = gr.members.filter(id => id !== t); save(); log(admin, 'removed member from group', userName(t) + ' from ' + gr.name);
      } else {
        const owner = db.users.find(x => x.id === gr.ownerId); if (owner) owner.balance += gr.funds || 0;
        db.items.forEach(i => { if (i.groupId === gr.id) { i.onSale = false; i.creatorName = gr.name; } });
        db.groups = db.groups.filter(x => x !== gr); save(); log(admin, 'deleted group', gr.name + ' (#' + gr.id + ')');
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { ok: true, verified: !!gr.verified, shopLocked: !!gr.shopLocked, members: gr.members.length });
    }
    /* ---- economy report ---- */
    if (m === 'GET' && p === '/api/admin/economy') {
      const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
      const real = db.users.filter(x => !isBanned(x));
      const sold = db.items.filter(i => i.sales).sort((a, b) => (b.sales || 0) - (a.sales || 0)).slice(0, 10)
        .map(i => ({ id: i.id, name: i.name, type: i.type, price: i.price, sales: i.sales || 0, revenue: (i.sales || 0) * (i.price || 0), by: groupOf(i) ? groupOf(i).name : (i.creatorName || 'Null') }));
      return send(res, 200, { users: db.users.length, robux: sum(db.users, x => x.balance), tix: sum(db.users, x => x.tickets), avg: real.length ? Math.round(sum(real, x => x.balance) / real.length) : 0,
        groupFunds: sum(db.groups, x => x.funds), groups: db.groups.length, groupItems: db.items.filter(i => i.groupId).length,
        items: db.items.length, onSale: db.items.filter(i => i.status === 'approved' && i.onSale).length, copies: (db.copies || []).length, totalSales: sum(db.items, x => x.sales),
        richest: db.users.slice().sort((a, b) => b.balance - a.balance).slice(0, 10).map(x => ({ id: x.id, username: x.username, balance: x.balance })), top: sold });
    }
  }
  fail(404, 'Not found');
}

/* ---------------------------------------------------------------- static / error pages */
const ERROR_TEXT = { 400: 'Bad request', 403: 'Access denied', 404: 'Page Not Found', 405: 'Method not allowed', 500: 'Server error' };
const ERROR_TITLE = { 400: 'That request was not valid', 403: 'You do not have access to this page', 404: 'Page cannot be found or no longer exists', 405: 'That is not allowed here', 500: 'Something went wrong on our side' };
function sendError(res, code) {
  let html;
  try { html = fs.readFileSync(path.join(PUBLIC, 'error.html'), 'utf8'); } catch (e) { html = '<h1>{{CODE}} {{TEXT}}</h1>'; }
  html = html.replace(/\{\{CODE\}\}/g, String(code)).replace(/\{\{TEXT\}\}/g, ERROR_TEXT[code] || 'Error').replace(/\{\{TITLE\}\}/g, ERROR_TITLE[code] || 'Something went wrong');
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.obj', '.mjs', '.xml', '.md']);
const ZCACHE = new Map(); let zBytes = 0; const ZMAX = 64 * 1048576;       // compressed copies are kept in memory (keyed by file + modified time)
function compressed(fp, st, enc, cb) {
  const key = enc + '|' + fp + '|' + st.mtimeMs + '|' + st.size, hit = ZCACHE.get(key); if (hit) return cb(null, hit);
  fs.readFile(fp, (err, buf) => {
    if (err) return cb(err);
    const done = (e2, out) => { if (e2) return cb(e2); if (zBytes + out.length > ZMAX) { ZCACHE.clear(); zBytes = 0; } ZCACHE.set(key, out); zBytes += out.length; cb(null, out); };
    if (enc === 'br') zlib2.brotliCompress(buf, { params: { [zlib2.constants.BROTLI_PARAM_QUALITY]: 5, [zlib2.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, done);
    else zlib2.gzip(buf, { level: 6 }, done);
  });
}
function sendFile(res, fp, extra) {
  fs.stat(fp, (err, st) => {
    if (err || !st.isFile()) return sendError(res, 404);
    const req = res.req, ext = path.extname(fp).toLowerCase(), etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
    const base = Object.assign({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'ETag': etag, 'Vary': 'Accept-Encoding' }, extra || {});
    if (base['Cache-Control'] === 'no-store' && /text\/html/.test(base['Content-Type']) && !base['X-Robots-Tag']) base['Cache-Control'] = 'no-cache';   // pages: always revalidate, but answer 304 (no body) when unchanged
    if (req && req.headers['if-none-match'] === etag) { res.writeHead(304, base); return res.end(); }
    const enc = COMPRESSIBLE.has(ext) && st.size > 600 ? (acceptsEnc(req, 'br') ? 'br' : acceptsEnc(req, 'gzip') ? 'gzip' : '') : '';
    if (enc) return compressed(fp, st, enc, (e, z) => {
      if (e) { res.writeHead(500); return res.end(); }
      res.writeHead(200, Object.assign(base, { 'Content-Encoding': enc, 'Content-Length': z.length })); res.end(z);
    });
    res.writeHead(200, Object.assign(base, { 'Content-Length': st.size }));
    if (req && req.method === 'HEAD') return res.end();
    fs.createReadStream(fp).pipe(res);
  });
}
const spaPage = res => sendFile(res, path.join(PUBLIC, 'index.html'), { 'Cache-Control': 'no-store' });
function sendAudio(req, res, fp) {   // mp3 with Range support (browsers need it to loop and seek)
  fs.stat(fp, (err, st) => {
    if (err || !st.isFile()) return sendError(res, 404);
    const h = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (r && (r[1] || r[2])) {
      let a = r[1] === '' ? st.size - Math.min(+r[2], st.size) : +r[1], b = r[1] === '' || r[2] === '' ? st.size - 1 : Math.min(+r[2], st.size - 1);
      if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      res.writeHead(206, Object.assign(h, { 'Content-Range': 'bytes ' + a + '-' + b + '/' + st.size, 'Content-Length': b - a + 1 }));
      return req.method === 'HEAD' ? res.end() : fs.createReadStream(fp, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, Object.assign(h, { 'Content-Length': st.size })); if (req.method === 'HEAD') return res.end(); fs.createReadStream(fp).pipe(res);
  });
}
function serveStatic(req, res, url) {
  let p; try { p = decodeURIComponent(url.pathname); } catch (e) { return sendError(res, 400); }
  if (p === '/') return spaPage(res);
  if (p === OWNER_PATH || p === OWNER_PATH + '/') return sendFile(res, path.join(PUBLIC, 'owner.html'), { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' });
  if (p === '/owner.html') return sendError(res, 404);
  if (p === '/client' || p === '/client/') {
    /* 01.html pulls three.js / Lua (fengari) / PeerJS from CDNs, decodes meshes in blob workers and talks to the PeerJS cloud: relax the CSP for this one page */
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; worker-src 'self' blob:; " +
      "connect-src 'self' blob: data: ws: wss: https:; img-src 'self' data: blob: https:; media-src 'self' blob: data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    return sendFile(res, path.join(PUBLIC, '01.html'), { 'Cache-Control': 'no-store' });   // joining a game runs 01.html
  }
  if (p === '/admin' || p === '/admin/') {
    const u = getUser(req);
    if (!u || !isStaff(u)) { res.writeHead(302, { Location: '/' }); return res.end(); }
    return sendFile(res, path.join(PUBLIC, 'admin.html'), { 'Cache-Control': 'no-store' });
  }
  if (p === '/admin.html' || p === '/error.html' || p === '/index.html') { res.writeHead(302, { Location: p === '/admin.html' ? '/admin' : '/' }); return res.end(); }
  if (p.startsWith('/uploads/')) {
    const f = p.slice(9);
    if (/^[a-f0-9]{32}\.mp3$/.test(f)) return sendAudio(req, res, path.join(UPLOADS, f));
    if (!/^[a-f0-9]{32}\.(png|jpg|gif|webp)$/.test(f)) return sendError(res, 404);
    return sendFile(res, path.join(UPLOADS, f), { 'Cache-Control': 'public, max-age=31536000, immutable' });
  }
  if (p === '/audio/menu.mp3') return sendAudio(req, res, path.join(PUBLIC, 'audio', 'menu.mp3'));
  /* pretty URLs handled by the app: /user/12, /item/7, /catalog, /games ... (the page shows its own 404 if the thing doesn't exist) */
  if (!path.extname(p)) return spaPage(res);
  const fp = path.normalize(path.join(PUBLIC, p));
  if (!fp.startsWith(PUBLIC + path.sep)) return sendError(res, 403);
  sendFile(res, fp, { 'Cache-Control': p.endsWith('.html') ? 'no-store' : /^\/(img|models)\//.test(p) ? 'public, max-age=60' : 'public, max-age=300' });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self' blob: ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (siteClosed()) {   /* the owner pressed "Close The Site Down": everybody except Owners sees the goodbye page (owners can still log in and re-open it) */
      const viewer = getUser(req);
      if (!(viewer && viewer.role === 'owner')) {
        if (url.pathname.startsWith('/api/')) { if (!['/api/login', '/api/logout', '/api/me', '/api/site-status'].includes(url.pathname)) return send(res, 503, { error: 'Null has shut down.', closed: true }); }
        else if (!/^\/(img\/|favicon)/.test(url.pathname)) { res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '86400' }); return res.end(fs.readFileSync(path.join(PUBLIC, 'closed.html'))); }
      }
    }
    if (req.method === 'GET' && (url.pathname === '/auth/discord' || url.pathname === '/auth/discord/callback')) return await discordAuth(req, res, url);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405);
    serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof HttpError) { if (!res.headersSent) send(res, e.status, Object.assign({ error: e.message }, e.extra || {})); }
    else { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Server error' }); }
  }
});
/* ---- Tix: Robux -> Tix conversion, and Tix for the creator when other people play their game ----
 * A visit counts after the player has stayed PLAY_MS in the game. Limits against farming: the creator never earns from their own visits,
 * the same player pays out at most once per cooldown per game, and one game earns at most PLAY_DAILY_CAP Tix a day. */
const TIX_PER_ROBUX = 10, PLAY_TIX = 5, PLAY_COOLDOWN_MS = 3600000, PLAY_DAILY_CAP = 500, PLAY_MS = +E.PLAY_MS || 60000;
/* Robux for playing: every minute spent in the game pays the player R$ MINUTE_ROBUX (env MINUTE_ROBUX changes it). The page must report real activity
 * (multiplayer.js), and there is at most one payout per account per ~minute, so two tabs do not double it. */
const MINUTE_ROBUX = Math.max(0, Math.floor(+E.MINUTE_ROBUX >= 0 && E.MINUTE_ROBUX !== undefined && E.MINUTE_ROBUX !== '' ? +E.MINUTE_ROBUX : 10)), MINUTE_MS = +E.MINUTE_MS || 60000, MINUTE_GAP_MS = MINUTE_MS * 0.9;
function awardMinute(place, u) {
  if (!u || isBanned(u)) return null;
  const now = Date.now(); if (now - (u.tixPlayAt || 0) < MINUTE_GAP_MS) return null;
  u.tixPlayAt = now; u.balance = (u.balance || 0) + MINUTE_ROBUX; u.robuxPlayed = (u.robuxPlayed || 0) + MINUTE_ROBUX;
  save(); return { n: MINUTE_ROBUX, balance: u.balance };
}
function awardPlay(place, visitor) {
  if (!place || !place.ownerId || !visitor || place.ownerId === visitor.id) return 0;
  const owner = db.users.find(x => x.id === place.ownerId); if (!owner || isBanned(owner)) return 0;
  if (place.status === 'pending' || place.status === 'rejected') return 0;
  db.playTix = db.playTix || {};
  const now = Date.now(), key = place.id + ':' + visitor.id;
  if (db.playTix[key] && now - db.playTix[key] < PLAY_COOLDOWN_MS) return 0;
  const day = new Date().toISOString().slice(0, 10); if (!place.tixDay || place.tixDay.d !== day) place.tixDay = { d: day, n: 0 };
  place.visits = (place.visits || 0) + 1;                                        // every counted visit, even after the daily Tix cap
  db.playTix[key] = now;
  if (Object.keys(db.playTix).length > 5000) for (const k of Object.keys(db.playTix)) if (now - db.playTix[k] > PLAY_COOLDOWN_MS) delete db.playTix[k];
  const give = Math.max(0, Math.min(PLAY_TIX, PLAY_DAILY_CAP - place.tixDay.n)); if (give) {
    owner.tickets = (owner.tickets || 0) + give; place.tixDay.n += give; place.tixEarned = (place.tixEarned || 0) + give; }
  save(); return give;
}
const siteClosed = () => !!(db.settings && db.settings.siteClosed);
const MP = require('./multiplayer')({ server, db, getUser, pubItem, isVerified, onPlay: awardPlay, onMinute: awardMinute, minuteMs: MINUTE_MS, playMs: PLAY_MS, onFlag: (p, why) => log({ username: 'anti-cheat' }, 'flagged ' + p.name + ' (id ' + p.uid + ')', why) });
/* ----------------------------------------------------------------- classic catalog items (seed/classic, made by tools/make_classic.py). Added once per item, never overwritten. */
function seedClassic() {
  const dir = path.join(__dirname, 'seed', 'classic'); let list; try { list = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch (e) { return; }
  const maker = db.users.find(u => u.role === 'owner') || null; let added = 0;
  for (const e of list) {
    if (db.items.some(i => i.seedKey === e.key)) continue;
    try {
      const rnd = () => crypto.randomBytes(16).toString('hex');
      const image = rnd() + '.png'; fs.copyFileSync(path.join(dir, e.image), path.join(UPLOADS, image));
      let assetFile = null; if (e.file) { const fn = rnd() + '.obj'; fs.copyFileSync(path.join(dir, e.file), path.join(FILES, fn)); assetFile = { file: fn, orig: e.file }; }
      const it = { id: nid(), seedKey: e.key, name: e.name, description: e.description, type: e.type, price: e.price, image, assetFile, creatorId: maker ? maker.id : 0, creatorName: maker ? maker.username : 'Null',
        official: true, status: 'approved', rejectReason: '', onSale: true, createdAt: Date.now(), sales: 0 };
      if (e.color) it.color = e.color; if (e.offset) it.offset = e.offset; if (e.scale) it.scale = e.scale;
      db.items.push(it); added++;
    } catch (err) { console.log('  classic item ' + e.key + ': ' + err.message); }
  }
  if (added) { save(); console.log('  Added ' + added + ' classic catalog items.'); }
}
seedClassic();
sweepNames();   // auto name moderation also cleans names that were made before it existed
server.listen(config.port, config.host, () => {
  console.log('\n  Null is running:  http://localhost:' + config.port);
  if (!adminExists()) console.log(PRODUCTION ? '  WARNING: no Owner yet. Set ADMINS / ADMIN_DISCORD_IDS (production mode never auto-promotes the first account).'
    : '  No Owner yet - the FIRST account you sign up becomes the Owner.');
  console.log(discordOn() ? '  Discord verification: ON' + (DISCORD.guildId ? ' (must be in server ' + DISCORD.guildId + ')' : '') + '  redirect URI = ' + (config.publicUrl || 'http://localhost:' + config.port) + '/auth/discord/callback'
    : '  Discord verification: OFF (no clientId/clientSecret) - signup falls back to the self-typed Discord fields, which are NOT verified.');
  console.log('  Admin panel:          http://localhost:' + config.port + '/admin');
  console.log('  Owner panel:          http://localhost:' + config.port + OWNER_PATH + (ownerConfigured() ? '' : '   (NO PASSWORD YET - run set-owner-password.bat)'));
  console.log('  Press Ctrl+C to stop.\n');
  if (!PRODUCTION && !E.NO_OPEN && !E.DATA_DIR && (process.platform === 'win32' || process.platform === 'darwin')) {   /* open the site on the address that is really running */
    try { require('child_process').spawn(process.platform === 'win32' ? 'cmd' : 'open', process.platform === 'win32' ? ['/c', 'start', '', 'http://localhost:' + config.port] : ['http://localhost:' + config.port], { stdio: 'ignore', detached: true }).unref(); } catch (e) { /* no browser: fine */ }
  }
});
let portTries = 0;
server.on('error', e => {
  if (e.code === 'EADDRINUSE' && portTries++ < 30) { console.log('Port ' + config.port + ' is already used by ANOTHER running server (an old copy?). Close that window - until then open the NEW address printed below, not the old one. Trying ' + (config.port + 1) + '...'); config.port++; return setTimeout(() => server.listen(config.port, config.host), 100); }
  console.error(e);
  process.exit(1);
});
