# Aquaration

## Run it (Windows, cmd)
1. Node.js LTS (nodejs.org). `node -v` should say 18 or newer.
2. In this folder:  `node server.js`   (or double-click `start.bat`)
3. http://localhost:3000   -   admin panel: http://localhost:3000/admin

Update an existing install by extracting this zip over your folder. It does not contain `data/` or
`config.json`, so your users, items and settings are untouched (old databases are upgraded automatically).

**Putting it on a website + Discord verification: see `DEPLOY.md`.**

## URLs
`/user/12` profile by user ID  -  `/item/7` item page  -  `/search?q=12` (people are searchable by name or ID)
`/catalog` `/games` `/events` `/avatar` `/inventory` ...  Unknown pages show the 404 page.

## Data & Postgres
The site mirrors its whole database to **PostgreSQL** (`toxim.site_state`, one JSONB row, updated on every write) and uses
`data/db.json` as the hot cache + offline backup — at boot whichever is fresher wins. Configure with
`PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER` / `PGPASSWORD` or a `pg-config.json` next to `server.js`
(see `DEPLOY.md`, section 2a). `PG_DISABLED=1` turns the mirror off. Backups: `pg_dump -U postgres toxim > backup.sql`
and keep `data/db.json`.

## Avatars (public/avatar.js)
Own WebGL renderer, no libraries: classic R6 rig in studs, standard 585x559 shirt/pants template, T-shirt decal on the
torso, face decal, body colours, accessories from .obj meshes. Used on the avatar editor, profiles, item pages and the
admin placement preview.

The body itself is `public/models/r6.obj` (a Roblox Studio R6 export: beveled torso/arms/legs + the rounded head).
Its own UVs are ignored: limbs/torso are re-projected onto the clothing template and the head gets the face decal on
its front, so shirts, pants, T-shirts, faces and body colours all keep working. Faces are placed with the head's own UVs from the
OBJ (same layout Roblox uses for face decals). To change the default face, drop a 128x128 transparent PNG at `public/models/face.png`. Parts are found by size/position, so
any R6 OBJ (head, torso, 2 arms, 2 legs, 1 stud = 1 unit, feet at y=0) can be dropped in over it; the extra HumanoidRootPart box Studio adds is ignored. If the file is
missing or isn't a 6-part rig the renderer falls back to the old plain box rig. Cache is 5 minutes, hard-refresh after replacing it.

Making an accessory (Admin > Items & Accessories):
- thumbnail image + the mesh as an `.obj` (optional texture image, or a flat colour)
- open **Placement** on the item to position it with the arrow buttons (Move / Turn / Size). Hats and hair sit on the head, others on their body part; nothing is resized for you.
- There is no auto-fit any more. Every item is drawn at its mesh size x Scale and placed by hand in the Placement window (arrow buttons or keyboard; Scale 1 = original size). Existing items that used to rely on auto-fit need a quick re-adjust.
- face images with a flat opaque background (e.g. a grey catalog-style thumbnail) get the background removed automatically.
- (original note) hats sit on top of the head. Use **Placement** on the item for live
  offset / scale / rotation tuning.
- `samples/top_hat.obj` is a small example mesh; `samples/clothing_template_guide.png` shows the clothing layout.

## Groups: funds, payouts and member clothes
- **Deposit Robux**: the group owner can put Robux from their own balance into the group's funds (Group > Settings > Group funds > *Deposit Robux*). It shows as "Group Deposit" in My Transactions (Purchases) and in a *Recent deposits* list. Deposited funds can be paid out like shop money.
- Every sale in a group shop puts 70% into the group's **funds**. The owner pays funds out from the group's **Settings** tab to **any member** (pick from the list or type a username); the last payouts are listed there. Payouts show up in the receiver's transactions under *Group Payouts*.
- **Any group member** can add clothes to the group shop and picks the price. Staff still approve every item. The person who made it (and the group owner) can change the price later; only the owner puts items on or off sale.

## Tix
- **Convert to Tix** (Upgrade page): R$ 1 = 10 Tix. It only goes Robux -> Tix, so Tix cannot be turned back into Robux.
- **Robux for playing**: every minute you stay active in the game pays **R$ 10** straight to your balance (at most one payout per account per minute, so two tabs do not double it). Change it with the env var `MINUTE_ROBUX` (and `MINUTE_MS` for the interval) or `MINUTE_ROBUX` in server.js. Uploaded games, Studio and the Games admin tab were removed - the only game is the built-in Baseplate.

