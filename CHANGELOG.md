## Memorial + black and white
- New **Memorial** tab: a popup with the picture, a **Rip to Alex** button (one press per person, then it shows how many people pressed it), rain on the page and sad music (played by the browser, no file needed; the Music button turns it off).
- Default theme is now black and white (site and admin panel); smaller logo; Christmas lights and snow stay on by default and can be turned off in Settings > Appearance.
- The user Kaede was removed (also from existing databases on start).
- The server opens the site on the address that is really running, so an old copy on port 3000 cannot show up by mistake.

## Rebrand to Null
- Every Toxim text is now Null; new full NULL wordmark for every wide logo, the N for every square logo / icon / favicon / app icon and the in-game home icon. (Domain `toxim.win`, the Postgres database name `toxim` and `config.json` are unchanged on purpose - change them when you move the site.)
- Games removed: Games page shows only the built-in Baseplate; uploaded games, Studio, upload API and the admin Games tab are gone.
- Playing now pays **Robux** (R$ 10 per active minute) instead of Tix.
- Avatar Editor has a **Shop** tab (buy + wear). Develop links the clothing template PNG.

# Roblox 2020 pass 3
- 48px header, bigger logo fully inside the bar. Admin Panel link in the left menu is now really hidden for non-staff (the [hidden] attribute was losing to display:flex).

# Roblox 2020 pass 2
- 40px header with the logo inside the bar, flat 2020 header links / menu, circular headshot greeting and a Recommended games row on Home, flat game tiles.

# Roblox 2020 look
- New default theme "Roblox 2020" (public/roblox2020.css, theme id classic2020): dark #232527 header, grey #e3e3e3 page, white panels, always-open left menu, Source Sans Pro, blue #00a2ff buttons, green #02b757 Buy buttons. Pick other themes in Settings > Appearance (theme is stored under aq-theme2, so everyone starts on the new look).
- Only CSS and the theme list changed - every page, button and API works as before.

# Christmas update
- Removed the old built-in client (public/client.html, public/client3d.js, /client-classic). /client (public/01.html) is the only client. lua.js / robloxapi.js stay because their tests use them.
- Tix: every minute you play a game pays you 10 Tix (server: awardMinute in server.js, multiplayer.js; the game page sends an activity heartbeat, idle tabs stop earning; max one payout per account per minute).
- Catalog / item page: "Buy with Tix" (POST /api/items/:id/buy-tix). Price = R$ price x 10 Tix (or set item.tixPrice). Limited and free items are Robux-only; creators get no Robux from Tix sales.
- Leaderboard page (/leaderboard, GET /api/leaderboard): most Tix and most Robux, top 50.
- Christmas lights + snow on site pages (public/xmas.js). Turn off for yourself: localStorage.setItem('null-xmas','off').
- New transparent full Null wordmark used for every logo / icon / favicon; Santa T replaces the in-game home icon.
- Tests: node test/tix-minute.test.js

# Aquaration changelog

## v80
- Fixed: the **R$, Tix and Settings buttons in the top-right corner were invisible** in the dark theme (dark icons on a dark bar). They are white in every theme now.
- **Classic 2008 (the blue one) is now the default look** for anyone who has not picked a theme. Dark and Classic 2013 are still in Settings > Appearance, and an explicit choice is remembered.
- Admin panel, Owner panel, Studio, error pages and the desktop launcher now follow the classic theme too (blue gradient bars, glossy buttons, square corners). No features removed.
- The "Events" link is no longer cut off in the top bar on normal-width screens.
- Fixed: Docker/Railway deploy crashed with "Cannot find module ./backup" because the Dockerfile did not copy backup.js.
- Classic polish: glossy 2008 buttons, boxed ad placeholders.

## v79
- Removed the starry banner at the top of group pages (all themes). The top-bar **Theme** button is gone: pick a theme in **Settings > Appearance** instead.

## v78
- New: **theme modes**. The **Theme** button in the top bar cycles **Aquaration** (the current dark look), **Classic 2008** (white page, blue gradient bars, Verdana, square corners) and **Classic 2013** (grey page, dark grey top bar, flat buttons). The choice is remembered in the browser (`aq-theme`) and applied before the page paints.
- Forums and groups look like old Roblox in both Classic modes: forum categories are blue header bars over plain striped rows with underlined blue links, posts have a grey author box on the left; groups have a boxed header with a square emblem, block tabs and a plain member grid.
- The Classic CSS is generated from the main stylesheet: `python3 tools/gen-themes.py` rewrites the `<style id="theme-modes">` block in `public/index.html` (hand-made parts live in `tools/classic-hand.css`). Run it again after changing the main CSS. The admin and owner panels keep their own look.

