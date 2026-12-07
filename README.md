# claude-plan-usage

This repository holds **plan-usage**, a Claude Code mod that keeps your Claude plan usage on screen: a row above the prompt
with the percent used (green / yellow / red) and the reset countdown for the 5-hour
and weekly windows.

## Install

In Claude Code:

```
/plugin marketplace add shwetankumar/claude-plan-usage
/plugin install plan-usage@plan-usage
```

Restart Claude Code. Or, without GitHub: copy `plugins/plan-usage` to
`~/.claude/skills/plan-usage/` and restart. The repository is
`claude-plan-usage`; the mod and its `/plan-usage` command keep the name
`plan-usage`.

Details, behaviour and caveats: [plugins/plan-usage/README.md](plugins/plan-usage/README.md).

Every colour is set in [colors.json](plugins/plan-usage/colors.json) - pick from 32 named colours or use any hex code. See the [colour list](plugins/plan-usage/README.md#colours).
