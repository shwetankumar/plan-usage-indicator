# plan-usage

A Claude Code mod that keeps your Claude plan usage on screen: a row above the prompt
with the percent used (green / yellow / red) and the reset countdown for the 5-hour
and weekly windows.

## Install

In Claude Code:

```
/plugin marketplace add <your-github-username>/plan-usage
/plugin install plan-usage@plan-usage
```

Restart Claude Code. Or, without GitHub: copy `plugins/plan-usage` to
`~/.claude/skills/plan-usage/` and restart.

Details, behaviour and caveats: [plugins/plan-usage/README.md](plugins/plan-usage/README.md).