## Avatar editor shop and publishing clothes
- **Avatar Editor > Shop**: browse the catalog, buy with Robux, then press Wear. What you wear in the editor is what you wear in the game.
- **Develop**: download `/img/shirt-template.png` (585 x 559), paint it, upload it as Shirt / Pants (T-Shirts are one square picture). A moderator approves it, then it is on sale and you earn Robux from sales.

## Picking your own price
- On **Develop** you choose the price of your shirt / t-shirt / pants when you upload it (0 - 1,000,000 R$, 0 = free) and can press **Change price** at any time. Staff can still adjust it when approving.

## Limited items, resale and RAP
Admin > Items & Accessories: set **Limited** when uploading, or press **Limited...** on an existing item.
- **Limited (L)**: Aquaration never sells it. Copies are handed out with Admin > Give (or promo codes) and then only trade between users.
- **Make a limited normal again**: press **Limited...** and leave the type blank. Works even when copies exist: every owner keeps the item (as a normal item), copies, serials, resale listings, RAP and price history are removed, and open trades that used those copies are marked failed. The item keeps its on-sale state, so press *Put on sale* if people should be able to buy it.
- **Limited U**: numbered copies. Aquaration sells `stock` copies at the item price until they are gone; after that only resale.
- Every copy has a serial number. Owners use the gear menu on the item page > **Sell item**, pick a copy and a price (the site keeps `RESALE_FEE`, 10%, set at the top of server.js; the seller gets the rest).
- **RAP** (recent average price) moves 1/10 of the way toward each resale price (first sale sets it). It drives the price chart on the item page and the **RAP** stat on profiles (sum of the RAP of every copy a person owns).
- Data: `db.copies` (one record per copy), `item.rap`, `item.history`.

## Promo codes (Admin > Promo Codes)
Reward: Robux, Tix or an item. Optional max uses and a time limit in seconds/minutes/hours/days (counted from creation).
Each person can redeem a code once.

## Other admin tools
Give Robux / Tix / items (by username or user ID), Checkmarks (people with 100+ followers get one automatically),
Games page entries, bans, moderation, activity log.

## config.json
Every setting can also be an environment variable (see `.env.example`). `admins` accepts usernames or emails and `adminDiscordIds` verified Discord user IDs - everyone listed there is an **Owner**, `discord` {clientId, clientSecret, guildId, invite, required}, `emailWhitelist` limits sign-ups (empty = anyone), `host` / `port`.
Before going public: HTTPS, `"secureCookies": true`, back up `data/`.

## v12 additions
**Buy menu (2018 style)** - item pages use the classic layout (By / Type / Updated / description, grey buy box with a green Buy button).
Buying opens the "Buy Item" confirmation (shows your balance after), then "Purchase Complete!" with Continue / Customize. Not enough R$ shows "Insufficient Funds".

**Forums** (`/forums`, `/forum/<id>`, `/thread/<id>`) - purple category headers, Threads / Posts / Last Post, "Current time", Home | MyForums.
8 forums in 2 categories (edit `FORUM_CATS` in server.js). Anyone can read, logged-in users post. Admins can lock/delete threads from a thread page.

**Groups** (`/groups`, `/groups/create`, `/group/<id>`) - Create button + My Groups on the left, "Search All Groups" bar on the right.
Creating costs R$ 100 (`GROUP_COST`), takes a name, description and emblem image. Join / Leave on the group page.

**Aquaration Builders Club** (`/upgrade`) - Classic / Turbo / Outrageous, each free and forever (tiers live in `BC_TIERS` in server.js). Perks that are enforced:
- Daily R$ (15 / 35 / 60): paid automatically the first time a member opens the site after 24 hours.
- Signing bonus R$ 100 on the first membership only (switching tiers later does not pay it again).
- Join Groups 5 / 10 / 20 / 100 and Create Groups 0 / 10 / 20 / 100.
- Paid Access: creators earn 10% of each sale (free) or 70% (members) on items they make.
- Sell Stuff: uploading items on the Develop page needs a membership.
- Badge: the tier badge shows on the profile (Aquaration Badges), next to the name in the sidebar and on forum posts.
- Active Places, BC Beta Features and Trade System are listed and stored per tier (`/api/me` > `bc`), but there is no places / beta / trading feature to unlock yet.
Badge art: `public/img/bc-*.png`. Game cards art: `public/img/giftcards.png`.

