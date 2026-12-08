# plan-usage-indicator

Keeps your Claude plan usage on screen the whole time Claude is open.

![The usage row above the prompt: 5h 64% used, resets in 2h 9m; weekly 33% used, resets in 2d 15h; context 36%](screenshot.png)

A single row sits above the prompt showing every rate-limit window your account
reports — the 5-hour window, the Weekly window, and a gateway's spend limit where
there is one — each with the percent used and how long until it resets. The
percent is green up to 50%, yellow from 51% to 80% and red from 81%, so a
window filling up is visible without reading anything.

The 5-hour reset countdown is lilac and the weekly one is light blue, so the
two windows are easy to tell apart at a glance.

The row also shows **this session's context**: `(ctx 42%)`. The percent is how far
the conversation is toward automatic compaction (toward the full window if you
have that off), in the same green, yellow and red. The panel adds the room left,
`compacts in 213k`, with the figure in peach. `details` and
`/plan-usage-indicator refresh` read it again at once. Just after compacting, and
before a session's first reply, it is an estimate counted on your machine (the
panel says `about`).

The row stays on one line. In a narrow window it drops the words `resets in`
first, then the countdowns.

`/plan-usage-indicator` opens a panel with the same figures in full: the window's name, a
bar, the percent, and the reset time both as a countdown and as a wall-clock
time. It also prints them as text, so the figures land in the transcript.

![The details panel: current plan Pro; the 5-hour and weekly limits with bars, reset times and pace; the weekly breakdown; this session's context; Refresh and Compact buttons](screenshot2.png)

The panel also has:

- **Your plan** at the top, such as `Current plan: Pro`.
- **A pace line** under each limit, such as `63% of the week gone: well within
  pace`. It compares what you have used with an even rate over the window; it is
  not a forecast, and it is left out when the reading is over 30 minutes old.
- **Refresh**, which checks for current figures.
- **Compact**, which runs `/compact` on this conversation. It asks for a second
  press first; if Claude is replying, it runs when the reply is done.

While either one runs, both buttons give way to a line counting the time, such as
`Compacting… 12s`.

Under the weekly limit, the panel shows **where it went**: how many points of it
were used by Claude Code, Cowork and chats. A model's own weekly limit is listed
too, for an account that reports one. The breakdown comes from the live check, so
it is not shown with `live_refresh` off unless one was saved earlier that week.

## How the figures stay current

- **After every reply**, Claude Code hands the mod the new figures.
- **Live checks**: the mod asks Anthropic for your current figures when you press
  `details`, run `/plan-usage-indicator` (with or without `refresh`), and every
  15 minutes by default when nothing newer has arrived. This includes your use on
  claude.ai and other computers. A check is not a model request.
- **After compacting**, whether you pressed `Compact`, typed `/compact` or it ran
  by itself, the mod reads the context again and makes a live check, as the
  summary counts against your plan. With `refresh_interval_minutes` at `0` it
  makes no check.
- **Between sessions**: each reading is saved in a local file that your sessions
  share, so they make about one periodic check between them, not one each.

The plan's name is asked for once a session, the first time you open the panel.
It comes from your account's profile, another undocumented address. The line
reads `N/A` when there is no paid plan, the plan is one the mod does not know, or
it could not be asked (no answer, no plan sign-in, or `live_refresh` off). Only
Pro has been tried against a real account.

The live check uses the address Claude's own `/usage` figures come from. It is
not a documented API and could change; if a check fails, the mod keeps showing
the last reading and still updates after replies.

Anthropic limits how often that address can be asked: several checks within
seconds can get the next ones refused for a few minutes. The mod then stops
asking, in every session, for as long as the refusal says, or 5 minutes, and the
panel and `refresh` say when to try again.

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

- **Sends** two kinds of request, both signed with your Claude sign-in:
  `GET https://api.anthropic.com/api/oauth/usage` for the figures and
  `GET https://api.anthropic.com/api/oauth/profile` for the plan's name. Claude
  Code attaches the credential itself; the mod never sees it. No other address is
  contacted and no model is called.
- **Reads** the usage figures Claude Code already has and its own
  `plugin_config.json`. The profile answer also holds your name, email address
  and organization; the mod keeps the plan's name and nothing else.
- **Saves** the latest reading in Claude Code's local plugin store.

Set `"live_refresh": false` and it sends nothing at all.

## Settings

Everything adjustable is in [`plugin_config.json`](plugin_config.json), next to
the mod:

```json
{
  "refresh_interval_minutes": 15,
  "live_refresh": true,
  "visual_properties": {
    "percent":   { "low": "green", "medium": "yellow", "high": "red" },
    "countdown": { "five_hour": "lilac", "seven_day": "sky", "context": "peach" }
  }
}
```

| Setting | What it does | Default |
| --- | --- | --- |
| `refresh_interval_minutes` | how often to refresh: a whole number from 1 to 1440, or `0` for only when you ask | `15` |
| `live_refresh` | `true` asks Anthropic for current figures; `false` sends nothing and relies on replies and your other sessions | `true` |
| `visual_properties.percent.low` | colour of the percent and `%` at 0-50% | `green` |
| `visual_properties.percent.medium` | the percent and `%` at 51-80% | `yellow` |
| `visual_properties.percent.high` | the percent and `%` from 81% | `red` |
| `visual_properties.countdown.five_hour` | the 5-hour reset countdown, e.g. `4h 55m` | `lilac` |
| `visual_properties.countdown.seven_day` | the weekly reset countdown, e.g. `2d 17h` | `sky` |
| `visual_properties.countdown.context` | the tokens left before compaction, e.g. `213k` | `peach` |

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
spectrum, with two neutrals at the end. The six defaults are outlined with a ★.

![The 16 palette colours with their hex codes; the defaults are outlined](palette.svg)

In order: `red`, `orange`, `peach`, `yellow`, `lime`, `green`, `mint`, `cyan`,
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
