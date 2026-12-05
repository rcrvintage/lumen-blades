# Lumen Blades (prototype)

An online co-op side-scrolling brawler for 1 to 6 players (up to 8 if you change one setting). Everyone joins the same room from a browser, picks an energy-blade hero, and fights waves of robots across four sections to a boss. All characters, names and art are original placeholders.

## Start the server (one command)

You need [Node.js](https://nodejs.org) 18 or newer (LTS is fine).

- **Windows:** double-click `start-server.bat`
- **Linux / macOS:** `./start-server.sh`
- **Already ran `npm install`?** `npm start`
- **Docker:** `docker build -t lumen-blades . && docker run -p 3000:3000 lumen-blades`

The server prints the addresses to open, for example `http://localhost:3000`.

## Playing with friends

1. Open the server's address in a browser, type a name, pick a hero, and press **Join room**.
2. Click **Copy invite link** at the top and send it to friends. Anyone with the same room code lands in your match, even mid-fight.
3. Friends on the same Wi-Fi use the "On your network" address the server prints.
4. Friends over the internet need your server to be reachable: forward TCP port 3000 on your router to the machine running the server (and allow it through the firewall), then share `http://<your-public-ip>:3000`. A VPS, or a tunnel such as Tailscale or Cloudflare Tunnel, works too.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Move (left/right and depth) | WASD or arrows | Left stick / D-pad |
| Jump | Space | A |
| Slash (tap 3x for a combo, in the air for a jump slash) | J or Z | X |
| Block / deflect (hold, face the shot) | K, X or Shift | LB / RB / triggers |
| Special (costs 50 energy) | L or C | Y or B |
| Mute | M | |

## Rules of the fight

- Any blade hit destroys a bot. Only the boss takes multiple hits.
- Hold block facing a blaster bolt to send it straight back at whoever fired it. A swinging blade also bats bolts away.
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

With the server running: `npm run bots -- 4 MYROOM` adds 4 bots to room `MYROOM`. Join the same room in your browser to play alongside them.

## Files

- `server.js`: web server and WebSocket rooms
- `game.js`: the game itself (runs on the server, 30 ticks per second)
- `public/index.html`, `public/client.js`: the browser client (drawing, sound, input)
- `tools/bots.js`: test bots
