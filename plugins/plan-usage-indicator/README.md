# plan-usage-indicator

Keeps your Claude plan usage on screen the whole time Claude is open.

![The usage row above the prompt: 5h 31% used, resets in 3h 53m; weekly 28% used, resets in 2d 16h](screenshot.png)

A single row sits above the prompt showing every rate-limit window your account
reports — the 5-hour window, the Weekly window, and a gateway's spend limit where
there is one — each with the percent used and how long until it resets. The
percent is green up to 50%, yellow from 51% to 80% and red from 81%, so a
window filling up is visible without reading anything.

The 5-hour reset countdown is lilac and the weekly one is light blue, so the
two windows are easy to tell apart at a glance.

`/plan-usage-indicator` opens a panel with the same figures in full: the window's name, a
bar, the percent, and the reset time both as a countdown and as a wall-clock
time. It also prints them as text, so the figures land in the transcript.

## How the figures stay current

The numbers come from Claude Code itself (the `session.measure` event), which
reads them off model responses. **A session learns new figures only when it gets
a reply.** The mod cannot ask for them on its own, and it makes no requests of
its own.

What it does instead is share them. After each reply a session saves its reading
in a small file that all your sessions on this machine use, so an idle session
can pick up what a busy one saw:

- automatically, every 15 minutes by default (see [Settings](#settings));
- at once, when you press `details` on the row or run
  `/plan-usage-indicator` (with or without `refresh`);
- when a new session starts, so its row is not blank.

Use on claude.ai, in another app or on another computer is not seen this way. It
shows after the next reply in any Claude Code session here.

A reading older than 30 minutes is drawn dim and marked `(as of HH:MM)`. Limits
are reported in whole percent points, so a little use may not move the number.
An account billed through the API reports no limits at all, and the panel says
so.

Press `hide` on the row to put it away for the session; `/plan-usage-indicator` brings it
back.

## Requirements

Claude Code 2.1.287 or later in the terminal, 2.1.286 or later in the desktop
app's Code tab, or the VS Code extension 2.1.299 or later, signed in with a
Claude plan.

## What it reads and sends

It sends nothing: no network requests, no model requests, and it never touches
your sign-in credentials. It reads the usage figures Claude Code already has and
its own `plugin_config.json`, and it saves the latest reading in Claude Code's
local plugin store.

## Settings

Everything adjustable is in [`plugin_config.json`](plugin_config.json), next to
the mod:

```json
{
  "refresh_interval_minutes": 15,
  "visual_properties": {
    "percent":   { "low": "green", "medium": "yellow", "high": "red" },
    "countdown": { "five_hour": "lilac", "seven_day": "sky" }
  }
}
```

| Setting | What it does | Default |
| --- | --- | --- |
| `refresh_interval_minutes` | how often to pick up a newer reading saved by another session: a whole number from 1 to 1440, or `0` for only when you ask | `15` |
| `visual_properties.percent.low` | colour of the percent and `%` at 0-50% | `green` |
| `visual_properties.percent.medium` | the percent and `%` at 51-80% | `yellow` |
| `visual_properties.percent.high` | the percent and `%` from 81% | `red` |
| `visual_properties.countdown.five_hour` | the 5-hour reset countdown, e.g. `4h 55m` | `lilac` |
| `visual_properties.countdown.seven_day` | the weekly reset countdown, e.g. `2d 17h` | `sky` |

Looking costs nothing (it reads a local file), so set `1` if you often work in
several sessions at once and want them to agree sooner.

A colour is a **name** from the list below, or any `#RRGGBB` hex code of your
own. `none` keeps the normal text colour (countdowns only). Names are not
case-sensitive. A value the mod cannot read, including a name that is not in the
list, falls back to its default, and so does a missing or broken file, so a typo
never blanks the row.

Save the file and the mod picks the change up within a minute; no restart.

> Installed from a marketplace, the mod lives in Claude Code's plugin cache and
> an update replaces `plugin_config.json`. Keep your own copy of your choices,
> or edit the file again after updating.

### The 16 colours

All are light enough to read on a dark background and spread around the
spectrum, with two neutrals at the end. The five defaults are outlined with a ★.

![The 16 palette colours with their hex codes; the defaults are outlined](palette.svg)

In order: `red`, `orange`, `gold`, `yellow`, `lime`, `green`, `mint`, `cyan`,
`sky`, `blue`, `violet`, `lilac`, `magenta`, `pink`, `white`, `gray`.

## Install

Needs a Claude Code build with mods (plugin hooks modules) support.

**From GitHub**, in Claude Code, then restart:

```
/plugin marketplace add shwetankumar/plan-usage-indicator
/plugin install plan-usage-indicator@plan-usage-indicator
```

**From a zip or a copy of the folder:** put the folder at
`~/.claude/skills/plan-usage-indicator/` (on Windows
`C:\Users\<you>\.claude\skills\plan-usage-indicator\`) and restart Claude Code. It
must be named `plan-usage-indicator` and hold `.claude-plugin/plugin.json`. The mod is
picked up for every session, with nothing to enable.

Check it with `claude plugin list` or by typing `/plan-usage-indicator`. To remove it,
uninstall it (or delete the folder) and restart.

## License

[MIT](LICENSE)
