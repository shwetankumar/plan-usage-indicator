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

The numbers come from the engine itself (`$.session.usage()` and the
`session.measure` event), which reads them off the last model response. They
first appear after the session's first response; until then the row shows the
last reading the previous session saw, marked with the time it was taken. An
account billed through the API reports no windows at all, and the panel says
so.

Every 15 minutes by default (see [Settings](#settings)), when the reading is
older than that, the mod sends a one-token Haiku request (`$.model.complete`) — the same kind of request the
engine makes itself to read the limits — and takes up whatever the engine then
reports. It touches no conversation and costs next to nothing, but it is a real
request and keeps going for as long as the session is open. Once a minute the
band also re-reads the engine's figures for free, so a change made by any other
means shows within a minute.

The engine reports limits in whole percent points, so a window that has not
moved a point shows the same number after a refresh. A reading older than twice
the refresh interval (30 minutes by default) is drawn dim and marked `(as of HH:MM)`. `/plan-usage-indicator` also says when
the last refresh request went out and whether it was answered.

Press `hide` on the row to put it away for the session; `/plan-usage-indicator` brings it
back.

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
| `refresh_interval_minutes` | how often the mod sends its one-token refresh request: a whole number from 1 to 1440, or `0` for none | `15` |
| `visual_properties.percent.low` | colour of the percent and `%` at 0-50% | `green` |
| `visual_properties.percent.medium` | the percent and `%` at 51-80% | `yellow` |
| `visual_properties.percent.high` | the percent and `%` from 81% | `red` |
| `visual_properties.countdown.five_hour` | the 5-hour reset countdown, e.g. `4h 55m` | `lilac` |
| `visual_properties.countdown.seven_day` | the weekly reset countdown, e.g. `2d 17h` | `sky` |

`0` switches the refresh request off for good: the row then updates only when
Claude Code itself reports new figures (after each reply) and through the free
once-a-minute re-read. A reading is drawn dim after twice the interval, and
after 30 minutes when the refresh is off.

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
