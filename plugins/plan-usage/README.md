# plan-usage

Keeps your Claude plan usage on screen the whole time Claude is open.

A single row sits above the prompt showing every rate-limit window your account
reports — the 5-hour window, the Weekly window, and a gateway's spend limit where
there is one — each with the percent used and how long until it resets. The
percent is green up to 50%, yellow from 51% to 80% and red from 81%, so a
window filling up is visible without reading anything.

The 5-hour reset countdown is lilac and the weekly one is light blue, so the
two windows are easy to tell apart at a glance.

`/plan-usage` opens a panel with the same figures in full: the window's name, a
bar, the percent, and the reset time both as a countdown and as a wall-clock
time. It also prints them as text, so the figures land in the transcript.

The numbers come from the engine itself (`$.session.usage()` and the
`session.measure` event), which reads them off the last model response. They
first appear after the session's first response; until then the row shows the
last reading the previous session saw, marked with the time it was taken. An
account billed through the API reports no windows at all, and the panel says
so.

Every 15 minutes, when the reading is older than that, the mod sends a
one-token Haiku request (`$.model.complete`) — the same kind of request the
engine makes itself to read the limits — and takes up whatever the engine then
reports. It touches no conversation and costs next to nothing, but it is a real
request and keeps going for as long as the session is open. Once a minute the
band also re-reads the engine's figures for free, so a change made by any other
means shows within a minute.

The engine reports limits in whole percent points, so a window that has not
moved a point shows the same number after a refresh. A reading older than 30
minutes is drawn dim and marked `(as of HH:MM)`. `/plan-usage` also says when
the last refresh request went out and whether it was answered.

Press `hide` on the row to put it away for the session; `/plan-usage` brings it
back.

## Colours

Every colour the mod draws is set in [`colors.json`](colors.json), next to the
mod:

```json
{
  "percent":   { "low": "green", "medium": "yellow", "high": "red" },
  "countdown": { "five_hour": "lilac", "seven_day": "sky", "spend_limit": "none" }
}
```

| Option | What it colours | Default |
| --- | --- | --- |
| `percent.low` | the percent and `%` at 0-50% | `green` |
| `percent.medium` | the percent and `%` at 51-80% | `yellow` |
| `percent.high` | the percent and `%` from 81% | `red` |
| `countdown.five_hour` | the 5-hour reset countdown, e.g. `4h 55m` | `lilac` |
| `countdown.seven_day` | the weekly reset countdown, e.g. `2d 17h` | `sky` |
| `countdown.spend_limit` | a gateway spend limit's countdown | `none` |

A value is a colour **name** from the list below, or any `#RRGGBB` hex code
of your own. `none` keeps the normal text colour (countdowns only). Names are
not case-sensitive. A value the mod cannot read falls back to its default, and
so does a missing or broken file, so a typo never blanks the row.

Save the file and the row picks the change up within a minute; no restart.

> Installed from a marketplace, the mod lives in Claude Code's plugin cache and
> an update replaces `colors.json`. Keep your own copy of your choices, or edit
> the file again after updating.

### The 32 colours

All are light enough to read on a dark background, spread around the
spectrum, with four neutrals at the end.

![The 32 palette colours](palette.svg)

| Name | Hex | Name | Hex | Name | Hex | Name | Hex |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `red` | `#FF5C5C` | `coral` | `#FF7F66` | `peach` | `#FFB59E` | `orange` | `#FF9A4D` |
| `amber` | `#FFB84D` | `gold` | `#FFD24D` | `yellow` | `#FFEB5C` | `lemon` | `#E4F25C` |
| `lime` | `#BFEF4D` | `chartreuse` | `#96E84D` | `green` | `#4FD96A` | `mint` | `#8CF0B4` |
| `emerald` | `#34D399` | `aquamarine` | `#7FF0D4` | `turquoise` | `#40E0D0` | `cyan` | `#4DD8F0` |
| `sky` | `#6CB4EE` | `azure` | `#5C9DFF` | `blue` | `#6C84FF` | `periwinkle` | `#8C8CFF` |
| `indigo` | `#8F78FF` | `violet` | `#A57CFF` | `purple` | `#BB80F2` | `lilac` | `#C8A2C8` |
| `orchid` | `#E08AEA` | `magenta` | `#FF6EDC` | `pink` | `#FF7DB8` | `rose` | `#FF6B8E` |
| `white` | `#F5F5F5` | `silver` | `#C0C4CC` | `gray` | `#9AA0A6` | `sand` | `#E6D3A3` |

## Install

Needs a Claude Code build with mods (plugin hooks modules) support.

**From GitHub**, in Claude Code, then restart:

```
/plugin marketplace add shwetankumar/claude-plan-usage
/plugin install plan-usage@plan-usage
```

**From a zip or a copy of the folder:** put the folder at
`~/.claude/skills/plan-usage/` (on Windows
`C:\Users\<you>\.claude\skills\plan-usage\`) and restart Claude Code. It
must be named `plan-usage` and hold `.claude-plugin/plugin.json`. The mod is
picked up for every session, with nothing to enable.

Check it with `claude plugin list` or by typing `/plan-usage`. To remove it,
uninstall it (or delete the folder) and restart.