## v77
- Fix: the logo in the top bar (site, admin panel, owner panel, error page) is now a plain **A** again. The crown's tall spike used to hide the A at small sizes and made it look like a "T". The full crown logo is still used for the favicon, group fallback emblems and everything in `brand/`.
- New: **Admin > Backup (Export / Import)**, Owner only. *Export* downloads one `.zip` with `db.json` (all data), `uploads/`, `assets/` and `owner.json`. *Import* takes that zip, saves a safety copy of the current database (`data/db.backup-before-import-<time>.json`), adds / overwrites the uploaded files, swaps the database in place (no restart needed) and keeps you logged in if your account is in the backup. Refuses zips with no `db.json`, with no Owner account, or damaged zips; entries with odd paths are skipped. Needs no extra packages (`backup.js`). Test: `node test/backup.test.js`.
- The zip contains password hashes: keep it private.

## Rename to Aquaration
- Renamed Aqua -> **Aquaration** everywhere (site, admin/owner panels, game client, desktop app, installer names, `aquaration://` links, docs). Old databases migrate their "Aqua" creator names and announcement automatically; the name `aqua` stays reserved for usernames.
- New logo: the A now has the crown wrapped around it. Regenerated `public/img/logo*.svg/png`, favicons, desktop icons, and everything in `brand/` (`aquaration-*`).
- Discord banner redone in the old Roblox style (rough chunky white letters with a blue outline, starry blue sky); `brand/aquaration-wordmark-oldstyle.png` is the matching wordmark.
- Desktop app: the saved login/settings use a new storage name (`persist:aquaration`), so people sign in once again after updating.

## v72 (this version)
- Fix: games that are not approved (rejected, or any status other than live) could still be joined by anyone who knew the id. Now only the uploader and staff can join them; everyone else gets a 404.

## v71
- Groups: the owner can pay group funds out to **any member** (pick from the list or type a username); recent payouts are listed. Every member can add clothes to the group shop and pick the price; the creator or group owner can change it later.
- Develop: people pick the price of their own clothes when uploading and can change it any time (0 - 1,000,000 R$).
- Tix: **Convert to Tix** card on the Upgrade page (R$ 1 = 10 Tix, Robux -> Tix only). Creators of uploaded games earn **5 Tix** when another player stays 60 seconds in their game (same player once an hour per game, max 500 Tix a day per game, never for your own visits). Games count visits.
- Fix: a player who closes the connection without a close frame is dropped right away instead of lingering as a ghost.
- Cleanup: removed the orphaned rbxconv/exporter.js, the duplicate img/logo.svg, and the separate per-version CHANGES files (merged below).


## Aquaration v69 - the Roblox client-side scripting API

Builds on v67 (rotation / shapes) and v68 (leaderboards, objects, text, animation tracks).
Changed: public/robloxapi.js, public/client3d.js, test/clientapi.test.js

## Now working for game scripts (LocalScripts / Scripts run in your client)
- **UserInputService**: InputBegan / InputEnded / InputChanged, IsKeyDown, GetMouseLocation, IsMouseButtonPressed, JumpRequest, MouseEnabled / KeyboardEnabled / TouchEnabled. `Enum.KeyCode` (A-Z, digits, arrows, shifts, F-keys, Space, ...), `UserInputType`, `UserInputState`. Keys and mouse buttons are forwarded from the game page.
- **ContextActionService**: BindAction / BindActionAtPriority / UnbindAction (keyboard keys and mouse buttons).
- **Camera / CurrentCamera**: FieldOfView (applies), CFrame (read: Position, LookVector), ViewportSize, WorldToViewportPoint / WorldToScreenPoint, CameraType. Setting the camera CFrame (Scriptable cameras) is NOT applied yet.
- **Lighting**: ClockTime / TimeOfDay, Brightness, FogEnd, FogColor change what the player sees (day-night sky colour, darker world, fog distance and colour). GetMinutesAfterMidnight / SetMinutesAfterMidnight. Ambient / shadows / Atmosphere / skies are stored but not drawn.
- **GUI (new)**: ScreenGui in `Player.PlayerGui` with Frame, TextLabel, TextButton, TextBox, ImageLabel/Button (data: / uploaded images), ScrollingFrame are drawn on screen with Position / Size (UDim2), AnchorPoint, BackgroundColor3 / Transparency, Text, TextColor3, TextSize, alignment, ZIndex, Visible, UICorner, UIPadding. Buttons fire MouseButton1Click / Activated / MouseEnter / MouseLeave; TextBox fires FocusLost. New globals: `UDim2`, `UDim`, `Vector2`.
- **Players / PlayerGui / Backpack / PlayerScripts / StarterGear** exist on every player; `player:GetMouse()`, `Kick`, `LoadCharacter`.
- **Tools**: Tool instances in the Backpack appear in a hotbar (click or press 1-9 to equip); Equipped / Unequipped / Activated fire; clicking the world activates the held tool.
- **Humanoid**: Health / MaxHealth (drives the health bar, Died / HealthChanged), TakeDamage, WalkSpeed, JumpPower / JumpHeight (change real movement), Jump, MoveTo, EquipTool.
- **StarterGui**: SetCore("ChatMakeSystemMessage"), SetCoreGuiEnabled(PlayerList / Chat / Health / All). **GuiService** basics. **RunService**: BindToRenderStep / UnbindFromRenderStep. **Sound**: Play / Stop / Pause API (no audio is played - the sound files are not downloaded).
- Camera default FOV is now 70 like Roblox (was 60).

