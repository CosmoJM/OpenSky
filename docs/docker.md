# OpenSky in Docker

Run OpenSky on a computer you already have (a NAS, a home server, a mini PC, even a Raspberry Pi) and open it on
**any tablet or computer** in its web browser: an iPad on the kitchen wall, an Android or Fire tablet, the family PC.
Every screen shows the same calendar, lists, chores and meals, and changes show up on all of them at once.

It's the same OpenSky as the [Raspberry Pi install](install.md), with every feature. Only the way you install it is
different. Not sure which to pick?

| | Raspberry Pi | Docker |
|---|---|---|
| You need | a Pi and a touchscreen | a computer that's always on (NAS, server, mini PC) and one or more tablets |
| Screens | the Pi's own screen | as many tablets and computers as you like |
| Install | [install.md](install.md) | this page (about 10 minutes) |

## What you need
- A computer that's always on with **Docker** installed. Most NAS boxes have it as "Container Manager" (Synology),
  "Docker" (Unraid) or "Apps" (TrueNAS). On Windows or a Mac, use Docker Desktop.
- **Tablets or computers** to show it on, on the same network. Browsers that work: Safari on iPad (iPadOS 16.4 or
  newer — every iPad from 2017 on), Chrome on Android tablets, Silk or Fully Kiosk Browser on Amazon Fire tablets, and Chrome, Edge, Firefox
  or Safari on computers.

The image runs on normal PCs (amd64) and on ARM computers like a Raspberry Pi (arm64).

## 1. Start OpenSky
Make a folder for OpenSky, save this as `docker-compose.yml` inside it, and change `PUID` / `PGID` if needed (see
below):

```yaml
services:
  opensky:
    image: ghcr.io/cosmojm/opensky:latest
    container_name: opensky
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - ./opensky-data:/config
    environment:
      PUID: "1000"
      PGID: "1000"
    logging:
      options:
        max-size: "10m"
        max-file: "3"
```

Then, in that folder:

```bash
docker compose up -d
```

`PUID` and `PGID` are the user that owns your settings folder. On most computers the first user is 1000 / 1000; the
`id` command shows yours. On a Synology it's usually `1026` / `100`.

### On Unraid
1. In the **Apps** tab (Community Applications), install the **Docker Compose Manager** plugin.
2. In the **Docker** tab, under Compose, choose **Add New Stack** and name it `opensky`.
3. Click the stack's gear → **Edit Stack** → **Compose File**, paste the file above, and change two things: keep the
   settings in appdata, and use Unraid's usual owner (`nobody` / `users`):
   ```yaml
       volumes:
         - /mnt/user/appdata/opensky:/config
       environment:
         PUID: "99"
         PGID: "100"
   ```
4. **Save**, then **Compose Up**.

### On TrueNAS SCALE
1. Make a dataset for OpenSky's settings, such as `<pool>/apps/opensky`.
2. Go to **Apps → Discover Apps**, open the **⋮** menu at the top right and choose **Install via YAML**.
3. Name it `opensky` and paste the file above, with the settings on that dataset and TrueNAS's apps user
   (`apps`, `568` / `568`):
   ```yaml
       volumes:
         - /mnt/<pool>/apps/opensky:/config
       environment:
         PUID: "568"
         PGID: "568"
   ```
4. **Save.** If the dataset belongs to another user, put that user's numbers in `PUID` / `PGID` instead.

## 2. The first visit
On any tablet or computer, open **`http://<the computer's address>:8080`**. For example, `http://192.168.1.20:8080`
or `http://nas.local:8080`.

The first visit asks three things:
- your **family name** (shown at the top of the screen)
- your **town**, for the weather. It also sets the units, the clock, the first day of the week, public holidays
  and the time zone.
- a **family passcode**

### The family passcode
Anyone on your home network can reach OpenSky's address, so OpenSky asks for a passcode **once on each tablet or
computer**. After that the device remembers it. 4 digits are fine.

