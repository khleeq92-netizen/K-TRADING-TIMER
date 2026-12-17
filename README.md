# K Trading Timer

A Chrome extension (Manifest V3) for Forex and XAUUSD (gold) traders. It shows:

- **Market sessions:** Sydney, Tokyo, London and New York, open or closed, with countdowns and progress bars. Also:
  - the **NYSE** trading day, with its opening bell and its first 30 minutes after the open;
  - **session overlaps** (e.g. "London × New York 18:30–22:30 IST", or 17:00–21:00 GST in Dubai);
  - **custom session times**, in local time (follows daylight saving) or pinned to fixed times in your own zone, IST or UTC.
- **Gold candle timer (XAUUSD):** when the M1, M3, M5, M15, H1, H4 and D1 candles close, shown in your own time zone, with live countdowns.
- **Custom alarms:** set with `/timer 15m CPI`, with Chrome notifications, an alert in the extension, and a sound. The toolbar icon counts down the soonest alarm ("57m", "56m", …) by itself, without opening the extension.
- **USD red-folder news (ForexFactory):** this week's USD high-impact events load automatically from ForexFactory's public calendar feed, with a countdown, forecast and previous figures, an alert 15 minutes before (adjustable) and at each release, and a 🔔 button for a one-click reminder.
- **News reminder templates:** NFP, CPI, Core PCE, PPI, Retail Sales, GDP, Unemployment Claims, ADP, ISM, JOLTS, UoM, FOMC decision, press conference and minutes, Fed Chair speeches, or any custom event. Pick the US release date; the usual New York release time is converted to your time zone.

Everything runs in the browser. There is no server of ours, no login and no paid API. The only network request is the ForexFactory weekly calendar file (nfs.faireconomy.media), a plain download every 3 hours; it can be turned off in Settings.
All times are shown in **your computer's own time zone** by default: IST in India, GST in Dubai, GMT/BST in London, and so on. You can pick another zone in Settings. The examples below use IST; in Dubai (UTC+4) every time is 1 h 30 min earlier, e.g. D1 closes at 02:00 GST in winter.

---

## Install (load unpacked)

1. Unzip `k-trading-timer.zip`. You get a folder called `k-trading-timer`.
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `k-trading-timer` folder (the one with `manifest.json` in it).
5. Pin it: click the puzzle-piece icon in the toolbar, then the pin next to **K Trading Timer**.
6. Allow notifications at the operating-system level:
   - **Windows:** Settings → System → Notifications → Google Chrome: On (and turn off Focus Assist / Do Not Disturb).
   - **macOS:** System Settings → Notifications → Google Chrome: Allow, style **Alerts**.
   - Then open the extension's **Settings** and click **Send test notification**.

Requires Chrome 116 or newer. It also works in Edge and Brave, which are built on Chromium, but the sidebar there depends on that browser's support for Chrome's side panel feature.

## Using it

| Where | How |
|---|---|
| Toolbar popup | Click the gold clock icon. All three sections, plus a command bar. |
| Dashboard tab | Popup → ⤢ button, or type `/timer` in the command bar. |
| Dashboard window | Popup → window button: opens the dashboard as its own window. |
| **Sidebar** | Popup → sidebar button (▯▏), or Settings → "Open sidebar". The full timer stays docked on the right of Chrome while you browse your charts; drag its edge to resize. To make the toolbar icon open the sidebar directly, choose Settings → Display → "Clicking the toolbar icon opens: Sidebar". |
| Address bar | Type `kt`, press Space, then a command, e.g. `kt 15m CPI` and press Enter. |
| Settings | Gear icon, or right-click the toolbar icon → Options. |

### Timer commands

| Command | Does |
|---|---|
| `/timer` | Opens the dashboard |
| `/timer 15m CPI` | 15-minute alarm titled "CPI" |
| `/timer 5m News` | 5-minute alarm titled "News" |
| `/timer 1h London Entry` | 1-hour alarm titled "London Entry" |
| `/timer 30s Check Gold` | 30-second alarm |
| `/timer 2h FOMC` | 2-hour alarm |
| `/timer 1h30m NFP` or `/timer 1h 30m NFP` | Combined units |
| `/timer 2d Weekly review` | Days are supported (up to 30 days) |
| `/timer 15 Coffee` | A bare number means minutes |
| `/timer clear` | Deletes every alarm |

Units: `s` seconds, `m` minutes, `h` hours, `d` days. The `/timer` prefix is optional in the command bar.
You can also use the **Custom Alarms** form: type a duration (or click a preset chip) and a title, then **Start timer**.