## Anti-cheat note
A game that sets a high WalkSpeed will trigger the server speed check: raise `maxSpeed` on that place in data/db.json, or set `anticheat: false`.

## Not in this client (be honest)
- Avatar: layered clothing, accessories from Roblox, emotes, and real animation keyframes (animation tracks only time themselves).
- Social: friends, parties, joining friends, reporting/moderation UI belong to the website/server side and are not part of the in-game client.
- Audio engine (no sound or music plays), real physics engine (parts are not simulated: no BodyMovers, constraints, unanchored parts falling), Terrain, Union shapes, particles, post-processing effects, controller input, Luau-only syntax features not supported by lua.js.
- Not run in a real browser/GPU here. Tests pass: `node test/clientapi.test.js` (new) plus the existing ones.

## Aquaration v68 - code, models, text, animations, leaderboards

Builds on v67 (rotation, shapes, transparency, CanCollide). Changed: public/rbxl.js, server.js, multiplayer.js, public/client3d.js, public/robloxapi.js, tests.

## Leaderboards
- The game's own `leaderstats` (Coins, Kills, ...) now show next to each name in the Players list (first 3 stats).
- Shared between players: each client sends its leaderstats to the server (`ls` message, 1 per 400 ms, 8 stats max, sanitised) and the server relays them to the room. Other players' stats also appear in scripts as `player.leaderstats.X.Value`.
- Note: the scripts still run on each player's own client (no server authority), so numbers a script keeps only in its own copy of the game are what each player reports.

## Code
- Script limit 3000 scripts (was 1000), 1 MB per script (was 500 KB).
- Folders, Configuration, Int/Number/String/BoolValue, RemoteEvent/Function, BindableEvent/Function, Animation and Sound objects of the place are now created in the game tree (with their values and parents), so `ReplicatedStorage.Config.Speed.Value`, `RemoteEvent:FireServer()` etc. find them.
- More classes accepted by `Instance.new` (Animation, Animator, TextBox, ImageLabel, SpecialMesh, Highlight, Beam, Trail, ...).

## Models and textures
- `SpecialMesh` (MeshId / TextureId on a normal Part) is now read like a MeshPart and converted to a 3D model. Texture/mesh link limit 3000 (was 1500).

## Text
- TextLabel / TextButton / TextBox text: on a part (SurfaceGui / BillboardGui) it floats over the part when you are within 70 studs; ScreenGui text is listed at the top of the screen (up to 8 lines, positions/fonts/colours are not kept).

## Animations
- `Humanoid:LoadAnimation()` / `Animator:LoadAnimation()` return a working AnimationTrack (Play, Stop, AdjustSpeed, IsPlaying, Looped, Length, Stopped / Ended / KeyframeReached events), so scripts that wait on animations keep running.
- NOT done: the actual keyframes of Roblox animation assets are not downloaded or played, so characters do not move differently. Roblox only serves most animation assets to logged-in Roblox accounts; this needs a keyframe-sequence reader plus a joint-posing system for the Aquaration avatar (next step if you want it).

## Still not loaded
Terrain (voxels), real collision for rotated parts, Union/CSG shapes, lighting/time of day/atmosphere, particles, sounds playing, image/GUI layout, Tools in the backpack, NPC humanoids, materials.
Not tested in a real browser/GPU or against the live Roblox servers here. Tests: `node test/world.test.js`, `rbxlx`, `rbxl`, `lua`, `anticheat`, `roblox`.

## Aquaration v67 - uploaded Roblox games load much more of the map