You can change it, turn it off, or sign every other screen out in **Settings → Family passcode**, after typing the
current passcode (so a child's tablet can't turn it off). Forgot it? On the computer running OpenSky:

```bash
docker exec -it opensky opensky passcode set
```

If you'd rather choose no passcode (say, OpenSky sits behind your own login), tick "No passcode" on the first visit,
or set `OPENSKY_PASSCODE: "off"` in the compose file.

## 3. Set up your tablets
Open the same address on each tablet and type the passcode once. Then make it feel like a wall calendar:

- **iPad:** in Safari, tap **Share → Add to Home Screen**. Opened from the home screen, OpenSky fills the whole screen.
  In **Settings → Display & Brightness → Auto-Lock**, choose **Never** so it stays on. To keep it on OpenSky, use
  **Guided Access** (Settings → Accessibility → Guided Access).
- **Android tablet:** in Chrome, tap **⋮ → Add to Home screen** (or Install app). To keep the screen on, use
  **Fully Kiosk Browser** (free for the basics) with OpenSky's address as its start page.
- **Amazon Fire tablet:** install **Fully Kiosk Browser** from the Amazon Appstore, set the start URL to OpenSky's
  address, and turn on "Keep screen on".
- **PC or laptop:** open the address in Chrome or Edge and use **Install OpenSky** (the icon in the address bar) for
  a window of its own. Press F11 for full screen.

**Size and direction:** on tablets OpenSky is laid out bigger by itself, so it reads across the room; computers fit
more on the screen. Hold a tablet upright and Home puts the week across the top with the lists and photos below. To
change the size on one screen: Settings → System → **Screen size** (Automatic, Bigger, Fit more).

Each screen has its **own brightness, evening dim, sleep schedule, chime volume, size and name** in Settings, so the
kitchen tablet can dim at 8 pm while the office PC doesn't. Everything else (calendars, lists, chores, meals, pages)
is shared.

**Sound:** a browser only plays sound after the screen has been touched once, so the timer chime works after the
first tap. If you reload a tablet, tap it once.

## 4. Calendars, lists and photos
Open **Settings → Set up from your phone** on any screen and scan the QR code with your phone, like on a Pi. The
phone page is served by OpenSky on the same port (`/setup/`) and only answers while that card is open.

- **Photos:** add them from your phone (Set up from your phone → Photos). They're kept in `opensky-data/photos`. To
  show a folder you already have, such as a photo share on your NAS, add it to the container as `/photos` (read-only
  is fine):
  ```yaml
      volumes:
        - ./opensky-data:/config
        - /volume1/photo/Family:/photos:ro
  ```
- **Web pages** (Home Assistant, cameras…): Settings → Pages → Add a web page. In a browser, a page is shown inside
  OpenSky only if the site allows it. **Home Assistant** doesn't by default: add this to Home Assistant's
  `configuration.yaml` and restart it:
  ```yaml
  http:
    use_x_frame_options: false
  ```
  Sites that never allow it get an **Open in a new tab** button instead.

## Your settings and backups
Everything is in the `opensky-data` folder: `opensky.json` (settings), `secrets.json` (passwords and keys),
your on-screen calendar, lists, chores, meals, photos and each screen's own settings. **Back that folder up.**

For nightly backups, add a folder to the container as `/backups` (on another disk or a NAS share is best) and pick it
in **Settings → Backups**:
```yaml
    volumes:
      - ./opensky-data:/config
      - /mnt/nas/opensky-backups:/backups
```