When an alarm ends you get:

1. A Chrome notification ("Your CPI timer has expired. 15 minutes completed."). Clicking it opens the dashboard.
2. An alert dialog in any open popup or dashboard.
3. A sound, if turned on.
4. The alarm highlighted in red in the list, with a **Dismiss** button.
5. A red "!" badge on the toolbar icon until you dismiss it.

While alarms are running, the toolbar icon shows the time left on the **soonest** one:
- `57m`: minutes, rounded up like a kitchen timer;
- `1:05`: hours and minutes;
- `12h`: hours;
- `2d`: days.

It updates every minute by itself, even with the popup closed. Hover over the icon to see the alarm's name and end time. You can switch it back to a plain alarm count in Settings.

Each alarm has its own ✕ delete button. **Clear all** asks you to click a second time before it deletes. **Clear finished** removes alarms that have already gone off.

## USD red-folder news

- **Source:** `https://nfs.faireconomy.media/ff_calendar_thisweek.json`, the public weekly calendar ForexFactory publishes. Only events with currency **USD** and impact **High** (red folder) are kept; everything else is ignored. The feed has the current week only, so next week's events appear once ForexFactory publishes them (usually over the weekend).
- **Refresh:** at start-up when the copy is over 3 hours old, then every 3 hours (chrome.alarms), and from the Refresh buttons. Requests are at least 5 minutes apart (30 s for a manual refresh). If the feed fails, the last good copy stays and the error is shown.
- **Alerts:** a warning 5, 10, 15 (default), 30 or 60 minutes before and an alert at the release. Releases at the same minute (CPI m/m and Core CPI m/m) share one notification, with forecast and previous. Each alert is recorded before it is shown, so it fires once; one missed while the computer slept is skipped after 2 minutes.
- **Reminders:** 🔔 on a news row, or a template, creates alarms in the Custom Alarms list (one before and one at the release), so they also show on the toolbar countdown and survive restarts.

## Pre-trade checklist

A panel in the popup, sidebar and dashboard for checking a setup before entry. Pick **Buy (demand)** or **Sell (supply)** and the wording mirrors:

1. Price is in a higher-timeframe demand (supply) zone. Zone timeframe: M15, H1, H4, D1 or W1.
2. Price has taken sell-side (buy-side) liquidity: session, previous swing, previous day or previous week.
3. Bullish (bearish) CISD on a lower timeframe: M1, M3, M5 or M15.
4. Ultra-high-volume (UHV) candle in the setup.
5. The UHV candle's low (high) is already swept.
6. A bullish (bearish) candle closed above the UHV candle's high (below its low).

Points 5 and 6 unlock once point 4 is ticked, and unticking 4 clears them. The grade updates as you tick:

| Ticked | Grade |
| --- | --- |
| 5 or 6 | HIGH PROBABILITY (green) |
| 3 or 4 | MEDIUM PROBABILITY (amber) |
| 1 or 2 | LOW PROBABILITY (red) |
| 0 | NO SETUP YET |

**Reset** clears the ticks for the next trade. **Log this setup** saves the time, direction, choices, score, grade and an optional note (newest 50 kept), and **Export CSV** downloads the log. Everything is stored in the browser only.

## How times are calculated

All times are worked out from the current time each second, never by counting down a stored number.
That means the display is correct again immediately after sleep, a suspended tab or a restart.

**Sessions.** These are indicative Forex session hours in each city's own local time, Monday to Friday. They are not stock-exchange opening hours.

| Session | Local hours | In IST (winter, Dec) | In IST (summer, Jul) |
|---|---|---|---|
| Sydney | 08:00–17:00 Australia/Sydney | 02:30–11:30 | 03:30–12:30 |
| Tokyo | 09:00–18:00 Asia/Tokyo | 05:30–14:30 | 05:30–14:30 |
| London | 08:00–17:00 Europe/London | 13:30–22:30 | 12:30–21:30 |
| New York | 08:00–17:00 America/New_York | 18:30–03:30 | 17:30–02:30 |

| NYSE (exchange) | 09:30–16:00 America/New_York | 20:00–02:30 (first 30 min 20:00–20:30) | 19:00–01:30 (first 30 min 19:00–19:30) |

**Overlaps (default hours):**

| Overlap | Winter (IST) | Summer (IST) |
|---|---|---|
| Sydney × Tokyo | 05:30–11:30 | 05:30–12:30 |
| Tokyo × London | 13:30–14:30 | 12:30–14:30 |
| London × New York | 18:30–22:30 | 17:30–21:30 |
| Sydney × New York | 02:30–03:30 | — |

