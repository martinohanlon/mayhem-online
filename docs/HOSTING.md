# Hosting Mayhem Online on a Raspberry Pi 4

Goal: the game running in Docker on a Raspberry Pi 4 at home, reachable at **https://mayhem-game.net** through a free Cloudflare Tunnel. No router changes: the Pi dials out to Cloudflare, so there is no port forwarding and no certificate to manage on the Pi.

```
phone / browser ──https──▶ Cloudflare ◀──outbound tunnel── cloudflared (container) ──▶ mayhem (container, port 8787)
                  mayhem-game.net                             both on the Pi, in one docker compose
```

The two containers are defined in [deploy/docker-compose.yml](../deploy/docker-compose.yml). One `mayhem` container serves the game page and the online game (WebSockets) on one port. Cloudflare terminates https, so the page connects with `wss://mayhem-game.net` on its own.

Allow about an hour, most of it waiting on DNS and the first Docker build. Steps 1 to 3 can be done in any order; step 4 needs 1 and 2.

## About the domain

`mayhem-game.net` is a domain used only for this game, so it can live entirely on Cloudflare: a free Cloudflare tunnel needs the **whole domain's** DNS on Cloudflare, and a fresh domain has nothing else to break. (`ohanlonweb.com` is a different domain at GoDaddy and is not touched by any of this.)

## 1. Prepare the Pi

You need a Raspberry Pi 4 (2 GB or more; 4 GB is comfortable), a 16 GB or larger microSD card (a good one: the card is the part that wears out), the official power supply, and an Ethernet cable if you can (the game is more consistent on a wire than on Wi-Fi).

1. On your PC install **Raspberry Pi Imager**. Choose **Raspberry Pi OS Lite (64-bit)**. It is a plain command line system with no desktop, which is all a server needs. 64-bit matters: the Docker images used here are built for 64-bit ARM.
2. In the Imager's settings screen (the gear or "Edit settings"), set a **hostname** (for example `mayhempi`), a **username and password**, your **Wi-Fi** if you are not using Ethernet, your **time zone**, and tick **Enable SSH**, ideally with your public key.
3. Write the card, put it in the Pi, and power it on. Give it a minute or two.
4. From your PC: `ssh <username>@mayhempi.local` (or use the Pi's IP address from your router's device list).
5. Update it and install Git:
   ```sh
   sudo apt update && sudo apt full-upgrade -y
   sudo apt install -y git
   ```
6. Give the Pi a fixed address so it does not move: in your router, reserve the Pi's current IP for its MAC address. (Optional with a tunnel, since nothing connects in, but it makes SSH easier.)

### Install Docker

```sh
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

Log out and back in (so the group applies), then check:

```sh
docker --version
docker compose version        # Docker Compose v2 comes with it
docker run --rm hello-world
```

### If the first build runs out of memory

On a 1 or 2 GB Pi the first image build can fail with a killed process or "out of memory". Add swap, then retry:

```sh
sudo sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=2048/' /etc/dphys-swapfile
sudo dphys-swapfile setup && sudo dphys-swapfile swapon
```

## 2. Move the domain's DNS to Cloudflare

`mayhem-game.net` stays registered (and renewed) at GoDaddy. Only the **nameservers** change, so Cloudflare answers DNS for it.

1. Make a free account at <https://dash.cloudflare.com> and choose **Add a domain**: `mayhem-game.net`, on the **Free** plan.
2. Cloudflare may list DNS records it found at GoDaddy. A new domain has nothing you need: GoDaddy adds a "parked" A record and a `www` record by default, and you can delete both (the tunnel creates its own record in step 3, and a leftover record for the same name would make that step refuse).
3. Cloudflare shows you **two nameservers** (names such as `ada.ns.cloudflare.com`). Keep that page open.
4. In GoDaddy: **My Products → find `mayhem-game.net` → DNS → Nameservers → Change Nameservers → I'll use my own nameservers**. Replace GoDaddy's two with Cloudflare's two and save (confirm the warning). If GoDaddy shows **DNSSEC** as on for the domain, turn it off first.
5. Back in Cloudflare choose **Check nameservers**. It emails you when the domain is **Active**: usually minutes, sometimes a few hours, at most about a day.

## 3. Create the tunnel

1. In the Cloudflare dashboard open **Zero Trust** (the left menu, or <https://one.dash.cloudflare.com>). The first time, it asks you to pick a team name and the **Free** plan. Cloudflare may ask for a payment method to switch the free plan on; the free plan does not charge.
2. Go to **Networking → Tunnels** (menu names move around; look for *Tunnels*) and choose **Create a tunnel → Cloudflared**. Name it `mayhem-pi`.
3. For the environment choose **Docker**. Cloudflare shows a command that ends `... run --token <a long string>`. **Copy only the long token.** It is a secret: anyone with it can run your tunnel. Do not paste it into chat, a commit or a screenshot.
4. Cloudflare will not let you continue until a connector has connected. Run the command it shows, as it shows it, in a terminal on the Pi (Docker must be installed: step 1). Within a few seconds it logs "Registered tunnel connection" and the page flips to **Connected**. You can run it on your PC instead if Docker is there and the Pi is not ready, but then **stop it again (Ctrl+C) as soon as you have the page past this point**: Cloudflare shares visitors between every connected connector, and one on your PC cannot reach the game. The real connector is the `cloudflared` container in step 4.
5. Add the route that sends your domain to the game. **Do not use the account-wide Routes page** (Tunnel CIDR, Tunnel Hostname, Mesh): those are for private networks. Open the tunnel itself (click its name under **Networking → Tunnels**) and find **Published application routes** (called **Public hostnames** in older versions). Choose **Add** and fill in:
   - **Subdomain:** leave empty, so the game is at the bare domain `mayhem-game.net`. (The grey `www` is only a hint.)
   - **Domain:** `mayhem-game.net` (it appears in the list only once the domain is Active).
   - **Path:** empty.
   - **Service URL:** `http://mayhem:8787`. Use `http`, not `https`, and include the `http://`. `mayhem` is the game container's name on the private compose network, so it only resolves on the Pi once step 4 is done.
   - **Additional application settings:** leave on the defaults.
