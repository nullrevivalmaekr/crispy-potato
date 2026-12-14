# Aquaration desktop client (Aquaration.exe)

The game client as a normal Windows program instead of a browser tab. It has its own launcher
(server address, login, game list, settings) and opens each game in its own window.

It is **only the client**. The Aquaration server (`node server.js`, or your hosted site) keeps running where it is;
the app connects to it. The game itself is loaded from the server, so when you update the server the client
updates with it - you do not need to rebuild the exe for game changes.

## Build the exe (Windows)
1. Install Node.js LTS from https://nodejs.org (18 or newer).
2. Double-click **`build-exe.bat`** in this folder (needs internet the first time: it downloads Electron).
3. Take the files from the new `dist` folder:
   - `Aquaration-Setup-1.0.0.exe` - installer (Start menu + desktop shortcut)
   - `Aquaration-Portable-1.0.0.exe` - one file, no install, runs from a USB stick

If the build stops with *"Cannot create symbolic link"*, switch on Windows **Developer Mode**
(Settings > System > For developers) or run `build-exe.bat` as Administrator, then run it again.

To try it without building: **`run-dev.bat`** (installs Electron once, then starts the app).

## Using it
1. First start: type your server address (`localhost:3000` for a local server, or your domain such as `toxim.win`) and press **Connect**.
2. Log in with your normal Aquaration account. The login is remembered for 14 days (same as the website).
3. Pick a game. **Baseplate** is always there; the rest is the Games list from the website.

In a game: `W A S D` / arrows move, `Space` jumps, hold the right mouse button to look, wheel zooms, `/` chats,
`Esc` opens the menu (graphics quality, camera speed, FPS counter, fullscreen, back to launcher), `F11` toggles fullscreen, `F5` reloads.
If the connection drops the client reconnects by itself (6 tries).

Accounts that still have to verify their Discord (when `DISCORD_REQUIRED` is on) must do that once on the website;
the launcher tells you so. New accounts are also created on the website (**Create an account** opens it).

## Links that open the app
The installer registers `aquaration://play/<placeId>`. A web page or Discord message containing that link starts the app and
joins that game (it uses the server the app was last connected to).

## Where things are stored
`%APPDATA%\Aquaration\settings.json` (server address, graphics, last username) and the login cookie in the same folder.
Delete that folder to reset the app.

## Files
| File | What it does |
|---|---|
| `main.js` | Electron main process: windows, server requests, login cookie, navigation lock |
| `preload-launcher.js`, `preload-game.js` | the only things the pages can call (nothing else from Node is exposed) |
| `launcher/` | launcher screens |
| `lib.js` | small pure helpers (address checking etc.), tested with `npm test` |
| `build/icon.*` | app icon (the Aquaration T) |

## Security notes
- The game window can only show pages of the server you connected to; any other link opens in your normal browser.
- `contextIsolation` and `sandbox` are on, Node is not available to pages, dev tools are off in the built app.
- The app never sees or stores your password: it is sent to the server once and only the session cookie is kept.
- The exe is **not code-signed**, so Windows SmartScreen may show "unknown publisher" the first time (More info > Run anyway).
  Signing needs a code-signing certificate; electron-builder picks it up through the `CSC_LINK` / `CSC_KEY_PASSWORD` variables.
