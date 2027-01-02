# Hosting Mayhem Online

The game is live at **https://mayhem-game.net**. This page describes how it is hosted, how to set it up again from scratch, and how to update it.

## How it is hosted

The game runs in Docker on a Raspberry Pi 4. A free Cloudflare Tunnel makes it reachable from the internet, so there is no port forwarding and no certificate to manage: the Pi dials out to Cloudflare, and Cloudflare serves https.

```
phone / browser ──https──▶ Cloudflare ◀──outbound tunnel── cloudflared (container) ──▶ mayhem (container, port 8787)
                  mayhem-game.net                             both on the Pi, in one docker compose
```

- **Two containers**, defined in [deploy/docker-compose.yml](../deploy/docker-compose.yml): `mayhem` (one Node process that serves the built game page and the online game over WebSockets on port 8787) and `cloudflared` (the tunnel connector). Both restart by themselves (`restart: unless-stopped`), so the game comes back after a power cut.
- **The domain** `mayhem-game.net` uses Cloudflare's nameservers, so Cloudflare answers DNS for it and routes the bare domain to `http://mayhem:8787` through the tunnel.
- **Branch:** the Pi follows `main`, which only ever holds tagged releases (see [ADR 0019](adr/0019-branching-releases-and-versioning.md) and [Updating](#updating-the-game)).
- **Public, with no inbound ports open:** the game's port is bound to the Pi itself (`127.0.0.1`) and the tunnel only goes out. Anyone with the address can play: the arena, or games they host (up to 100 at once). The server keeps no data on disk.
- **One secret:** the tunnel token in `deploy/.env` (git-ignored and left out of the Docker image). Never paste it into chat, a commit or a screenshot. To rotate it, refresh the token on the tunnel in Cloudflare, update `.env` and run `docker compose up -d`.
- **Settings** go in `deploy/.env` (see [deploy/.env.example](../deploy/.env.example), which lists each one with its default; only `TUNNEL_TOKEN` is required): `GAME_PORT`, `ARENA_LEVEL` (the arena's first map, 1 to 6, or 0 for no arena), `ARENA_SKILL` (the arena's bots: `easy`, `normal` or `hard`), `ARENA_MINUTES`, `ARENA_SEATS`, `MAX_ROOMS`, `REMATCH_DELAY_SECONDS`, `IDLE_KICK_ARENA_SECONDS`, `IDLE_KICK_HOSTED_SECONDS` (seconds of no input before a player is removed; 0 = never) and `HEARTBEAT_MS`. Keep only the lines you change, then run `docker compose up -d`. If you change `GAME_PORT`, change the tunnel route's service URL to match. A bad value stops the game with a message naming the setting (`docker compose logs mayhem`).

## Setting it up (again)

You need a Raspberry Pi 4 (2 GB or more), a good 16 GB or larger microSD card, a power supply, a wired network connection if you can, and a domain you can point at Cloudflare. Allow about an hour, most of it waiting on DNS and the first Docker build.

1. **Prepare the Pi.** With Raspberry Pi Imager write **Raspberry Pi OS Lite (64-bit)** (64-bit matters: the images are built for 64-bit ARM). In its settings set a hostname, a user and password, time zone, Wi-Fi if needed, and enable SSH. Boot it, `ssh` in, then:
   ```sh
   sudo apt update && sudo apt full-upgrade -y
   sudo apt install -y git
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER      # log out and back in, then check: docker compose version
   ```
   If the first image build is killed for memory on a 1 or 2 GB Pi, add swap: `sudo sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=2048/' /etc/dphys-swapfile && sudo dphys-swapfile setup && sudo dphys-swapfile swapon`.
2. **Put the domain on Cloudflare.** Add the domain to a free Cloudflare account, delete any parked A or `www` records it imported, then at your domain registrar (turn DNSSEC off first if it is on) replace the nameservers with the two Cloudflare gives you. Wait for Cloudflare to say the domain is **Active** (minutes to a day).
3. **Create the tunnel.** In Cloudflare Zero Trust go to **Networking → Tunnels → Create a tunnel → Cloudflared**, name it `mayhem-pi`, choose **Docker**, and copy only the token from the command it shows. Run that command on the Pi so the tunnel connects, then stop it once you are past the page (the real connector is the `cloudflared` container below). Open the tunnel and add a **published application route** (**Public hostnames** in older versions): leave Subdomain empty, Domain `mayhem-game.net`, Service `http://mayhem:8787` (http, not https). Check **DNS → Records** has a proxied CNAME for the domain pointing at `<tunnel ID>.cfargotunnel.com`; add it by hand if the route did not.
4. **Install the game.** The repository is private, so give the Pi a read-only **deploy key**:
   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/mayhem_deploy -N "" -C "mayhem-pi"
   cat ~/.ssh/mayhem_deploy.pub        # add it on GitHub: repository Settings → Deploy keys, write access off
   cat >> ~/.ssh/config <<'EOF'
   Host github-mayhem
     HostName github.com
     User git
     IdentityFile ~/.ssh/mayhem_deploy
     IdentitiesOnly yes
   EOF
   chmod 600 ~/.ssh/config
   git clone --branch main git@github-mayhem:martinohanlon/mayhem-online.git
   cd mayhem-online/deploy
   cp .env.example .env && chmod 600 .env
   nano .env                            # TUNNEL_TOKEN=<the token>; every other line is a default you can leave or delete
   GIT_SHA=$(git rev-parse --short HEAD) docker compose up -d --build
   ```
   The first build takes a few minutes on a Pi. `GIT_SHA` is the build id the main menu shows.
5. **Check it.** On the Pi: `docker compose ps` (both running, `mayhem` healthy after about half a minute) and `curl localhost:8787/health` (`ok rooms=1`). Then from a phone on mobile data open `https://mayhem-game.net/health`, then the game, choose **Quick play**, and play.

## Updating the game

An update takes a couple of minutes (the build is the slow part). The tunnel stays up, so players see the game reconnect, not a Cloudflare error page.

1. Make the release: merge `development` into `main` (squash), tag it `vX.Y.Z`, and push, as in [ADR 0019](adr/0019-branching-releases-and-versioning.md).
2. On the Pi, in `~/mayhem-online/deploy`:
   ```sh
   git pull
   GIT_SHA=$(git rev-parse --short HEAD) docker compose up -d --build
   docker compose ps                    # both running, mayhem healthy
   curl localhost:8787/health           # ok rooms=1
   docker image prune -f                # now and then: clears old images
   ```
3. Open https://mayhem-game.net, reload, and check the version line at the bottom of the main menu shows the release version and commit you pushed.

**What players notice.** An update ends the matches in progress, because the server keeps everything in memory; the arena restarts at once and a mid-game player goes back to the menu. If the wire protocol changed, a tab with the old page open shows "protocol mismatch" until it reloads. Update when nobody is playing if you can.

**Roll back.** `git log --oneline -5`, `git checkout <last good commit>`, then the same `docker compose up -d --build`. When it is fixed, `git checkout main` and pull again. To go back to an earlier release, check out its tag (`git checkout v0.1.0`) and rebuild. If `git pull` complains about local changes, `git status` shows the edited file and `git restore <file>` discards the edit (the Pi should only ever have `deploy/.env`, which git ignores).

**Which branch.** The Pi stays on `main`: `git branch --show-current` shows it. If it is on another branch, `git fetch && git checkout main && git pull`, then rebuild as above.

**The Pi itself.** Update the operating system and Docker now and then with `sudo apt update && sudo apt full-upgrade -y && sudo reboot`. Both containers start by themselves; run the checks above to be sure.

## Day to day

Run these in `~/mayhem-online/deploy`.

| Task | Command |
|---|---|
| See what is running | `docker compose ps` |
| Follow the game's log | `docker compose logs -f mayhem` |
| Restart the game | `docker compose restart mayhem` |
| Stop everything | `docker compose down` |

## When something does not work

| What you see | Likely cause and fix |
|---|---|
| Cloudflare error 1033 or 502 | The tunnel is down or cannot reach the game. `docker compose ps` and `docker compose logs cloudflared`. Check the route's service is exactly `http://mayhem:8787` and the subdomain is empty. |
| The page loads but Quick play cannot connect | The WebSocket is failing. Check `curl localhost:8787/health` and that the hostname is proxied (orange cloud) in Cloudflare DNS. |
| `docker compose up` stops asking for `TUNNEL_TOKEN` | `.env` is missing or empty, or you are not in the `deploy` folder. |
| "no matching manifest for linux/arm64" | The Pi is on 32-bit Raspberry Pi OS. Reinstall with the 64-bit image. |
| Build killed or out of memory | Add swap (step 1) and retry. |
| The domain does not resolve | The nameservers have not switched yet, or the tunnel's DNS record is missing (Cloudflare **DNS → Records**). |
| Tunnel shows "Inactive" | The container is stopped or the token was regenerated. Start it, or put the new token in `.env` and run `docker compose up -d`. |
| The game feels laggy | Cloudflare adds a hop. Use a wired connection for the Pi; a match uses little (about 20 to 30 KB/s per player). |