6. Save. Cloudflare normally adds the DNS record for you. If it says the route was added but it could not update DNS, an old record is in the way: do the next step.
7. **DNS records.** In Cloudflare **DNS → Records**:
   - Delete the two **A** records for `mayhem-game.net` and any `www` record. A new domain at GoDaddy comes with these "parked page" records, and they block the tunnel's record. (`_domainconnect` and `_dmarc` are harmless; leave them.)
   - If the route did not create its own record, add one by hand: **CNAME**, Name `@`, Target `<tunnel ID>.cfargotunnel.com`, **Proxied** (orange cloud). The tunnel ID is the UUID on the tunnel's overview page; it is not the token.
8. Optional: to make `www.mayhem-game.net` work, add a second published application route for Subdomain `www`, Domain `mayhem-game.net`, same Service URL, plus a proxied CNAME `www` pointing at the same tunnel target if Cloudflare does not create it.

## 4. Install the game on the Pi

The repository is private, so the Pi needs a key to read it. A **deploy key** gives it read-only access to this one repository.

1. On the Pi:
   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/mayhem_deploy -N "" -C "mayhem-pi"
   cat ~/.ssh/mayhem_deploy.pub
   ```
2. On GitHub: the repository **Settings → Deploy keys → Add deploy key**. Paste the line, name it `mayhem-pi`, leave **Allow write access** off.
3. Tell SSH to use it, on the Pi:
   ```sh
   cat >> ~/.ssh/config <<'EOF'
   Host github-mayhem
     HostName github.com
     User git
     IdentityFile ~/.ssh/mayhem_deploy
     IdentitiesOnly yes
   EOF
   chmod 600 ~/.ssh/config
   ```
4. Clone it. Use `main` for the live game: `development` is where work in progress goes, and you merge into `main` when you release.
   ```sh
   git clone --branch main git@github-mayhem:martinohanlon/mayhem-online.git
   cd mayhem-online/deploy
   ```
5. Put the tunnel token in the settings file:
   ```sh
   cp .env.example .env
   nano .env          # TUNNEL_TOKEN=<paste the token>, save with Ctrl+O, exit with Ctrl+X
   chmod 600 .env
   ```
   `.env` is ignored by Git and left out of the Docker image, so the token stays on the Pi.
6. Build and start both containers (the first build downloads Node and builds the game; expect a few minutes on a Pi):
   ```sh
   docker compose up -d --build
   ```

## 5. Check it works

On the Pi:

```sh
docker compose ps                         # both services "running" (mayhem becomes "healthy" after about half a minute)
curl localhost:8787/health                # ok rooms=1
docker compose logs cloudflared | tail    # look for "Registered tunnel connection"
```

In the Cloudflare dashboard the tunnel shows **Healthy**. Then from any other device, ideally a phone on mobile data (so you know it works from outside your home network):

1. Open **https://mayhem-game.net/health**: it should say `ok rooms=1`.
2. Open **https://mayhem-game.net/**, choose **Quick play - online arena**, and play.
3. Open it on a second device and check you both land in the arena, and that touch controls work on the phone.

## Updating the game

Do this each time there is a new version to put live. It takes a couple of minutes (the build is the slow part), and the site is only down for the few seconds while the game container restarts. The tunnel stays up the whole time, so players see the game reconnect, not a Cloudflare error page.

1. On your PC, commit and push the change to the branch the Pi follows. That is `development` for now. The Pi will move to `main`, but not yet: it stays on `development` after the first release until the switch is made (see "Which branch" below).
2. On the Pi:

   ```sh
   cd ~/mayhem-online/deploy
   git pull
   GIT_SHA=$(git rev-parse --short HEAD) docker compose up -d --build
   ```

   `GIT_SHA` is the build id the main menu shows. Leave it off and the menu says `unknown`.
3. Check it:

   ```sh
   docker compose ps                  # mayhem and cloudflared both "running", mayhem "healthy" after a few seconds
   curl localhost:8787/health         # ok rooms=1
   ```

   Then open https://mayhem-game.net, reload the page (a phone may need a hard refresh or a closed tab), and check the **version** line at the bottom of the main menu shows the commit you just pushed.
4. Tidy up now and then, because every update leaves the old image behind: `docker image prune -f`.

**What players notice.** An update ends the matches in progress, because the server keeps everything in memory. The arena starts again at once. A player who is mid-game gets disconnected and goes back to the menu. If a new version changes the protocol, a browser tab that still has the old page open gets "protocol mismatch" until it reloads. Update when nobody is playing if you can.

**If something goes wrong.** Roll back to the last good version, and rebuild:

```sh
git log --oneline -5               # find the last good commit
git checkout <that commit>
GIT_SHA=$(git rev-parse --short HEAD) docker compose up -d --build
```

When it is fixed, `git checkout development` (or `main`) and pull again. If `git pull` complains about local changes, you edited a file on the Pi (it should only ever have `deploy/.env`, which git ignores): `git status` shows which, and `git restore <file>` discards the edit.

**Which branch.** Check what the Pi follows with `git branch --show-current`. To move it to `main` when the time comes, run `git fetch && git checkout main && git pull`, then rebuild as above.

**The Pi itself.** The operating system and Docker are separate from the game and updated separately, now and then:

```sh
sudo apt update && sudo apt full-upgrade -y
sudo reboot
```

After the reboot, both containers start by themselves (`restart: unless-stopped`). Run the checks in step 3 above to be sure. Docker is updated by the same `apt` command, because it was installed from Docker's package repository. A Docker update restarts the containers once.

## Day to day

Run these in `~/mayhem-online/deploy` on the Pi.

| Task | Command |
|---|---|
| See what is running | `docker compose ps` |
| Follow the game's log | `docker compose logs -f mayhem` |
| Restart the game | `docker compose restart mayhem` |
| Stop everything | `docker compose down` |
| Update to the latest release | see [Updating the game](#updating-the-game) |
| Go back to an older release | see [Updating the game](#updating-the-game) |
| Clear old images after updates | `docker image prune -f` |

Both containers have `restart: unless-stopped`, and Docker starts on boot, so the game comes back by itself after a power cut. An update briefly ends any match in progress (the server keeps everything in memory). `docker compose up -d --build` replaces the game container but leaves the tunnel up.

Settings for the game go in the `environment:` block of [deploy/docker-compose.yml](../deploy/docker-compose.yml): `ARENA_LEVEL` (the arena's first map, 1 to 6, or 0 for no arena), `ARENA_SKILL` (the arena's bots: `easy` by default, or `normal` or `hard`) and `MAX_ROOMS`. After editing, run `docker compose up -d`.

## When something does not work

| What you see | Likely cause and fix |
|---|---|
| Cloudflare error 1033 or 502 on the page | The tunnel is down or cannot reach the game. `docker compose ps` and `docker compose logs cloudflared`. Check the Public Hostname URL is exactly `mayhem:8787` with type HTTP, and that the Subdomain is empty (for the bare domain). |
| The page loads but "Quick play" says it could not connect | The WebSocket is failing. Check the game is healthy (`curl localhost:8787/health`), and that the hostname is proxied (orange cloud) in Cloudflare DNS. |
| `docker compose up` stops with "put TUNNEL_TOKEN in deploy/.env" | `.env` is missing or empty, or you are not in the `deploy` folder. |
| "no matching manifest for linux/arm64" | The Pi is on 32-bit Raspberry Pi OS. Reinstall with the 64-bit image. |
| Build is killed or out of memory | Add swap (see step 1), and retry. |
| `mayhem-game.net` does not resolve | Nameservers have not switched yet, or the tunnel's DNS record was not created. Look in Cloudflare **DNS → Records**. |
| Tunnel shows "Inactive" | The container is stopped, or the token was regenerated. Start it, or paste the new token into `.env` and run `docker compose up -d`. |
| The game feels laggy | Cloudflare adds a hop between players and the Pi. Use Ethernet for the Pi, and check your upload bandwidth. A match uses very little (the server sends each player about 20 to 30 KB/s). |

## What is exposed, and what is not

- Nothing on the Pi or your home network is open to the internet. The game's port is bound to the Pi itself (`127.0.0.1`), and the tunnel only goes out.
- The game is **public**: anyone who knows the address can play. Players can join the arena, or host their own games (the server allows up to 100 at once).
- The token in `deploy/.env` is the one secret. To rotate it, open the tunnel in Cloudflare, refresh the token, update `.env`, and `docker compose up -d`.
- The server keeps no data on disk. There is nothing to back up beyond this repository and your `.env`.