Each overlap shows whether it is active now, plus a countdown to its start or end. The NYSE day falls inside the New York Forex session, so it is not listed as a separate overlap.

**Custom session times:** Settings → Session times. For each session (the NYSE included) you can:
- show or hide it;
- edit its open and close times;
- choose what the times are counted in:
  - **Local time** (default): the centre's own clock, so daylight saving moves the IST times automatically.
  - **Fixed in my time zone**, **Fixed IST** or **Fixed UTC**: the times stay exactly as you enter them all year.

Changing the basis converts the current hours for you; for example, New York 08:00–17:00 local becomes 18:30–03:30 IST in winter. **Default** restores one session, and **Reset session times** restores them all. The NYSE's opening stretch (30 minutes by default) can be set from 1 to 120 minutes.

With the default Local basis, none of the IST times are fixed in the code. Each one is converted through the IANA time-zone database (`Intl.DateTimeFormat`), so daylight-saving changes in Sydney, London and New York take effect automatically.

**XAUUSD candles.**

- **M1, M3, M5, M15, H1:** aligned to UTC. M3 candles close every 3 minutes from 00:00 UTC (…, 17:27, 17:30, 17:33 IST). Because IST is UTC+5:30, H1 candles close at **:30 IST**.
- **H4:** by default, follows the New York 17:00 daily close, which is how **TradingView** and MT4/MT5 brokers draw XAUUSD. In winter it closes at **19:30, 23:30, 03:30, 07:30, 11:30 and 15:30 IST**, and one hour earlier while New York is on daylight time. Settings can switch it to UTC-aligned (01:30, 05:30, 09:30, 13:30, 17:30, 21:30 IST). Installs from before this change switch to the TradingView alignment automatically.
- **D1:** the **New York 17:00** rollover, which is **03:30 IST** in winter and **02:30 IST** while New York is on daylight time. The default is never midnight IST. In Settings you can switch to UTC midnight or to a custom time and time zone.

**Gold market hours.** Standard spot hours: open from **Sunday 18:00 to Friday 17:00 New York time**, with an optional daily break from 17:00 to 18:00 New York time.
- While the market is closed, each candle row is dimmed and counts down to the first close after the market reopens.
- A candle that would run past Friday's close ends at the close.
- Broker holidays, early closes and maintenance can differ. The extension has **no broker connection** and does not claim to.

## Settings

- Display time zone (default: automatic, follows the computer; or pick IST, GST and others), 12- or 24-hour time, dark or light theme.
- Daily candle convention (New York 17:00, UTC 00:00, or custom), H4 alignment (TradingView by default, or UTC), and the daily gold break.
- Desktop notifications on/off, sound on/off, a test notification and a test sound.
- Alert lead time: 1, 2, 5 or 10 minutes.
- Session times (see above), and showing or hiding the overlap list.
- Market session alerts: before each session opens, when it opens and when it closes. For the NYSE there is also an alert when the first 30 minutes after the open are over.
- Overlap alerts: when two sessions start and stop overlapping.
- Toolbar countdown badge on/off.
- Candle closing alerts for each timeframe, each with its own **Warn before close** and **At close** switches. Example: "XAUUSD M15 candle closing in 1 minute.", then "XAUUSD M15 candle closed."
  - Timeframes closing at the same moment are combined into one notification.
  - A warning is not offered when the lead time is as long as the candle (for example M1 with a 1-minute lead).

Everything is saved in `chrome.storage.local` as soon as you change it.

## Architecture

```
k-trading-timer/
├── manifest.json            MV3: storage, alarms, notifications, offscreen, sidePanel; omnibox keyword "kt"
├── background.js            Service worker: the only writer of alarms/alert state; alarm, notification,
│                            omnibox and message handlers; schedules candle/session alerts
├── popup.html/.css/.js      Toolbar popup (compact layout)
├── sidepanel/               Chrome side panel (sidebar): fluid single column, 280 px and up
├── dashboard/               Full dashboard (tab or window), three-column layout
├── settings/                Settings page (options_page)
├── offscreen/               Offscreen document that plays the alarm sound (Web Audio)
├── css/common.css           Shared theme (dark/light)
├── js/
│   ├── timezone.js          IANA conversions, formatting, DST-safe wall-time → UTC
│   ├── sessions.js          Session windows, NYSE first 30 minutes, custom times, overlaps
│   ├── badge.js             Toolbar countdown text
│   ├── market.js            XAUUSD weekly hours and daily break
│   ├── candle-timer.js      Candle boundaries, conventions, market-hours rules
│   ├── events.js            Candle/session alert events, grouping, de-duplication
│   ├── commands.js          "/timer …" parser
│   ├── alarm-manager.js     Custom alarms: storage + chrome.alarms, idempotent firing, recovery
│   ├── notifications.js     Notifications, sound, opening the dashboard
│   ├── checklist.js         Pre-trade checklist: items, probability grade, setup log, CSV
│   ├── settings-store.js    Defaults and persistence
│   ├── sound.js             Synthesised tones (no audio files)
│   └── ui.js                Shared popup/dashboard UI
├── assets/icon16/32/48/128.png
└── tests/
    ├── logic.test.mjs       61 unit tests (node --test)
    └── e2e.mjs              115 checks in real Chromium with the extension loaded (India and Dubai computers)
```