## Staff roles
`user < item maker < admin < executive < owner`. Owners come only from `config.json` (`admins` / `adminDiscordIds`); everyone else is set in the admin panel under **Staff & Roles** (or Users > Change role). You can only act on people ranked below you and only hand out roles below your own.

| Role | Can do |
|---|---|
| Owner | everything, including giving currency/items and promo codes |
| Executive | staff manager: roles, permanent bans, password resets, announcements, checkmarks, games, activity log, deleting items, plus all Admin powers. No currency, no promo codes |
| Admin | entry-level mod: see users, temporary bans (max 7 days), asset moderation, create/edit items |
| Item Maker | create and edit official items only |

Change who can do what in `config.json` with `permRanks` (1 item maker, 2 admin, 3 executive, 4 owner), e.g. `"permRanks": { "give": 3 }` lets Executives give currency again (limited by `giveLimits`).

## v21 changes
- **Robux**: the currency is now called Robux (R$) everywhere on the site, admin panel and messages. Existing balances are untouched.
- **Gear placement** (Admin > Items > Placement on a Gear): besides Move / Turn / Size you now get **Tilt** and **Roll** (full 3-axis rotation, keys R/F and Z/X) and **Right arm / Left arm** poses (Forward / Back, Out / In). The arm pose is saved with the gear and is applied whenever someone wears it, so the avatar holds it properly.
- **Catalog**: no Buy button on the cards any more - click an item, then buy it on its page. Shirts, pants and t-shirts show a normal avatar wearing them instead of the flat template.

## v22 changes
- **Group page**: every member is shown with their avatar picture and username (owner first, 36 at a time with "Show more"). Tabs: Members / Shop / About / Settings. Verified groups get a checkmark in the list, on the group page and on their shop items.
- **Group shop**: the owner turns the shop on in Settings, then adds shirts / pants / t-shirts with a price. Moderators approve them in Asset Moderation like any other asset (they can change the price). Sales put 70% into the group's funds (`GROUP_SHOP_SHARE` in server.js); the owner pays funds out to their own balance from Settings. Items show "By <group>" on the catalog and item page.
- **Group settings** (owner): rename, description, new emblem, open/closed to new members, shop on/off, remove members, pay out funds, delete group (funds go to the owner).
- **Admin > Groups** (Executive and Owner): search groups, **Verify / remove checkmark**, lock a group's shop, remove a member, delete a group. **Admin > Economy Report**: Robux and Tix in circulation, average balance, money held by groups, richest players, best-selling items. The dashboard stats also count groups.

