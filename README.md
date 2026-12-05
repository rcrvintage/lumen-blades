# Power Battles

An online co-op 3D action brawler for 1 to 6 players (up to 8 if you change one setting). Everyone joins the same room from a browser, picks an energy-blade hero, and fights waves of robots across four sections to a boss. The four arenas follow a Naboo-inspired route through Theed, with animated 3D fighters, a perspective camera and sunlit limestone terraces. Browsers without WebGL use the sprite view.

## Start the server (one command)

You need [Node.js](https://nodejs.org) 18 or newer (LTS is fine).

- **Windows:** double-click `start-server.bat`
- **Linux / macOS:** `./start-server.sh`
- **Already ran `npm install`?** `npm start`
- **Docker:** `docker build -t lumen-blades . && docker run -p 3000:3000 lumen-blades`

The server prints the addresses to open, for example `http://localhost:3000`.

## Playing with friends

1. Everyone opens the same address (for example `http://<server-ip>:3000`), types a name and presses **Enter**.
2. You all land on the **holding page**: see who's online, pick or swap heroes, and chat.
3. Everyone presses **Ready**. When the whole squad is ready, a 3-second countdown starts and the match launches for everybody at once. Un-ready to stop the countdown.
4. Showed up late? The holding page says a match is running and offers **Jump into the match**.
5. **Back to holding page** (top bar) takes you out of a match. After a victory everyone returns to the holding page with the scoreboard, and the next launch is a harder stage.

Everyone shares one room by default. To run a separate private game, add `?room=ANYCODE` to the address and share that link.

To make the server reachable from the internet, run it on a cloud server or forward TCP port 3000 on your router to the machine running it.

## Controls

Click the game once to lock the mouse to it (Esc frees it). Each player has their own camera that follows their hero.

| Action | Keyboard / mouse | Gamepad |
| --- | --- | --- |
| Look around | Move the mouse (or Q / E) | Right stick |
| Move (relative to where you look) | WASD or arrows | Left stick / D-pad |
| Jump | Space | A |
| Slash (tap 3x for a combo, in the air for a jump slash) | Left click, J or Z | X |
| Block / deflect (hold) | Hold right click, K, X or Shift | LB / RB / triggers |
| Special (costs 50 energy) | L or C | Y or B |
| Mute | M | |

## The map

The whole squad starts at the fountain plaza and can roam freely. Four areas are marked with rings on the ground and on the minimap (top right): River Gate (west), Royal Garden Walk (east), Palace Causeway (north-west) and Fountain Court (north-east). Walking into an area sets off its enemy waves. Clear all four and the palace gate in the north opens to the boss. If everyone wanders away from a half-finished area for a few seconds, it resets.

## Rules of the fight

- Any blade hit destroys a bot. Only the boss takes multiple hits.
- While you hold block, your blade catches blaster bolts from any direction and sends them back at whoever fired them (returned bolts curve toward the shooter). Your hero turns to parry, then turns back to where you're looking. You move at about half speed while guarding. A swinging blade also bats away bolts in front of you.
- Blocking also stops melee hits from the front and sides. Only heavy hits push through, at half damage.
- Shield Brutes block blade hits from the front. Get behind them, hit them from the air, land the 3rd combo hit, or reflect a bolt into them.
- Gunners show a red aiming line before they fire: block it, or step out of its lane.
- The boss's charge can't be blocked. Jump over it or move out of its lane, then punish it while it's stunned.
- Kills and deflects fill your energy bar. Each hero has a different special:
  - **Kael**: Pulse, a shockwave that destroys every bot around you.
  - **Ryn**: Blade Dash, rocket forward through everything in your path.
  - **Vexa**: Arc Storm, lightning that strikes the 6 nearest bots.
  - **Tor**: Quake, leap and slam, wrecking bots in a wide ring.
- At 0 health you go down. A teammate standing next to you for about 2 seconds revives you. If nobody does within 12 seconds you're out until the next wave. If everyone goes down, the section restarts.
- More players means more enemies and a tougher boss. Beating the boss loops to a harder stage.

## Settings

Set these as environment variables before starting:

- `PORT`: port to listen on (default `3000`)
- `MAX_PLAYERS`: players per room, 1 to 8 (default `6`)

Windows example: `set MAX_PLAYERS=8 && npm start`

## Testing with bots

With the server running: `npm run bots -- 4` adds 4 bots to the shared room. They ready up on their own, so the match launches when you press Ready.

## Files

- `server.js`: web server and WebSocket rooms
- `game.js`: holding page logic and the game itself (runs on the server, 30 ticks per second)
- `map.js`: the open map layout (walls, columns, areas) and collision
- `public/arena.js`: the 3D view (three.js)
- `public/index.html`, `public/client.js`: the browser client (drawing, sound, input)
- `tools/bots.js`: test bots
