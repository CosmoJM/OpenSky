---
title: Welcome
hide_title: true
---
A friendly family wall calendar and home dashboard — the week ahead, shared lists, timers, photos, weather and
smart-home controls on one screen. Run it on a **Raspberry Pi with a touchscreen**, or in **Docker** on any computer
and open it on your tablets and PCs. Free and open source, built on [MagicMirror²](https://magicmirror.builders/).

[Install on a Pi](install.md){: .button } [Install with Docker](docker.md){: .button } [What's new in 3.0](https://github.com/CosmoJM/OpenSky/blob/main/CHANGELOG.md){: .button .ghost }

<!-- VIDEO: the newest video goes here (swap the id in both links: img.youtube.com/vi/<id>/… and watch?v=<id>) -->
**Watch the new video** — OpenSky 2.0: chores, meals, Food and more (YouTube):

[![My Raspberry Pi Family Calendar Does Chores Now - OpenSky 2.0, on YouTube](https://img.youtube.com/vi/uJPZPd_lAq4/maxresdefault.jpg)](https://www.youtube.com/watch?v=uJPZPd_lAq4)

The first video: [I Built My Family's Smart Calendar on a Raspberry Pi](https://www.youtube.com/watch?v=qnbN82BGLP4).

![The Home page: the week ahead, lists and a photo](assets/screenshots/home.jpg)

<div class="shots">
<img src="assets/screenshots/calendar.jpg" alt="Calendar page">
<img src="assets/screenshots/lists.jpg" alt="Lists page">
<img src="assets/screenshots/chores.jpg" alt="Chores page: a column per person with stars and rewards">
<img src="assets/screenshots/meals.jpg" alt="Meals page: the week's meals">
<img src="assets/screenshots/food.jpg" alt="Food page: places to eat nearby">
<img src="assets/screenshots/agenda.jpg" alt="Agenda view of the calendar">
<img src="assets/screenshots/home-dark.jpg" alt="Home in the dark look">
<img src="assets/screenshots/settings.jpg" alt="Settings on the screen">
</div>

## What you get
- **Run it two ways:** on a **Raspberry Pi with a touchscreen**, or in **Docker** on a NAS, home server or PC with **any number of tablets and computers** as screens: iPads, Android and Fire tablets, and Chrome, Edge, Firefox or Safari on a PC. Held sideways or upright, each tablet gets a layout that fits. A **family passcode** keeps it to your home, and each screen keeps its own brightness, evening dim and sleep times.
- **Home:** the week ahead with everyone's events in their colors, weather, trash, recycling and yard-waste days, tonight's dinner, your lists and a photo.
- **Calendar:** month or agenda; tap to see, add, edit or delete events. Past events faded, greyed out or hidden — your pick.
- **People:** a circle for each person at the top — tap one to see just their calendars and lists.
- **Chores:** a column per person with today's chores, stars and a weekly reward.
- **Meals:** plan the week's meals; a saved meal's ingredients go on your grocery list in one tap.
- **Lists:** to-dos and groceries — kept in OpenSky, in Todoist or Home Assistant. Check off with Undo.
- **Food:** places to eat near home — open now, takeout, favorites, "Surprise me".
- **Timer**, word game, holiday & birthday countdown, your team's game day, photos from your phone, a folder, a USB stick or Immich — and a **photo frame** when nobody's using it.
- Works with Google, iCloud, Fastmail and Nextcloud (add and edit events from the screen), Outlook / Microsoft 365 (editing Outlook needs an [advanced setup](outlook-calendar.md)) or any calendar link (view only) — or no account at all.
- **Light or dark** (or automatic at sunset), and in **English, Español, Français, Deutsch or Português (Brasil)**.
- **Your own web pages** as pages — a Home Assistant dashboard, a camera, a school portal — with the on-screen keyboard typing into them.
- **Set up from your phone:** scan the QR code on the screen; people, calendars, lists, photos and passwords in phone-friendly forms.
- **Add-on — Music (on a Pi):** the screen becomes an AirPlay and Spotify speaker, with a Music page ([details](music.md)): `opensky addon music`.

**On an iPad in Docker**, sideways and upright:

<div class="shots tablet">
<img src="assets/screenshots/tablet.jpg" alt="OpenSky in Docker on an iPad held sideways">
<img src="assets/screenshots/tablet-upright.jpg" alt="OpenSky in Docker on an iPad held upright">
</div>

<div class="shots phone">
<img src="assets/screenshots/phone-setup-screen.jpg" alt="Set up from your phone: QR code and pairing code">
<img src="assets/screenshots/phone-setup.jpg" alt="The phone setup page">
</div>

## What's new
- **3.0** — OpenSky in Docker: run it on a NAS, home server or PC and open it on any number of tablets and computers. It has a family passcode, each screen's own brightness and sleep times, layouts for upright tablets, phone setup, photos from a folder and nightly backups, and a Pi's backup moves straight in.
- **2.5.1** — chores every 2, 3 or 4 weeks (every other Saturday, or once every 2 weeks).
- **2.5** — choose the cards on Home's right side: Lists, Photos, today's Chores, a Forecast, Up next or the week's Meals.
- **2.4** — pick your country's public holidays (or paste a holiday calendar link), show them as shaded days, and trash days follow them.
- **2.3** — scrolling works on touchscreens that act as a mouse (sliders worked, lists didn't scroll).
- **2.2** — past events: faded, greyed out (past days too, so today stands out) or hidden.
- **2.1** — recycling and yard waste set like the trash day; glass and cardboard weeks; the keyboard types into web pages.
- **2.0.1** — Food explains in plain words when places can't be loaded, and tries again by itself.
- **2.0** — people, chores, meals, Food, the agenda, the photo frame, the dark look and five languages.

Update a Pi with `opensky update`, or Docker with `docker compose pull && docker compose up -d`. Everything, release by release: [the changelog](https://github.com/CosmoJM/OpenSky/blob/main/CHANGELOG.md).

## Install
Two ways, the same OpenSky.

**On a Raspberry Pi 4/5** with Raspberry Pi OS (64-bit, desktop) and a touchscreen:
```bash
git clone https://github.com/CosmoJM/OpenSky.git ~/OpenSky && cd ~/OpenSky && ./install.sh
```

**In Docker** on a NAS, home server or PC, then open `http://<that computer>:8080` on each tablet:
```bash
docker run -d --name opensky --restart unless-stopped -p 8080:8080 -v "$PWD/opensky-data:/config" ghcr.io/cosmojm/opensky:latest
```

Step by step: [Install on a Pi](install.md) · [Install with Docker](docker.md) (Synology, Unraid, TrueNAS SCALE). Something not working? [Troubleshooting](troubleshooting.md).
