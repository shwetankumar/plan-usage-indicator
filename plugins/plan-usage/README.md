# plan-usage

Keeps your Claude plan usage on screen the whole time Claude is open.

A single row sits above the prompt showing every rate-limit window your account
reports — the 5-hour window, the Weekly window, and a gateway's spend limit where
there is one — each with the percent used and how long until it resets. The
percent is green up to 50%, yellow from 51% to 80% and red from 81%, so a
window filling up is visible without reading anything.

The 5-hour reset countdown is lilac and the weekly one is light blue, so the
two windows are easy to tell apart at a glance.

## Install

Needs a Claude Code build with mods (plugin hooks modules) support.

1. Unzip this folder so it lands at `~/.claude/skills/plan-usage/`
   (on Windows: `C:\Users\<you>\.claude\skills\plan-usage\`). The folder
   itself must be named `plan-usage` and contain `.claude-plugin/plugin.json`.
2. Restart Claude Code. The mod is picked up automatically, for every
   session, with nothing to enable.
3. Check it with `claude plugin list` (look for `plan-usage@skills-dir`) or by
   typing `/plan-usage`.

To remove it, delete that folder and restart.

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