Changed: public/rbxl.js, server.js (.rbxlx reader + map endpoint), public/client3d.js, public/robloxapi.js, test/rbxlx.test.js

- **True rotation**: parts keep their real rotation (tilted ramps, spun walls, rotated MeshParts). Before, every part was an axis-aligned box.
- **Shapes**: Ball, Cylinder (axis along X like Roblox), WedgePart and CornerWedgePart are drawn as real shapes instead of boxes.
- **Transparency**: glass / see-through parts (Transparency 0.02 - 0.95) are drawn see-through, sorted far to near. Parts at 0.95+ are still skipped.
- **CanCollide = false** is honoured (you walk through it).
- **Bigger maps**: 15000 parts (was 4000), with distance culling in the renderer so large maps stay playable.
- Lighting uses the part's real (rotated) surface direction. Script `Size` changes keep the drawn size in sync.
- Map JSON gets a new `ext` array (rotation, shape, transparency, canCollide, original size per box). Old uploads keep working (no ext = old look); re-upload a game to get the new data.

## Still NOT loaded (be honest)
- **Terrain** (voxel water/grass/mountains) - not decoded. Biggest missing piece for many games.
- Collision is still the part's axis-aligned bounds, so a rotated ramp is a block to walk on.
- UnionOperation / negate shapes draw as boxes (no CSG data).
- Lighting properties (Ambient, time of day, fog), Atmosphere, ParticleEmitters, Sounds, ScreenGuis/UI, Tools, Humanoid NPCs, Animations, Models of Roblox's own catalog.
- Materials (all parts use flat colour + decals/textures).
- Not run in a real browser/GPU here; parser + Lua + anticheat tests pass. Please test a rotated-ramp game and a glass-heavy game first.

## Aquaration v65 - what changed since v64

## Anti-cheat (server: multiplayer.js, client: public/client3d.js)
- Server checks every position update: horizontal speed, upward speed, falling speed, climb per second, hovering in the air.
- Bad update = dropped + player rubber-banded back (`rb` message). Strikes fade (1 per 8 s); 10 strikes quickly = kicked (close code 4001, message shown).
- Teleports only through a rate-limited `tp` message and only in games that have scripts. Respawn goes through `rs`. Message flood limit.
- Flags are written to Admin > Activity log as "anti-cheat".
- Per game overrides on the place record: `anticheat: false`, `maxSpeed`, `maxClimb`. Global off switch: `db.settings.anticheat = false`.
- Debug handle `window.__aquarationClient` removed from the client.
- Honest limit: the client is JavaScript the player can edit, so only the server checks count. The server does not know where the map's floors are, so it cannot catch "walking on thin air" at normal speed.
- Test: `node test/anticheat.test.js`

## Getting stuck (public/client3d.js)
- Push-out when a block ends up around the player; spawn is lifted out of blocks.
- Smoother ledge step-up (up to 1.6 studs), terminal fall speed, automatic hop when pushing without moving, auto-unstick after 4.5 s.
- New menu button: Esc > "Stuck? Unstick me".

## More code (public/lua.js, robloxapi.js, rbxl.js)
- Time-based scheduling: 12 ms of Lua per frame instead of a fixed 4000 steps (much faster loops), threads rotate so one busy script cannot starve the others.
- A script that never calls wait() for ~15 s is stopped with "exhausted allowed execution time" instead of freezing the game.
- Import limits: 1000 scripts (was 400), 500 KB per script (was 200 KB), 1500 texture links (was 600).

## Importing textures and models
- Textures: unchanged pipeline (downloaded from Roblox automatically, or attached by hand on Games page), plus the higher link limit above.
- NEW 3D models: MeshPart `MeshId`s are read from .rbxl / .rbxlx uploads and converted to .obj on the server with the same converter the item importer uses (rbxconv). Stored as `data/assets/place-<id>.mesh-<assetId>.obj`.
- Games page > "Attach 3D model": attach your own .obj for a mesh asset id, or press "Download models from Roblox" to (re)convert them all. Max 300 models per game, 3 MB each.
- In game, a MeshPart with a model is drawn as that model, stretched to the part's size (like Roblox). It uses the MeshPart's TextureID picture, or the mesh's own colour map if it has none.
- Esc menu: "Flip model textures (V)" (on by default) - switch it if a model's picture looks upside down or scrambled. Saved with your settings (also in the desktop app).
- New endpoints: GET /api/places/:id/mesh/:assetId, POST /api/places/:id/models, POST /api/places/:id/models/fetch.