**Moving from a Raspberry Pi:** on the Pi, open phone setup → Backup → **Download a backup** (turn on "Include
passwords & keys" to bring those too). In Docker, open phone setup → Backup → **Restore** and pick that file. Your
calendars, lists, chores, meals, word-game stats and settings come along. Photos stay on the Pi: copy them into
`opensky-data/photos`.

## Updating
```bash
docker compose pull && docker compose up -d
```
Settings → System shows when a new version is out. Your settings stay in `opensky-data`. Every screen reloads by
itself when OpenSky comes back.

To stay on one version, use a version tag instead of `latest`, such as `ghcr.io/cosmojm/opensky:3.0.0` or `:3.0`.

## Settings for the container

| Setting | What it does |
|---|---|
| `PUID` / `PGID` | The user and group OpenSky runs as, so the files in `opensky-data` are yours. Default 1000 / 1000. |
| `TZ` | The time zone, such as `America/Chicago`. Usually not needed: the town you pick sets it. |
| `OPENSKY_PASSCODE` | The family passcode, set here instead of on the first visit. `off` = no passcode. Screens can't change it then. |
| `OPENSKY_PUBLIC_URL` | Any name you open OpenSky by other than an address (`192.168.1.20`), a one-word name (`nas`) or a home name (`nas.local`, `.lan`, `.home`, `.internal`, `.home.arpa`, Tailscale's `.ts.net`), such as a reverse proxy's `https://opensky.example.com`. Phone setup uses it too. Several can be given, separated by commas. |

Another port? Change the left number in `ports`, such as `"9000:8080"`, then open `http://<address>:9000`.

### Permissions
OpenSky starts as root only to hand the `opensky-data` folder to `PUID:PGID`, then runs as that user. If you run it
as a user yourself instead (compose `user: "1000:1000"`, or `docker run --user`), that user must own the folder:
`sudo chown -R 1000:1000 opensky-data`. If it can't write there, OpenSky stops and says so in `docker logs opensky`.
A read-only container (`read_only: true`) works if `/tmp` is a tmpfs:
```yaml
    read_only: true
    tmpfs:
      - /tmp
```

## Behind a reverse proxy (HTTPS)
OpenSky works behind Nginx Proxy Manager, Traefik, Caddy and others. Point the proxy at port 8080 and turn on
**WebSocket support**, and add the proxy's address to the container as `OPENSKY_PUBLIC_URL` (such as
`https://opensky.example.com`): OpenSky only answers to names it knows, so a web page can't reach it through a name of
its own. The proxy should pass `X-Forwarded-Proto` (most do): OpenSky then marks its cookies "secure".
If you use your proxy's own login, you can set `OPENSKY_PASSCODE: "off"`.

Opened with `https://`, OpenSky can also keep tablets awake on its own (browsers allow that only on secure pages).

## The `opensky` command
Inside the container (`docker exec -it opensky opensky <command>`):

| Command | What it does |
|---|---|
| `opensky check` | are the settings files valid? |
| `opensky restart` | apply settings you changed by hand (every screen comes back by itself) |
| `opensky backup` | a backup now, to the place chosen in Settings |
| `opensky passcode` | set a new family passcode, turn it off, or sign every screen out |

`docker logs opensky` shows what OpenSky is doing.

## Good to know
- **Each screen asks the server for what it shows.** If OpenSky restarts or the Wi-Fi drops, the tablets show a small
  "Reconnecting…" note and come back by themselves.
- **No Pi parts in Docker:** there's no Pi to restart or shut down, so Settings doesn't offer that. Brightness dims
  the picture. In **Fully Kiosk Browser** with its JavaScript interface turned on (Settings → Advanced Web Settings →
  Enable JavaScript Interface), OpenSky sets the tablet's real backlight instead, and turns it right down while the
  screen sleeps. The **Music** page (it
  makes a Pi an AirPlay and Spotify speaker) is part of the Pi version only.
- **Privacy:** your passwords and keys stay in `secrets.json` on the computer running OpenSky, and tablets never get them. The one exception is a web page whose address you keep in `secrets.json`: a tablet has to open that address, so it gets it (after the page's PIN, if it has one).
- **Each tablet shows times by its own clock.** Make sure its time zone is right (Settings → System says when it
  isn't the family's).
- **Cookies:** a tablet is remembered by a cookie. In Private Browsing, or with cookies blocked, it asks for the
  passcode every time.
- Something not right? See [troubleshooting.md](troubleshooting.md#docker).

Thanks to Chris Helming ([@chelming](https://github.com/chelming)), whose Docker work in his fork showed the way.
