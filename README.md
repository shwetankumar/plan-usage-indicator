# plan-usage-indicator

This repository holds the **plan-usage-indicator** Claude Code mod that keeps your Claude plan usage on screen: a row above the prompt
with the percent used (green / yellow / red) and the reset countdown for the 5-hour
and weekly windows.

## Install

In Claude Code:

```
/plugin marketplace add shwetankumar/plan-usage-indicator
/plugin install plan-usage-indicator@plan-usage-indicator
```

Restart Claude Code. Or, without GitHub: copy `plugins/plan-usage-indicator` to
`~/.claude/skills/plan-usage-indicator/` and restart. The repository, the
plugin and its folder are all named `plan-usage-indicator`, and the slash
command is `/plan-usage-indicator`.

Details, behaviour and caveats: [plugins/plan-usage-indicator/README.md](plugins/plan-usage-indicator/README.md).

Every colour is set in [colors.json](plugins/plan-usage-indicator/colors.json) - pick from 32 named colours or use any hex code. See the [colour list](plugins/plan-usage-indicator/README.md#colours).
