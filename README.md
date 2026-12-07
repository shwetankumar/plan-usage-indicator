# <img src="plugins/plan-usage-indicator/.claude-plugin/icon.png" alt="" width="32" align="top"> plan-usage-indicator

This repository holds the **plan-usage-indicator** Claude Code mod that keeps your Claude plan usage on screen: a row above the prompt
with the percent used (green / yellow / red) and the reset countdown for the 5-hour
and weekly windows.

![The usage row above the prompt: 5h 31% used, resets in 3h 53m; weekly 28% used, resets in 2d 16h](plugins/plan-usage-indicator/screenshot.png)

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

The refresh interval and every colour are set in [plugin_config.json](plugins/plan-usage-indicator/plugin_config.json): pick from 16 named colours or use any hex code. See [Settings](plugins/plan-usage-indicator/README.md#settings).

## License

[MIT](LICENSE)