## Not done / things to know
- Not tested in a real browser or on a GPU here, and the Roblox download part could not be tested (no internet in my sandbox). Tested: all existing tests, new `test/anticheat.test.js`, a Lua scheduler stress test, the OBJ parser on the sample meshes, and the server boots with the new routes.
- Models are drawn axis-aligned (part rotation is ignored, same as blocks) and still collide as the plain block.
- Games whose own scripts push players faster than ~30 studs/s will trigger the speed check: set `maxSpeed` on that place, or `anticheat: false`, in data/db.json (no admin button for this yet).

## v66 - speed pass (whole site)
Measured on a synthetic site with 3000 users, 2500 items and 25000 copies:
- Catalog (`/api/items`): 390 ms -> about 20-60 ms, and 1.43 MB -> 41 KB on the wire.
- Home page (index.html): 305 KB -> 113 KB. avatar.js: 58 KB -> 18 KB. Same for every other .js/.html/.svg/.obj file.

What changed (server.js):
- Brotli / gzip for pages, scripts and big API answers (compressed copies are cached in memory).
- ETag + 304 answers: pages and scripts are only re-sent when they change. Uploaded pictures are cached for a year (their names never repeat). /img and /models cached for a day.
- Database saves are batched: one non-blocking write at most every 300 ms instead of freezing the server on every change. A final write happens on shutdown (Ctrl+C, SIGTERM). A hard crash can lose the last fraction of a second of changes.
- Lookup tables for users, items, groups, copies and follower counts. The catalog used to scan every user and copy for every item. Login checks (getUser) also use them now.
Not done yet: pre-rendered item / avatar thumbnails (browser-rendered PNG cache) - say the word and I will build it for v67.

## Null_New_16
- ego is now an Owner (admin panel, owner version).
- Profile background (picture or GIF): R$10, needs Mod approval (Admin > Profile Backgrounds); rejected = R$10 refunded.
- 7 profile frames (Cat Ears, Golden Ring, Neon Glow, Rainbow Spin, Flame Ring, Hearts, Christmas Lights), some Robux, some Tix: Settings > Profile Style.
- Extras: daily reward (R$10), profile view counter, copy-profile-link button, "/" to search + Esc, back-to-top button, page fade-in.
- Cleaner UI: soft borders, rounded corners, focus rings.

## Null_New_17
- Leaderboard now has Players (value), Items (value), Most Tix, Most Robux. Search players/items, click a player to see every item they own, click an item to see every owner. "Owns every item" badge.
- Staff can set an item's Value (Admin > Items > Edit). Without one, value = RAP, else the Robux price.
- Name moderation: bad usernames are blocked at sign-up and rename (leetspeak caught). Admin > Name Moderation: add your own blocked words, scan users, rename to a safe name or ban.

## Null_New_18
- Added account test1 (password test1234) with the Admin panel; it is created automatically in any data folder.
- Zip now includes the data folder (db.json + uploads); README explains copying your old data folder to keep users.

## Null_New_19
- test1 password is now test1234!7.
- Games are back: Develop > "Publish a game" takes a .rbxl / .rbxlx. It waits for a moderator.
- Admin > Game Review (Mods and up): Play test the upload, then Approve or Reject (with a reason). Pending games also show as a banner in Asset Moderation.
- Approved games show on the Games page; creators earn Tix when others play.

## Null_New_20
- test1 is now an Owner.

## Null_New_21
- New icon set (favicon, logo, wordmark) from the supplied NULL artwork.
- Default menu music is now the supplied mp3 (public/audio/menu.mp3); Settings can replace it with any mp3 and it loops. Memorial also uses it until an admin changes it (Admin > Memorial Music).
- In game: item effects (glow, neon, rainbow, flicker, pulse, spin, float, fire, sparkles, smoke, frost, fire length), headless, and other players' accessories are now rendered. Load Map / Multiplayer buttons removed. Loading screen shows the real game name and creator. You auto-join the fullest room for the game (or start one). Voice chat (mic button, quieter with distance).
- UI click sounds in the site and in game.
- Auto name moderation, Close The Site Down, 8 more profile frames, fire length slider.
- Fixed: .rbxl files with a script bigger than 1 MB (like HD Admin games) failed to parse, so the site saw no map or scripts.

## Null_New_23
- 57 new classic catalog items (hats, hair, face/neck/back/shoulder/waist accessories, shirts, pants, T-shirts) added once at boot from seed/classic (made by tools/make_classic.py).
- Tix price of a normal item is now Robux price + 10 (it was x10).
- New Null badges/icons everywhere; image links carry ?v=22 and images cache for 60 s so old icons stop showing.