## v23 changes
- **Groups fixed**: member avatars on the group page were blown up and the cards broke (the avatar's CSS class `pf` collided with the page-wrapper `.pf` rule). Renamed to `gx-pic`. Group pages are also viewable when logged out now.
- **Model pictures**: everywhere an item is a picture (catalog, search, inventory, avatar editor, profile, sandbox, group shop) clothes show an avatar wearing them and accessories / gear / hats show their own 3D model, fitted to the frame, instead of the flat upload. The admin Items list does the same.
- **Headless Horseman**: Admin > Items & Accessories > Quick add > **Add Headless Horseman**. One press creates the catalog item (type `Headless`, R$ 0, change it with Set price). Its picture is a headless avatar rendered automatically; wearing it removes the wearer's head everywhere (profile, avatar editor, item preview). Any other item can also be made type `Headless` via Edit info.
- **Effects on accessories**: Admin > Items > **Placement & Effects**. Glow, Neon, Rainbow, Flicker, Pulse, Spin, Float, plus particle effects Fire, Sparkles, Smoke, Frost. Optional effect colour and a strength slider, max 5 per item. Live in the preview, on every avatar that wears it (animated), and frozen mid-animation in the catalog picture. Stored as `item.effects`, `item.fxColor`, `item.fxI`.
- **New admin tools**:
  - Users: **Inventory** (see what someone owns, Executive+ can **Take** an item), **Rename**, **Log out** (kills sessions).
  - Dashboard **Site switches** (Executive+): close new sign-ups, pause the shop + resale market (maintenance).
  - Give: **Give to everyone** (Owner): Robux / Tix / a normal item to every active account.
  - Items: select several official items for **bulk** on-sale / off-sale / change price by %, **Edit info** (name, description, type), effects shown in the list.
  - Groups: **Rename**, **Transfer owner**, **Set funds** (Owner).
  New permission keys for `permRanks`: `inventory`, `settings`, `rename` (3), `giveall` (4).

## v24: custom effects + Owner panel

**Custom effects (Admin > Effects)**
- Upload a picture (PNG with transparency is best, max 1 MB) and pick how it moves: Static, Pulse, Spin, Rise, Orbit or Twinkle, plus size, count, speed, opacity and glow/normal blending.
- On any item open **Items & Accessories > Placement & Effects**, tick the custom effect and set its **X / Y / Z**, a **size multiplier** and whether it starts from the item's middle, top or bottom. The preview updates live. Up to 5 custom effects per item.
- **Move the built-in effects**: the same dialog has X / Y / Z for fire, sparkles, smoke and frost.
- Deleting an effect removes it from every item that used it. Animated GIFs only show their first frame.

**Owner panel (separate from /admin)**
- Open `/owner` (change the address with `OWNER_PATH=something-secret` or `"ownerPath"` in config.json).
- It has **its own password that is not tied to any account**. Set it on the server computer: double-click `set-owner-password.bat` (or `node set-owner-password.js`). Only a salted scrypt hash is stored (`data/owner.json`). It can never be set or read from the website. Hosting? Set the `OWNER_PASSWORD` environment variable instead.
- Wrong password: 5 tries per 15 minutes per IP. Sessions last 2 hours of inactivity, are memory-only (restart = logged out) and use a SameSite=Strict cookie.
- Accounts tab: change **username**, **user ID** (everything attached moves with it: inventory, created items, groups, posts, follows, promo claims, sessions; tick *swap* to trade IDs with whoever has it), **role** (User / Item Maker / Admin / Executive / Owner), email, verified checkmark, set a new password, force log out.
- Accounts listed in config.json `admins` stay Owners (they are re-promoted on every start), so the panel refuses to demote them.
- Every action is written to the activity log as `[Owner panel]` and shown on the panel's Owner log tab.


## Bulk import (Admin > Items & Accessories > Bulk import)
Built for dumping a whole batch of Roblox Studio exports in at once.
1. In Studio, right-click a model/accessory > **Save/Export Selection** > `.obj` (it writes the `.obj` and a `.mtl`). Save textures as PNG/JPG next to it
   (a texture's asset id works too: the `.mtl` points at it and the importer follows that).
2. Drop the **files, a folder, or a .zip** onto the Bulk import box (folders and zips can hold any number of items).
3. The importer pairs everything automatically, in this order of trust: `.obj` > `.mtl` > `map_Kd` texture, then matching names
   (`Crown.obj` + `Crown_texture.png`, `crown-diffuse.jpg` ...), then "the only mesh and the only texture left in this folder".
   It also names the item (from the file or, for `model.obj`, its folder), guesses the **type** from words like wings / sword / hair / glasses / scarf / belt,
   and draws the catalog picture with the site's own renderer (a thumbnail image next to the mesh, e.g. `Crown_thumb.png`, is used instead).
4. Check the table (every cell is editable: name, type, texture, thumbnail, price), set a price for all, press **Import all**.
   Failed rows stay red with the reason; press Import all again and only those are retried.
5. Open **Placement** on each new item to position it (the importer uploads everything at Scale 1, no offset).

Limits are the existing ones: mesh <= 5 MB, textures/thumbnails <= 3 MB (bigger images are scaled down automatically), meshes must be `.obj`.
The only server change is `connect-src 'self' blob:` in the CSP so the page can read the files you dropped.


## Leg items (Right Leg / Left Leg) and the Bone Leg
New item types **Right Leg** and **Left Leg**: wearing one hides that leg and draws the item's .obj in its place (one per leg; mesh centred on the leg,
1 x 2 studs, feet at y=0, so it lines up at Scale 1 / offset 0). Upload any leg mesh with that type, or use **Admin > Items & Accessories > Quick add > Bone Leg**,
an original skeleton leg (`public/models/bone_leg.obj`) that adds itself to the catalog with a rendered picture. In the avatar editor they live under Body > Right Leg / Left Leg.

## Badges, logo and admin panel (v28)
- Logo: `public/img/logo.png` (+ `logo.svg`, `logo-nav.svg`, `logo-mark.svg`, `favicon-64.png`, `favicon.ico`) is the blue T with two stars. The old "C" staff badge (`staff.svg`, the icon next to staff names) is now the same logo.
- Profile badges: `badge-owner.png` (blue shield, T + stars) for Owners, `badge-staff.png` (light blue shield) for Item Maker / Admin / Executive, `badge-star-creator.png` (blue shooting star).
- **Star Creator**: Admin > Checkmarks & Badges. Needs the same permission as checkmarks (Executive and up). Stored as `user.starCreator`; shown next to the name and in the Aquaration Badges list.
- Admin panel was restyled (new top bar, light Aqua-blue theme). Destructive buttons are dark navy because the site has no red anywhere; change `--danger` and `.btn.red` in `public/admin.html` if you want red back.
- The owner-panel cookie is now `tex_owner` (was `cok_owner`), so everyone is logged out of /owner once after updating.

## Groups and forums rework (v29)
- Forums: blue hero with totals, categories as cards with forum icons and stat columns, thread list with pinned/locked tags, posts as cards with an author panel (initial avatar, badges, role, join date, post count) and a post number. The old purple and green styling is gone. Same API, same URLs.
- Groups: browse page has a banner with the search box and a card grid (emblem over a blue strip, two-line description, member count; the whole card is clickable). A group page has a cover banner, large emblem, stat chips (members, open/closed, created, shop) and pill tabs.

## Item trading (limiteds only)
Open someone's profile > **Trade Items** (or go to `/trade/<userId>`). The trade window has Your Offer / Your Request (4 slots each, plus an optional R$ amount),
your inventory and the partner's inventory (limited copies only, category filter, paging). **Send Request** creates a trade request.
- Only **limited copies** can be traded; every copy is its own slot (shows its serial #). Copies that are listed for resale must be taken off sale first.
- Robux added to a trade: the person who receives it keeps 70% (`TRADE_FEE` = 30%, set above the trading helpers in the server file). It shows up as "Trade System Trades" in Summary.
- Nothing moves until the other person **accepts**. They can accept / decline, the sender can cancel. Requests expire after 1 day (`TRADE_TTL`) and are closed automatically ("Failed") if an item changed hands first.
- Manage trades at `/trade` > **Trade Items** tab (Inbound / Outbound / Completed / Inactive) and open **View Details** (`/trades/<id>`).
- Limits: 4 items per side, 25 open outgoing requests, 30 requests per hour. Trading pauses with the existing market freeze switch.
- Data: `db.trades`. API: `GET /api/trade/inventory/:userId`, `POST /api/trades`, `GET /api/trades?type=`, `GET /api/trades/:id`, `POST /api/trades/:id/accept|decline|cancel`.

## Group ads
Group owners buy ads at `/ads` (also the **Advertise** button on their group page). Two sizes: **Banner 728x90** (shown above Home, Messages, Catalog, Games, Groups, Forums, Friends, Inventory, Trade) and **Skyscraper 160x600** (both sides of the Home page, hidden on small screens). The picture is cropped to the exact size in the browser and checked again on the server.
- Price per day: `AD_KINDS` in server.js (banner R$ 100, skyscraper R$ 150), 1 to 7 days, max 3 waiting/running ads per group. Clicking an ad opens the group.
- Staff approve ads in **Admin > Ads** (needs the Admin rank). The run time starts when approved. Rejected or cancelled-while-pending ads are refunded.
- Owners see status, views and clicks on `/ads`. Data: `db.ads`. API: `GET /api/ads/serve?kind=&n=`, `GET/POST /api/ads`, `POST /api/ads/:id/click|cancel`, admin: `GET /api/admin/ads`, `POST /api/admin/ads/:id/approve|reject|remove`.

## Desktop client (Aquaration.exe)
The game client also exists as a Windows program: see `desktop/README.md`. Double-click `desktop/build-exe.bat` to make
`Aquaration-Setup.exe` / `Aquaration-Portable.exe`. It connects to this server (local or hosted), has its own login + game list, and
the game still comes from the server, so server updates reach the exe automatically.

## Client changes (v37)
- **Game menu (Esc)**: graphics quality (Low / Medium / High render scale), camera speed, FPS counter and fullscreen. Saved on this computer (browser storage, or the exe's settings file).
- **Reconnect**: if the connection drops the client retries 6 times instead of dying. Clear messages for "joined another game or window",
  "server full / place missing" and "logged out".
- **Fixed**: when any player left a game, the avatar renderer killed the whole WebGL context of the 3D world (black screen). Avatars now only free their own GPU resources.

## Uploading Roblox games (v38)
Games page > "Upload a Roblox game" (any logged-in user). Accepts `.rbxl` / `.rbxlx`, max 10 MB, limited by membership "places" slots.
- **Verified (check mark) and Star creators** publish instantly. Everyone else is *pending* until staff press **Approve** in Admin > Games. Pending games can only be joined by the uploader and staff.
- **.rbxlx (XML)**: Parts, WedgeParts, MeshParts, Unions, Seats, SpawnLocation are imported as solid coloured blocks (rotation ignored) and load in the 3D client.
- **.rbxl (binary)**: decoded by `public/rbxl.js` (LZ4 chunks, INST/PROP). Rotated parts become their bounding box. Tested on a hand-built file; if a real file fails to read, re-save as .rbxlx.
- Terrain and meshes are not imported. Scripts and textures: see v40 below.

## Aquaration Studio (v39)
Open `/studio` (or Games page > "Open Aquaration Studio"). A WebGL place editor: Explorer, Properties, Insert (Block, Platform, Wall, Pillar, Spawn), move/scale, duplicate, delete, undo (Ctrl+Z), autosave in the browser.
**Save .rbxlx** downloads a place file; **Open .rbxlx** loads one; **Publish to Aquaration** uploads it (with an auto thumbnail) through the same upload route, so Verified/Star creators go live instantly and others wait for approval.
Not in yet: part rotation, wedges/meshes, terrain, Lua scripting, play-test inside Studio, touch controls.

## Scripts and textures from uploaded games (v40)
- **Both formats** (`.rbxl` via `public/rbxl.js`, `.rbxlx` via `parseRbxlx` in server.js) now also read: Script / LocalScript / ModuleScript sources (max 400 per game, 200 KB each),
  Decal / Texture links on their parent part, MeshPart `TextureID`, and Sky links. They are stored in the game's `place-<id>.map.json` and returned by `GET /api/places/:id/map`
  (`scripts`, `textures`, `texMap`, `sky`).
- **Textures**: Roblox picture ids (`rbxassetid://123`) cannot be downloaded from this server, so the uploader attaches the images: Games page > *Attach texture* (game, asset id, picture),
  or `POST /api/places/:id/textures {assetId, image}` (owner or staff, 80 pictures per game, 2 MB each). The client draws them on the part: Decals stretched over each face, Textures and MeshPart textures tiled every 8 studs.
  `data:` / `/uploads/` links load directly. Ids without a picture are listed in the Esc menu.
- **Scripts**: loaded and listed in the Esc menu (*Game scripts*, read only). **They are not executed**: there is no Lua VM in the client yet. Plain `print("...")` / `warn("...")` lines in Script and LocalScript are echoed to the chat log on join.
- Not done yet: running Lua (needs a VM such as Fengari plus a Roblox API shim), Sky drawing, per-face decal selection, rotated parts, mesh geometry.
- Tests: `node test/rbxl.test.js` and `node test/rbxlx.test.js`.

## v45 additions
- **Avatars next to usernames**: profile, item pages (creator + resellers), trades, people search, forum posts, games list, sidebar and the home greeting show a small rendered avatar. Add one anywhere with `uav(userId)` in index.html (it fills itself in, batched via `GET /api/avatars?ids=1,2,3`).
- **Bug Finder badge**: Admin > Checkmarks & Badges > Bug Finder (give / remove). Shows next to the name and in the profile's Aquaration Badges list. Image: `public/img/badge-bug-finder.svg`.
- **Delete your clothes**: Develop page > **Delete** on any of your uploaded Shirts / T-Shirts / Pants (any status). Removes it from the catalog, every inventory / worn outfit, resale listings and promo rewards, and deletes the image files. `POST /api/assets/:id/delete` (creator only).

## v47: Import from Roblox
Admin > Items & Accessories > **Import from Roblox**: paste catalog links or item IDs (one per line), set a price, press Import.
Clothing comes in with its real template image. Accessories / gear get the catalog picture, the mesh (converted to .obj) and the texture when one can be found; place them with the Placement button afterwards.
Uses Roblox's public (unofficial) endpoints from the server, so the server needs internet access; they can change without notice. Newer Roblox meshes (v4+) and layered clothing are not supported yet (the picture is still imported).
Code: `robloxfetch.js`, route `POST /api/admin/roblox-import` (item makers and up), test `test/robloxfetch.test.js`.

## v48: pick what each admin can do
Admin > **Permissions** (Owner only). Every staff member (Item Maker / Admin / Executive) is either on **Role defaults** or **Custom**, where you tick exactly the features they get (items, moderation, bans, resets, give Robux, promo codes, badges, settings...). Owners always have everything.
The role still decides who outranks whom (bans, resets, renames, role changes only work on people ranked below). Custom permissions are stored per user (`perms` in the database; `null` = role defaults) and are cleared if someone is demoted to user. Admin routes missing from the permission table are now closed to everyone except the Owner. Forum moderation still follows the Admin role.

## v49
Limited U items: one copy per person from Aquaration (the Buy button turns into 'You own one'). More copies only through resale or trades.

## v50
Admin > Items: every official item shows its **ID**, and a **Give** button (needs the Give permission) hands it to any player by username or user ID.

## v54: Roblox import with converter + V flip menu
**Admin > Items & Accessories > Import from Roblox**: paste any number of catalog links / IDs (one per line, max 100) and press **Fetch list**. Aquaration fetches the name, description,
Roblox's own catalog picture, the mesh and its texture for each, then shows a **review table**: untick what you do not want, edit the name / type, and pick **V flip Off / On per item**
(a small 3D preview redraws instantly so you can see which one lines the texture up). **Publish selected** adds them to the catalog.
- New folder `rbxconv/` (ES modules, has its own `package.json` with `"type": "module"`): reads real Roblox models (.rbxm binary + XML) and meshes v1-v6, pairs each mesh with ITS texture,
  applies SpecialMesh scale / offset, and writes an `.obj`. UVs are written exactly as Roblox stores them; the V flip choice is applied when you publish.
- If the converter cannot read an item (e.g. Draco-compressed v7 meshes, layered clothing without a plain mesh) it falls back to the old simple importer, and the note in the table says so.
  The V flip menu is `n/a` for those rows (the old path converts `.mesh` on the server with its own flip).
- Same limits as before: public assets only, no cookies sent, only roblox.com / rbxcdn.com are contacted, mesh files over 5 MB are refused.
- Tests: `node --test test/*.js test/rbxconv.test.mjs` and `node test/ui-admin.mjs` (needs Playwright + Chromium; mocks the Roblox API and the admin API).

## v60: asset loader popup with Flip V, shown on the rig, with textures
Admin > Items: picking an `.obj` in "Upload a new item" opens an **Asset loader** popup with the mesh on the avatar rig (drag to rotate, wheel to zoom, Front / Side / Back / Top) and a **Flip V** checkbox (the preview updates live; Cancel clears the file). The "Import from Roblox" review table now opens as a popup too (use **Reopen review** if you close it), with the same per-item **Flip V** setting.
The popup now also opens for a `.zip` (it unpacks the `.obj` and the biggest image inside in the browser, so the texture shows) and has its own **texture picker**, so you can choose the texture after picking the mesh. Whatever you chose (flip + texture) is what gets uploaded.
Bulk Import: the table previews are now the item worn on the R6 rig; click one to open the same rig viewer (drag to rotate, Front / Side / Back / Top, texture picker, **Flip V**). Flip V is applied to the mesh when the row is uploaded.

## v61: 3D model for every Roblox import row
Import from Roblox review table: every row that has a mesh now shows a bigger 3D preview and a **View in 3D** link (opens the rotating rig viewer with Flip V and texture picker).
Rows that fell back to the simple importer (raw Roblox `.mesh`, v1-v3) used to show "none": the browser now converts the `.mesh` just for the preview (`meshToObjText` in admin.html), so they show up in 3D too. Publishing still sends the original file and the server converts it as before.

## v62: avatars on followers / following / friends, and avatars everywhere
- Fixed: the Followers / Following / Friends lists never drew avatars because the server sent each user's worn items as bare IDs; the renderer needs the item objects. Now `/api/users/:id/followers|following` and `/api/friends` send them (`wornPub` in server.js).
- Fixed the small avatar loader (`paintUav`): pages with more than 80 avatars only filled the first 80, and avatars that appeared while another batch was still loading were skipped. It now loads in batches of 80 and waits for in-flight ones.
- New small avatars next to: friend requests, the status feed, forum thread authors, item card creators, transaction member names, group owner.

## v63: Flip V is now visible in the Roblox importer
- Items with no texture used to look identical with Flip V on or off (nothing to flip). They now preview with a test pattern (gradient, big TOP and an arrow, `uvTest()` in admin.html): upright = right way up, upside-down = switch Flip V. Same in the asset loader popup and Bulk Import. The real texture replaces it as soon as there is one.
- The review table preview is now a close-up of the item alone (it was a tiny full-body picture), and an old preview can no longer overwrite a newer one when you flip quickly.

## v64: Roblox importer texture fixes
- **V flip now defaults to On** for Roblox imports. The converter writes Roblox's UVs untouched, and Roblox stores V from the top while OBJ / the Aquaration renderer expect it from the bottom (the old `.mesh` path in server.js already flips for the same reason), so "Off" put the texture upside-down on every item. You can still switch any row to Off.
- **Better texture choice** (`rbxconv/index.js`): with several meshes, the texture of the biggest mesh is used (was: first in the list) and the note says when the others may look wrong; if a mesh has no colour map, a loose image inside the model (Decal / Texture) is used instead of giving up.
- **Tiling**: accessory textures with power-of-two sizes now repeat when UVs run outside 0..1 (was always clamped, which smeared the edge pixels).
- **Big textures**: Roblox textures over ~2.7 MB are shrunk in the browser before publishing (the server refuses 3 MB+, so those items used to fail).

## v75: username change, web client fixes, /e emotes
- **Change username (R$ 500)**: Settings > Account > *Change (R$ 500)*. 3-20 letters, numbers or underscores; the name must be free (any capitalisation) and not reserved. Failed tries cost nothing. The price is `USERNAME_CHANGE_COST` in server.js; the endpoint is `POST /api/me/username`. Items you made show the new name, your old names are kept in `previousNames` on the account, and the payment shows as "Username Change" in My Transactions. Accounts named in `config.json` / `ADMINS` (and those names) cannot be used this way - an Owner renames them from the admin panel.
- **Web client avatar fix**: `frame()` in client3d.js had a local variable called `trans` that hid the translation-matrix function of the same name, so every frame threw "trans is not a function" before the avatars were drawn. Renamed to `glass`.
- **/e emotes in the web client**: type in the game chat `/e wave`, `/e point`, `/e cheer`, `/e laugh`, `/e dance`, `/e dance2`, `/e dance3`, `/e salute` or `/e sit` (`/emote` works too; `/e` alone lists them). Other players in the same game see it. Walking or jumping ends the emote. The server only relays known names, at most about 3 per second (`EMOTES` in multiplayer.js, poses in avatar.js `emotePose`).

## Keeping your users when you update
Your accounts live in the `data` folder (`data/db.json` and `data/uploads`). A new zip ships with a starter `data` folder. To keep your users, copy your OLD `data` folder over the new one before you run `start.bat`. The test account `test1` (password `test1234!7`, Owner) is added automatically to any data folder.

### Voice chat notes
Voice chat uses WebRTC through PeerJS. The microphone only works on https or localhost. Players behind strict NATs may not hear each other without a TURN server.