### Manifest V3 limits and how they are handled

| Limit | How it is handled |
|---|---|
| The service worker is suspended after about 30 s idle, so `setInterval` cannot be trusted | Alarms are scheduled with `chrome.alarms` at absolute times. Candle and session alerts use one `chrome.alarms` alarm set for the next event. |
| Chrome may drop `chrome.alarms` on restart | Every time the worker starts it reconciles: alarms that came due while Chrome was closed or asleep fire (marked as late), and lost schedules are recreated. |
| Missed events during sleep | Custom alarms always fire on wake, with a note that they are late. Candle and session alerts more than 2 minutes late are skipped, so waking the computer doesn't bring a flood of stale alerts. |
| Duplicate alerts | Each alert has a key, and the key is saved **before** the notification is shown. Custom alarms only fire if their stored status is still active. Notification ids are fixed, so a repeat replaces rather than stacks. |
| A service worker cannot play audio | An offscreen document (`AUDIO_PLAYBACK`) plays a tone made with Web Audio. |
| Packed (Web Store) extensions: `chrome.alarms` has a 30-second minimum delay | Alarms under 30 s are also backed by a timer inside the worker, which is awake at that moment because the alarm was just created. Unpacked extensions have no minimum. |
| Two pages changing alarms at the same moment | All changes go to the service worker, which applies them one at a time in a queue. |

## Tests

Run with Node 20+ from the project folder:

```bash
node --test tests/logic.test.mjs
```

```bash
node tests/e2e.mjs
```

The end-to-end test needs Playwright with Chromium installed.

### Results of the last run

**Unit tests: 61/61 passed** (run with the computer in UTC and in Dubai). The news tests use `tests/fixtures/ff-calendar-sample.json`, a trimmed copy of the live ForexFactory feed downloaded on 15 Dec 2026, plus malformed entries the parser must drop. Covered:

- **Candle closes:** M1, M3, M5, M15, H1 and H4, and candles that start exactly on a boundary. H4 is checked against the TradingView case reported on 15 Dec: at 18:33:26 IST the next close is 19:30 IST, 56:34 away. The optional UTC alignment and the switch-over of older installs are tested too.
- **D1 New York rollover:** winter and summer, the US spring-forward weekend (8 Mar 2026) and fall-back weekend (1 Nov 2026), and the UTC and custom conventions.
- **Sessions across DST:**
  - London in GMT and BST, including the 29 Mar 2026 change.
  - New York in EST and EDT, including the March weeks when the US has changed and London hasn't.
  - Sydney through its April and October changes.
  - Tokyo all year.
- **Market closures:** weekend closure, Friday's last candles ending at the close, and the daily break (on and off).
- **Midnight boundaries:** IST midnight and UTC midnight.
- **Display:** IST and 12-hour formatting, and DST-gap safety.
- **Other countries:** automatic time zone by default; Dubai (GST) candle closes (H4 18:00, D1 02:00), London × New York overlap 17:00–21:00 GST and alert text; labels for GST, AST, PKT and SGT; the "Fixed in my time zone" session basis.
- **NYSE:** winter and summer times, the first 30 minutes (before, during and after), weekends, and a custom opening-stretch length.
- **Custom times:** New York pinned to fixed IST stays put across US DST, edited hours, hidden sessions, and invalid input rejected.
- **Overlaps:** winter, summer and the March weeks when only the US has changed clocks; overlap and NYSE alerts.
- **Badge text:** 57m, 1:05, 12h and 2d, and when the text next changes.
- **Commands:** the `/timer` parser.
- **Alerts:** grouping and de-duplication, warnings skipped when the lead is too long, and session alert text.

