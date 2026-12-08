# <img src="plugins/plan-usage-indicator/.claude-plugin/icon.png" alt="" width="32" align="top"> plan-usage-indicator

This repository holds the **plan-usage-indicator** Claude Code mod that keeps your Claude plan usage on screen: a row above the prompt
with the percent used (green / yellow / red) and the reset countdown for the 5-hour
and weekly windows, and how full this session's context is.

![The usage row above the prompt: 5h 64% used, resets in 2h 9m; weekly 33% used, resets in 2d 15h; context 36%](plugins/plan-usage-indicator/screenshot.png)

`details` opens a panel with your plan, how your pace compares with an even rate,
where the weekly limit went, and buttons to refresh or compact:

![The details panel: current plan Pro; the 5-hour and weekly limits with bars, reset times and pace; the weekly breakdown; this session's context; Refresh and Compact buttons](plugins/plan-usage-indicator/screenshot2.png)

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

## Release notes

What changed in each version: [release_notes.txt](release_notes.txt).

## License

[MIT](LICENSE)
