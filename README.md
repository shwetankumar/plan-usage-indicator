# plan-usage

A Claude Code mod that keeps your Claude plan usage on screen: a row above the prompt
with the percent used (green / yellow / red) and the reset countdown for the 5-hour
and weekly windows.

## Install

In Claude Code:

```
/plugin marketplace add shwetankumar/claude-plan-usage
/plugin install plan-usage@plan-usage
```

Restart Claude Code. Or, without GitHub: copy `plugins/plan-usage` to
`~/.claude/skills/plan-usage/` and restart.

Details, behaviour and caveats: [plugins/plan-usage/README.md](plugins/plan-usage/README.md).

Every colour is set in [colors.json](plugins/plan-usage/colors.json) - pick from 32 named colours or use any hex code. See the [colour list](plugins/plan-usage/README.md#colours).