**Browser test, real Chromium, extension loaded: 115/115 checks passed.** Checklist checks tick the real boxes and confirm LOW at 1, MEDIUM at 3 and 4, HIGH at 5 and 6, the locked sweep/close boxes, live sync to the popup, the saved log entry, Sell wording and Reset. News checks serve a ForexFactory-format feed locally (so the test never depends on the network): only USD red-folder events are kept and listed, the 5-minute warning notification fires on time and once, 🔔 creates two reminders, and the NFP template on 8 Jan 2027 sets 18:45 and 19:00 IST. The main run uses a computer set to India time; a second run uses a computer set to Dubai time, with no settings changed, and checks the popup shows 17:03 GST, H4 18:00 GST, D1 02:00 GST, New York 17:00–02:00 GST and the Automatic option in Settings. Covered:

- **Rendering:** the popup and dashboard draw correctly, with no script errors.
- **Alarm management:**
  - `/timer 15m CPI` creates the alarm and schedules a `chrome.alarms` alarm at its exact expiry.
  - The dashboard form creates alarms, and every alarm gets a unique id.
  - ✕ deletes an alarm, and `/timer clear` clears them all.
- **Firing:**
  - A 3-second alarm fired within a few ms of its expiry.
  - It produced a Chrome notification, the alert dialog, the red highlight, the "!" badge and the offscreen sound document.
  - Dismiss clears it, and a repeated alarm event does not notify twice.
- **Settings and candle alerts:**
  - Changes save at once, and the next-alert schedule is set.
  - A live M1 candle-close alert fired on the minute and was recorded once.
  - The test notification is delivered.
- **Toolbar badge:**
  - It shows "57m" for a 57-minute alarm and switches to a sooner alarm.
  - The icon tooltip names the alarm.
  - With every extension page closed, it counted down from 3m to 2m on its own.
- **Session settings:** switching New York to Fixed IST converts its hours, a custom open time updates the dashboard, and Default restores it.
- **NYSE card:** opening-bell countdown and first-30 line, a FIRST 30 badge with the time left during the opening stretch, and "done" after it.
- **Overlaps:** listed with times and countdowns, and shown as active during the London × New York overlap.
- **Sidebar:**
  - The side panel is registered, and the popup's sidebar button really opens it, after which the popup closes.
  - The sidebar shows every section at 360 px and still fits at 300 px with no sideways scrolling.
  - The "icon opens Sidebar" setting switches the toolbar click to the sidebar and back.
- **Restart:** an active alarm survived a Chrome restart with the same expiry and schedule. An alarm that expired while Chrome was closed fired on restart, with its notification and alert.
- **Sleep (simulated):** with the page clock jumped forward by 3 h 7 min, every countdown matched the new time immediately.
- **IST display** at a fixed time (Wed 17:25:28 IST): M1 17:26:00 (00:32), M3 17:27:00 (01:32), M5 17:30:00 (04:32), H1 17:30:00, H4 19:30:00, D1 03:30:00 the next day; London OPEN closing in 5:04:32; New York CLOSED opening in 1:04:32.
- **Weekend view:** GOLD MARKET CLOSED, reopening Mon 04:30 IST; all sessions closed; candle rows dimmed.
- **Light theme and 12-hour format** apply live.

### Not tested automatically

- **What the OS shows:** the tests confirm Chrome *created* each notification. Whether Windows or macOS actually displays it depends on your OS notification settings and focus mode.
- **Sound:** the tests confirm the sound document started. Nobody listened to it.
- **Real sleep:** sleep was simulated by closing Chrome and by jumping the page clock forward. A real laptop lid-close was not tested.
- **Address bar (`kt …`):** it uses the same command handler that was tested, but typing into the address bar was not automated.

## Known limitations

- The toolbar badge counts in whole minutes. Chrome allows a background wake-up only every 30 seconds or so (no limit when loaded unpacked), so seconds would not be reliable. The popup and dashboard show exact seconds.
- NYSE holidays and early closes (e.g. 13:00 on the day after Thanksgiving) are not included.
- Session hours and gold hours are the standard conventions, not live feeds. They do not include holidays (Christmas, New Year, Good Friday, US holidays), early closes or broker maintenance.
- Brokers differ: a few use UTC midnight for D1 or UTC-aligned H4. You can change both in Settings.
- Chrome must be running for notifications to arrive. If Chrome is closed when an alarm is due, it fires the next time Chrome starts, marked as late.
- `chrome.alarms` timing is usually accurate to within about a second, but the operating system can delay it under heavy load or power saving.
- The sound plays through Chrome. If Chrome's sound is muted in the system volume mixer, you won't hear it.
