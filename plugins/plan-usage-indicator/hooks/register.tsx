import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type {
  Breakdown,
  Colors,
  ContextReading,
  UsageReading,
  UsageWindow,
  Working,
} from '../types'

const PANE = 'plan-usage-indicator'
/** The newest reading any session on this machine has saved. */
const STORE_KEY = 'last-reading'
/** The newest weekly breakdown any session has fetched. */
const BREAKDOWN_KEY = 'last-breakdown'
/** Until when the usage address asked not to be called, shared by every session. */
const LIMIT_KEY = 'limited-until'
/** The pause after a refusal that names none; one has lasted between 3 and 8 minutes. */
const LIMIT_PAUSE_MS = 5 * 60_000
const CONFIG_FILE = 'plugin_config.json'
const DEFAULT_REFRESH_MINUTES = 15
const MAX_REFRESH_MINUTES = 24 * 60
/** Where Claude's own `/usage` reads the account's windows; not a documented API. */
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
/** The account's profile, read for the plan's name alone; not a documented API either. */
const PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile'
/** The plans the pane can name, by the profile's `organization_type`. */
const PLAN_NAMES: Readonly<Record<string, string>> = {
  claude_pro: 'Pro',
  claude_max: 'Max',
  claude_team: 'Team',
  claude_enterprise: 'Enterprise',
}
/** Shown for no plan, one with no name here, or one not learned. */
const NO_PLAN = 'N/A'
const LIVE_KINDS = ['five_hour', 'seven_day'] as const
/** Models that can have a weekly limit of their own, by the answer's field. */
const MODEL_LIMITS = { seven_day_opus: 'Opus limit', seven_day_sonnet: 'Sonnet limit' } as const

/** How long after a compaction its smaller context can be read. */
const COMPACT_SETTLE_MS = 1000

/** The share of the row's width left clear before its buttons. */
const BUTTON_GAP = 0.05

/** A reading older than this is drawn dim: the account may have moved on. */
const STALE_MS = 30 * 60 * 1000

// Change the tag when a reading's fields change: it declines what an earlier
// version stored, which outlives a reload.
const reading = atom(
  { plugin: 'plan-usage-indicator', key: 'reading' } as const,
  null,
  { shape: 'reading-1' },
)
const breakdown = atom(
  { plugin: 'plan-usage-indicator', key: 'breakdown' } as const,
  null,
  { shape: 'breakdown-1' },
)
/** When live checks may resume, in `$.clock.now()` milliseconds; 0 if never paused. */
const limitedUntil = atom(
  { plugin: 'plan-usage-indicator', key: 'limitedUntil' } as const,
  0,
)
/** The plan's name, asked for once a session; null until then. */
const plan = atom(
  { plugin: 'plan-usage-indicator', key: 'plan' } as const,
  null,
  { shape: 'plan-1' },
)
/** This session's own; never shared. */
const context = atom(
  { plugin: 'plan-usage-indicator', key: 'context' } as const,
  null,
  { shape: 'context-2' },
)
/** Set by the first press of Compact; the second one compacts. */
const isCompactArmed = atom(
  { plugin: 'plan-usage-indicator', key: 'isCompactArmed' } as const,
  false,
)
const working = atom(
  { plugin: 'plan-usage-indicator', key: 'working' } as const,
  null,
  { shape: 'working-1' },
)
/** Set at once on a press, so a second one landing before the redraw is ignored. */
let isWorking = false
/** An action silent this long is given up on, so the buttons cannot stay away. */
const GIVE_UP_MS = 10 * 60_000
/** Bumped on a timer so the "resets in ..." countdowns stay honest. */
const tick = atom({ plugin: 'plan-usage-indicator', key: 'tick' } as const, 0)
const isHidden = atom({ plugin: 'plan-usage-indicator', key: 'isHidden' } as const, false)
/** How often, in minutes, to look for a newer saved reading; 0 means only when asked. */
const refreshMinutes = atom(
  { plugin: 'plan-usage-indicator', key: 'refreshMinutes' } as const,
  DEFAULT_REFRESH_MINUTES,
)

/** Whether the mod may ask Anthropic for current figures (`live_refresh`). */
const isLive = atom({ plugin: 'plan-usage-indicator', key: 'isLive' } as const, true)

/**
 * The 16 colours plugin_config.json may name, around the spectrum and all light enough
 * to read on a dark background. Keep this list and the README's table the same.
 */
const PALETTE: Readonly<Record<string, string>> = {
  red: '#FF5C5C',
  orange: '#FF9A4D',
  peach: '#FFB38A',
  yellow: '#FFEB5C',
  lime: '#BFEF4D',
  green: '#4FD96A',
  mint: '#8CF0B4',
  cyan: '#4DD8F0',
  sky: '#6CB4EE',
  blue: '#6C84FF',
  violet: '#A57CFF',
  lilac: '#C8A2C8',
  magenta: '#FF6EDC',
  pink: '#FF7DB8',
  white: '#F5F5F5',
  gray: '#9AA0A6',
}

/** What plugin_config.json holds when it is missing or a value in it cannot be read. */
const DEFAULT_CHOICES = {
  percent: { low: 'green', medium: 'yellow', high: 'red' },
  countdown: { five_hour: 'lilac', seven_day: 'sky', context: 'peach' },
} as const

/** A palette name or `#RRGGBB` as a `#RRGGBB`; undefined for anything else. */
function toHex(choice: unknown): string | undefined {
  if (typeof choice !== 'string') return undefined

  const text = choice.trim()
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toUpperCase()

  return PALETTE[text.toLowerCase()]
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** The config's `visual_properties` as the colours in use: each bad or missing value keeps its default. */
function resolveColors(raw: unknown): Colors {
  const file = asRecord(raw)
  const percent = asRecord(file['percent'])
  const countdown = asRecord(file['countdown'])
  const pick = (value: unknown, fallback: string): string =>
    toHex(value) ?? (toHex(fallback) as string)

  const countdownColors: Record<string, string> = {}
  const kinds = new Set([...Object.keys(DEFAULT_CHOICES.countdown), ...Object.keys(countdown)])
  for (const kind of kinds) {
    const chosen = countdown[kind]
    const fallback = (DEFAULT_CHOICES.countdown as Record<string, string | undefined>)[kind]
    // "none" keeps the normal text colour; so does an unreadable value for a kind with no default.
    const hex =
      typeof chosen === 'string' && chosen.trim().toLowerCase() === 'none'
        ? undefined
        : (toHex(chosen) ?? (fallback === undefined ? undefined : toHex(fallback)))
    if (hex !== undefined) countdownColors[kind] = hex
  }

  return {
    percent: {
      low: pick(percent['low'], DEFAULT_CHOICES.percent.low),
      medium: pick(percent['medium'], DEFAULT_CHOICES.percent.medium),
      high: pick(percent['high'], DEFAULT_CHOICES.percent.high),
    },
    countdown: countdownColors,
  }
}

const DEFAULT_COLORS: Colors = resolveColors({})
const colors = atom({ plugin: 'plan-usage-indicator', key: 'colors' } as const, DEFAULT_COLORS)

let shareTimer: { cancel: () => void } | undefined
let armedMinutes: number | undefined

/** (Re)starts the periodic refresh; 0 leaves it off. */
function arm($: EngineInterface, minutes: number): void {
  shareTimer?.cancel()
  shareTimer = undefined
  armedMinutes = minutes
  if (minutes > 0) {
    shareTimer = $.clock.every(minutes * 60_000, () => {
      void refreshIfDue($, minutes)
    })
  }
}

/** Re-reads the config and, when the refresh period changed, restarts the timer. */
async function applyConfig($: EngineInterface): Promise<void> {
  const minutes = await loadConfig($)
  if (minutes !== armedMinutes) arm($, minutes)
}

/**
 * `refresh_interval_minutes`: a whole number of minutes from 1 to 1440, or 0 to
 * look only when asked. Anything else keeps the default.
 */
function resolveRefreshMinutes(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_REFRESH_MINUTES
  if (raw === 0) return 0
  if (raw < 1 || raw > MAX_REFRESH_MINUTES) return DEFAULT_REFRESH_MINUTES

  return Math.round(raw)
}

/**
 * Reads plugin_config.json beside the mod into the state the drawing reads. A
 * missing or broken file leaves the defaults. Resolves the refresh period.
 */
async function loadConfig($: EngineInterface): Promise<number> {
  let file: Record<string, unknown> = {}
  try {
    file = asRecord(JSON.parse(await $.fs.read(`${$.plugin.root}/${CONFIG_FILE}`)))
  } catch {
    // no file, or not JSON: the defaults stand
  }

  const nextColors = resolveColors(file['visual_properties'])
  const nextMinutes = resolveRefreshMinutes(file['refresh_interval_minutes'])

  if (JSON.stringify(await read($, colors)) !== JSON.stringify(nextColors)) {
    await update($, colors, () => nextColors)
  }
  if ((await read($, refreshMinutes)) !== nextMinutes) {
    await update($, refreshMinutes, () => nextMinutes)
  }
  // Only a plain `false` turns the requests off.
  const nextLive = file['live_refresh'] !== false
  if ((await read($, isLive)) !== nextLive) {
    await update($, isLive, () => nextLive)
  }

  return nextMinutes
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function shortLabel(kind: string): string {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return 'wk'
  if (kind === 'spend_limit') return 'spend'

  return kind.replace(/_/g, ' ')
}

function longLabel(kind: string): string {
  if (kind === 'five_hour') return '5-hour limit'
  if (kind === 'seven_day') return 'Weekly limit'
  if (kind === 'spend_limit') return 'Spend limit'

  return kind.replace(/_/g, ' ')
}

function percentText(percentUsed: number): string {
  const rounded = Math.round(percentUsed * 10) / 10

  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`
}

/** Low up to 50%, medium 51-80%, high from 81%, judged on the whole percent shown. */
function levelColor(percentUsed: number, palette: Colors): string {
  const whole = Math.round(percentUsed)
  if (whole >= 81) return palette.percent.high
  if (whole >= 51) return palette.percent.medium

  return palette.percent.low
}

/** `2h 14m`, `3d 4h`, `6m`. */
function howLong(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes % 60
  if (hours < 24) {
    return restMinutes === 0 ? `${hours}h` : `${hours}h ${restMinutes}m`
  }

  const days = Math.floor(hours / 24)
  const restHours = hours % 24

  return restHours === 0 ? `${days}d` : `${days}d ${restHours}h`
}

/** `14:20`, or `Mon 09:00` when it is not today. */
function wallClock(at: number, now: number): string {
  const when = new Date(at)
  const today = new Date(now)
  const hh = String(when.getHours()).padStart(2, '0')
  const mm = String(when.getMinutes()).padStart(2, '0')
  const isToday =
    when.getFullYear() === today.getFullYear() &&
    when.getMonth() === today.getMonth() &&
    when.getDate() === today.getDate()

  return isToday ? `${hh}:${mm}` : `${DAYS[when.getDay()] ?? ''} ${hh}:${mm}`
}

function resetAt(window: UsageWindow): number | null {
  if (window.resetsAt === undefined) return null
  const at = Date.parse(window.resetsAt)

  // To the nearest minute: the live answer can give 21:59:59.9 for 22:00.
  return Number.isFinite(at) ? Math.round(at / 60_000) * 60_000 : null
}

/** A reset line in three runs; `span` is the countdown, drawn in its own colour. */
type ResetText = { lead: string; span: string; tail: string }

/** The countdown's colour for a window kind; none keeps the normal text colour. */
function countdownColor(kind: string, palette: Colors): string | undefined {
  return palette.countdown[kind]
}

function resetParts(window: UsageWindow, now: number, isLong: boolean): ResetText {
  const at = resetAt(window)
  if (at === null) {
    return { lead: isLong ? 'reset time not reported' : 'reset unknown', span: '', tail: '' }
  }

  const left = at - now
  if (left <= 0) return { lead: 'resets now', span: '', tail: '' }

  return {
    lead: 'resets in ',
    span: howLong(left),
    tail: isLong ? `, at ${wallClock(at, now)}` : '',
  }
}

function joined(parts: ResetText): string {
  return `${parts.lead}${parts.span}${parts.tail}`
}

/** `resets in 2h 14m` for the band. */
function shortReset(window: UsageWindow, now: number): string {
  return joined(resetParts(window, now, false))
}

/** `resets in 2h 14m, at 14:20` for the pane. */
function longReset(window: UsageWindow, now: number): string {
  return joined(resetParts(window, now, true))
}

/** Most-used first, so the window that will bite is read first. */
function byUrgency(windows: UsageWindow[]): UsageWindow[] {
  return [...windows].sort((a, b) => b.percentUsed - a.percentUsed)
}

/** `842`, `95k`, `1.2M`. */
function tokenText(tokens: number): string {
  if (tokens < 1000) return `${tokens}`
  if (tokens < 999_500) return `${Math.round(tokens / 1000)}k`

  return `${(tokens / 1_000_000).toFixed(1)}M`
}

/** The context as shown: percent of the way, and the room left in three runs. */
function contextParts(value: ContextReading): { percent: number } & ResetText {
  const percent = Math.min(100, Math.round((value.tokens / value.limit) * 100))
  const room = tokenText(Math.max(0, value.limit - value.tokens))

  return value.isAutoCompact
    ? { percent, lead: 'compacts in ', span: room, tail: '' }
    : { percent, lead: '', span: room, tail: ' free' }
}

function contextLine(value: ContextReading | null): string {
  if (value === null) return `This session's context: shows after its next reply.
`
  const parts = contextParts(value)

  return `This session's context: ${percentText(parts.percent)}, ${joined(parts)}
`
}

/** How long each window lasts, and what the pace line calls it. */
const SPANS: Readonly<Record<string, { ms: number; name: string }>> = {
  five_hour: { ms: 5 * 60 * 60_000, name: 'the 5 hours' },
  seven_day: { ms: 7 * 24 * 60 * 60_000, name: 'the week' },
}

type Pace = { gone: number; name: string; verdict: string; level: keyof Colors['percent'] }

/**
 * The share used set against the share of the window gone by: a comparison with
 * an even rate, not a forecast. None without a known length and reset.
 */
function paceOf(window: UsageWindow, now: number): Pace | null {
  const span = SPANS[window.kind]
  const at = resetAt(window)
  if (span === undefined || at === null || at <= now) return null

  const gone = Math.max(0, Math.min(100, Math.round((1 - (at - now) / span.ms) * 100)))
  const ahead = window.percentUsed - gone
  const [verdict, level]: [string, Pace['level']] =
    window.percentUsed >= 100
      ? ['limit reached', 'high']
      : ahead > 10
        ? ['well ahead of pace', 'high']
        : ahead > 0
          ? ['slightly ahead of pace', 'medium']
          : ahead > -10
            ? ['within pace', 'low']
            : ['well within pace', 'low']

  return { gone, name: span.name, verdict, level }
}

/** `7s`, `1m 05s`. */
function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))

  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}

/** The breakdown to show: none once its week is over or when it holds nothing. */
function currentWeek(value: Breakdown | null, now: number): Breakdown | null {
  if (value === null || value.rows.length + value.models.length === 0) return null
  if (value.endsAt !== undefined && Date.parse(value.endsAt) <= now) return null

  return value
}

/** The breakdown as label and percent, in the order shown. */
function breakdownLines(value: Breakdown): [string, string][] {
  return [
    ...value.rows.map((row): [string, string] => [row.label, percentText(row.percent)]),
    ...value.models.map((model): [string, string] => [model.label, percentText(model.percentUsed)]),
  ]
}

function summaryText(value: UsageReading | null, week: Breakdown | null, now: number): string {
  if (value === null || value.windows.length === 0) {
    return 'No plan usage reported yet. Claude Code reads the windows off a model response, so the first one of this session fills it in. An account billed by the API reports none at all.'
  }

  const lines = byUrgency(value.windows).map(
    window =>
      `${longLabel(window.kind)}: ${percentText(window.percentUsed)} used, ${longReset(window, now)}`,
  )
  const age = now - value.at
  const split = currentWeek(week, now)

  return [
    ...lines,
    ...(split === null
      ? []
      : [
          `Weekly breakdown: ${breakdownLines(split)
            .map(([label, percent]) => `${label} ${percent}`)
            .join(', ')}`,
        ]),
    age > 60_000
      ? `(as of ${wallClock(value.at, now)}, ${howLong(age)} ago)`
      : '(just measured)',
  ].join('\n')
}

export const register: Register = on => {
  let timer: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'plan-usage-indicator',
      description: "Show how much of your Claude plan's limits you have used",
      argumentHint: '[refresh]',
    })

    // A reload mid-action loses the action; its buttons must come back.
    isWorking = false
    await update($, working, () => null)

    // Seed from the newest saved reading, which every session writes after its
    // replies; this session's own figures only stand in when nothing is saved,
    // as they may be older than what another session saw since.
    await takeShared($)
    const minutes = await loadConfig($)
    // Judged before the stand-in below, which would look freshly measured.
    const isOld = minutes > 0 && (await isDue($, minutes))
    if ((await read($, reading)) === null) {
      const live = await $.session.usage()
      if (live.rateLimits.length > 0) {
        await keep($, live.rateLimits, await $.clock.now())
      }
    }

    await readContext($)
    arm($, minutes)
    // Not awaited: the session does not wait on the network to start.
    if (isOld) void fetchLive($)

    timer?.cancel()
    timer = $.clock.every(60_000, () => {
      void update($, tick, n => (n ?? 0) + 1)
      // A first press of Compact left alone lapses.
      void update($, isCompactArmed, () => false)
      // A saved edit to the config shows within a minute, a new period included.
      void applyConfig($)
      // Catches what no reply announces, a /clear among them.
      void readContext($)
    })

    return next(e)
  })

  // The engine pushes a measurement after every turn and whenever a window
  // moves a whole point: no polling.
  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length > 0) {
      await keep($, e.rateLimits, await $.clock.now())
    }
    await readContext($)

    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    // Nothing changed for this conversation when it was blocked, only prepared
    // ahead, or a subagent's own.
    if (result.skip !== undefined || e.trigger === 'precompute' || e.agentId !== undefined) {
      return result
    }
    // The engine takes up the new conversation only after this hook returns, so
    // a reading here would be the old one.
    $.clock.after(COMPACT_SETTLE_MS, () => {
      // The row's figures must never get in a compaction's way.
      void refreshAfterCompact($).catch(() => {})
    })

    return result
  })

  on('command.run', { command: 'plan-usage-indicator' }, async ($, e) => {
    await update($, isHidden, () => false)
    if (e.args.trim().toLowerCase() === 'refresh') {
      return { text: await refreshNow($) }
    }

    await openDetails($)

    const now = await $.clock.now()
    const minutes = await read($, refreshMinutes)
    const source = (await read($, isLive))
      ? 'from Anthropic or your other sessions'
      : 'from readings your sessions save'
    const how =
      minutes === 0
        ? 'Automatic refresh: off.'
        : `Automatic refresh: every ${minutes} min, ${source}.`

    const planName = (await read($, plan)) ?? NO_PLAN

    return {
      text: `Current plan: ${planName}
${summaryText(await read($, reading), await read($, breakdown), now)}
${contextLine(await read($, context))}${how} "/plan-usage-indicator refresh" checks now.`,
    }
  })

  // The always-on line, one row above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const value = await read($, reading)
    void (await read($, tick))
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    const palette = await read($, colors)
    const room = e.props.bodyColumns
    const filled = await read($, context)
    const ctx = filled === null ? null : contextParts(filled)
    // The row carries the percent alone; the room left is in the pane.
    const contextText = ctx !== null && (
      <Text key="context" tabular>
        (ctx{' '}
        <Text color={levelColor(ctx.percent, palette)}>{percentText(ctx.percent)}</Text>)
      </Text>
    )

    if (value === null || value.windows.length === 0) {
      return (
        <Box gap={1}>
          <Text dimColor>Plan usage: waiting for the first reading</Text>
          {contextText}
        </Box>
      )
    }

    const windows = byUrgency(value.windows)
    const isStale = now - value.at > STALE_MS
    // One line, always. As it narrows, "resets in" goes first, then the
    // countdowns, rather than letting the row wrap or truncate.
    const width = (reset: (window: UsageWindow) => string) =>
      windows
        .map(w => `${shortLabel(w.kind)} ${percentText(w.percentUsed)} · ${reset(w)}`)
        .join('   ').length +
      (ctx === null ? 0 : `   (ctx ${ctx.percent}%)`.length) +
      22
    const bare = (w: UsageWindow) => {
      const parts = resetParts(w, now, false)
      return parts.span || parts.lead
    }
    const hasLead = width(w => shortReset(w, now)) <= room
    const hasSpan = hasLead || width(bare) <= room
    // The buttons stand apart from the figures by 5% of the row, but only out of
    // room to spare: the gap never costs a countdown.
    const used =
      width(hasLead ? w => shortReset(w, now) : hasSpan ? bare : () => '') +
      (isStale ? ' (as of 00:00)'.length : 0)
    const apart = Math.max(0, Math.min(Math.round(room * BUTTON_GAP) - 1, room - used))

    return (
      <Box key="plan-usage-indicator-band" gap={1}>
        <Text dimColor>Plan</Text>
        {windows.map(window => {
          const reset = resetParts(window, now, false)

          return (
            <Text key={window.kind} dimColor={isStale} tabular>
              {shortLabel(window.kind)}{' '}
              <Text color={isStale ? undefined : levelColor(window.percentUsed, palette)}>
                {percentText(window.percentUsed)}
              </Text>
              {hasSpan && ` · ${hasLead || reset.span === '' ? reset.lead : ''}`}
              {hasSpan && reset.span !== '' && (
                <Text color={isStale ? undefined : countdownColor(window.kind, palette)}>
                  {reset.span}
                </Text>
              )}
            </Text>
          )
        })}
        {isStale && <Text dimColor>(as of {wallClock(value.at, now)})</Text>}
        {contextText}
        <Box key="buttons" gap={1} marginLeft={apart}>
          <Button
            key="details"
            plain
            label="details"
            onPress={() => void openDetails($)}
          />
          <Button
            key="hide"
            plain
            label="hide"
            onPress={() => void update($, isHidden, () => true)}
          />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const value = await read($, reading)
    void (await read($, tick))
    const now = await $.clock.now()
    const palette = await read($, colors)
    const planName = (await read($, plan)) ?? NO_PLAN
    const planLine = (
      <Text key="plan" weight="medium">
        Current plan: {planName}
      </Text>
    )

    if (value === null || value.windows.length === 0) {
      return (
        <Box flexDirection="column">
          {planLine}
          <Text dimColor>No plan limits reported yet.</Text>
          <Text dimColor>
            They arrive with a live check or the first reply, and an account
            billed by the API reports none.
          </Text>
        </Box>
      )
    }

    const windows = byUrgency(value.windows)
    const week = currentWeek(await read($, breakdown), now)
    const full = await read($, context)
    const isArmed = await read($, isCompactArmed)
    const doing = await read($, working)
    const paused = await read($, limitedUntil)
    const isGlance = e.props.placement === 'widget'
    const barWidth = Math.max(8, Math.min(28, e.props.bodyColumns - 24))

    return (
      <Box flexDirection="column" gap={isGlance ? 0 : 1}>
        {!isGlance && planLine}
        {windows.map(window => {
          const color = levelColor(window.percentUsed, palette)
          const reset = resetParts(window, now, true)
          // An old percent against today's clock would mislead.
          const pace = isGlance || now - value.at > STALE_MS ? null : paceOf(window, now)
          const filled = Math.max(
            window.percentUsed > 0 ? 1 : 0,
            Math.min(barWidth, Math.round((window.percentUsed / 100) * barWidth)),
          )

          return (
            <Box key={window.kind} flexDirection="column">
              <Box gap={1}>
                <Text weight="medium">{longLabel(window.kind)}</Text>
                <Text color={color} tabular weight="semibold">
                  {percentText(window.percentUsed)}
                </Text>
              </Box>
              <Box width={barWidth} height={1}>
                {filled > 0 && (
                  <Box width={filled} height={1} backgroundColor={color} />
                )}
                {filled < barWidth && (
                  <Box flexGrow={1} height={1} backgroundColor="inactive" />
                )}
              </Box>
              <Text dimColor>
                {reset.lead}
                {reset.span !== '' && (
                  <Text color={countdownColor(window.kind, palette)}>{reset.span}</Text>
                )}
                {reset.tail}
              </Text>
              {pace !== null && (
                <Text dimColor>
                  {pace.gone}% of {pace.name} gone:{' '}
                  <Text color={palette.percent[pace.level]}>{pace.verdict}</Text>
                </Text>
              )}
              {!isGlance && window.kind === 'seven_day' && week !== null && (
                <Box flexDirection="column">
                  {breakdownLines(week).map(([label, percent]) => (
                    <Box key={label} gap={1}>
                      <Box width={14}>
                        <Text dimColor>{label}</Text>
                      </Box>
                      <Text tabular>{percent}</Text>
                    </Box>
                  ))}
                  {value.at - week.at > 60_000 && (
                    <Text dimColor>Breakdown as of {wallClock(week.at, now)}.</Text>
                  )}
                </Box>
              )}
            </Box>
          )
        })}
        {full !== null && (
          <Box key="context" flexDirection="column">
            <Box gap={1}>
              <Text weight="medium">This session's context</Text>
              <Text color={levelColor(contextParts(full).percent, palette)} tabular weight="semibold">
                {percentText(contextParts(full).percent)}
              </Text>
            </Box>
            <Text dimColor>
              {contextParts(full).lead}
              <Text color={countdownColor('context', palette)}>{contextParts(full).span}</Text>
              {contextParts(full).tail || ' tokens'}
              {` (${full.isEstimate ? 'about ' : ''}${tokenText(full.tokens)} of ${tokenText(full.limit)} used)`}
            </Text>
          </Box>
        )}
        {!isGlance && (
          <Text dimColor>
            {now - value.at > 60_000
              ? `Measured ${wallClock(value.at, now)}, ${howLong(now - value.at)} ago.`
              : 'Measured just now.'}
          </Text>
        )}
        {!isGlance && paused > now && (
          <Text key="limited" dimColor>
            {limitNote(paused, now)}
          </Text>
        )}
        {!isGlance && doing !== null && (
          // Mods have no greyed-out button, so both give way to the clock.
          <Text key="working" dimColor tabular>
            {doing.kind === 'compact' ? 'Compacting' : 'Refreshing'}… {elapsed(now - doing.since)}
          </Text>
        )}
        {!isGlance && doing === null && (
          <Box key="actions" gap={2}>
            <Button key="refresh" label="Refresh" onPress={() => void runAction($, 'refresh')} />
            {full !== null && (
              <Button
                key="compact"
                label={isArmed ? 'Press again to compact' : 'Compact'}
                onPress={() => void pressCompact($)}
              />
            )}
          </Box>
        )}
      </Box>
    )
  })
}

/**
 * Takes up the saved reading when it is newer than the one on show: what another
 * session measured since. Reads a file, makes no request. Resolves whether it did.
 */
async function takeShared($: EngineInterface): Promise<boolean> {
  await takeBreakdown($)
  const saved = (await $.store.get(STORE_KEY)) as UsageReading | undefined
  if (saved === undefined || !Array.isArray(saved.windows) || typeof saved.at !== 'number') {
    return false
  }

  const current = await read($, reading)
  if (current !== null && saved.at <= current.at) return false

  await update($, reading, () => saved)

  return true
}

/** The same for the breakdown, which only a live check brings. */
async function takeBreakdown($: EngineInterface): Promise<void> {
  const saved = (await $.store.get(BREAKDOWN_KEY)) as Breakdown | undefined
  if (saved === undefined || !Array.isArray(saved.rows) || !Array.isArray(saved.models)) return

  const current = await read($, breakdown)
  if (current !== null && saved.at <= current.at) return

  await update($, breakdown, () => saved)
}

/** True when the reading on show is missing or about one period old. */
async function isDue($: EngineInterface, minutes: number): Promise<boolean> {
  const current = await read($, reading)
  // A minute's slack, so the period's own request does not read as too recent.
  return current === null || (await $.clock.now()) - current.at >= (minutes - 1) * 60_000
}

/**
 * The periodic refresh. Another session's saved reading comes first, so open
 * sessions make about one request a period between them, not one each.
 */
async function refreshIfDue($: EngineInterface, minutes: number): Promise<void> {
  await takeShared($)
  if (await isDue($, minutes)) await fetchLive($)
}

function liveBody(text: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(text))
  } catch {
    return {} // not JSON: nothing in it
  }
}

/** The answer's weekly breakdown; empty lists when it carries none. */
function liveBreakdown(body: Record<string, unknown>, at: number): Breakdown {
  const found = asRecord(body['seven_day_breakdown'])['rows']
  const rows = (Array.isArray(found) ? found : [])
    .map(asRecord)
    .flatMap(row => {
      const label = row['display_name']
      const percent = row['percent_of_limit']
      // An empty "Other" row says nothing.
      if (typeof label !== 'string' || typeof percent !== 'number') return []
      return row['key'] === 'other' && percent === 0 ? [] : [{ label, percent }]
    })
    .sort((a, b) => b.percent - a.percent)

  const models = Object.entries(MODEL_LIMITS).flatMap(([field, label]) => {
    const percentUsed = asRecord(body[field])['utilization']
    return typeof percentUsed === 'number' ? [{ label, percentUsed }] : []
  })

  const endsAt = asRecord(body['seven_day'])['resets_at']

  return typeof endsAt === 'string' ? { rows, models, at, endsAt } : { rows, models, at }
}

/** The windows in the usage address's answer; empty when it holds none. */
function liveWindows(body: Record<string, unknown>): UsageWindow[] {
  return LIVE_KINDS.flatMap(kind => {
    const found = asRecord(body[kind])
    const percentUsed = found['utilization']
    if (typeof percentUsed !== 'number') return []
    const resetsAt = found['resets_at']

    return [
      typeof resetsAt === 'string' ? { kind, percentUsed, resetsAt } : { kind, percentUsed },
    ]
  })
}

/** What the refusal asked for in seconds, from 1 to 30 minutes; else the usual pause. */
function pauseFor(retryAfter: string | undefined): number {
  const seconds = Number(retryAfter)

  return seconds > 0
    ? Math.min(30 * 60_000, Math.max(60_000, seconds * 1000))
    : LIMIT_PAUSE_MS
}

function limitNote(until: number, now: number): string {
  return `Anthropic is limiting checks. Try again in ${howLong(until - now)}.`
}

/**
 * Asks Anthropic for the account's current windows, which covers use on
 * claude.ai and other computers too. It is not a model request. The engine
 * signs it with the session's sign-in; the mod holds a handle, never the
 * credential. Resolves null on success, else why there is nothing new.
 */
async function fetchLive($: EngineInterface): Promise<string | null> {
  if (!(await read($, isLive))) return 'Live refresh is off.'

  // Asking again during a refusal would only draw it out.
  const paused = (await $.store.get(LIMIT_KEY)) as number | undefined
  const asked = await $.clock.now()
  if (typeof paused === 'number' && paused > asked) {
    await update($, limitedUntil, () => paused)
    return limitNote(paused, asked)
  }

  try {
    const auth = await $.session.authorize()
    // An API key has no plan windows.
    if (auth === null || auth.kind !== 'bearer') return 'No Claude plan sign-in to ask with.'

    const response = await $.http.fetch(USAGE_URL, {
      auth: auth.handle,
      headers: { 'anthropic-beta': 'oauth-2025-04-20' },
      // Within the ten seconds a command has to answer.
      timeoutMs: 6000,
    })
    if (response.status === 429) {
      const now = await $.clock.now()
      const until = now + pauseFor(response.headers['retry-after'])
      await $.store.set(LIMIT_KEY, until)
      await update($, limitedUntil, () => until)
      return limitNote(until, now)
    }
    if (!response.ok) return `Live check failed (HTTP ${response.status}).`

    const body = liveBody(response.text)
    const fetched = liveWindows(body)
    if (fetched.length === 0) return 'Live check returned no limits.'

    // A window the address does not carry (a spend limit) stays as it was.
    const others = ((await read($, reading))?.windows ?? []).filter(
      window => !fetched.some(found => found.kind === window.kind),
    )
    const at = await $.clock.now()
    await keep($, [...fetched, ...others], at)
    const week = liveBreakdown(body, at)
    await update($, breakdown, () => week)
    await $.store.set(BREAKDOWN_KEY, week)

    return null
  } catch {
    return 'Live check failed (no answer).'
  }
}

/** `Pro`, `Max 5x` and so on; `N/A` for a plan the pane has no name for. */
function planNameOf(body: Record<string, unknown>): string {
  const organization = asRecord(body['organization'])
  const name = PLAN_NAMES[String(organization['organization_type'])]
  if (name === undefined) return NO_PLAN

  // Max comes in sizes, told apart by the rate limit tier.
  const size = /_(\d+x)$/.exec(String(organization['rate_limit_tier']))?.[1]

  return name === 'Max' && size !== undefined ? `${name} ${size}` : name
}

/**
 * Asks once a session which plan the account is on. The profile also holds the
 * person's name and address; only the plan's name is kept. A failure leaves
 * `N/A` showing and is tried again at the next opening.
 */
async function fetchPlan($: EngineInterface): Promise<void> {
  if (!(await read($, isLive)) || (await read($, plan)) !== null) return

  try {
    const auth = await $.session.authorize()
    if (auth === null || auth.kind !== 'bearer') return

    const response = await $.http.fetch(PROFILE_URL, {
      auth: auth.handle,
      headers: { 'anthropic-beta': 'oauth-2025-04-20' },
      timeoutMs: 6000,
    })
    if (!response.ok) return

    const body = liveBody(response.text)
    // An answer that cannot be read says nothing about the plan.
    if (Object.keys(body).length === 0) return

    const name = planNameOf(body)
    await update($, plan, () => name)
  } catch {
    // no answer: `N/A` stays
  }
}

/**
 * The "details" button and the bare command: opens the pane on the newest saved
 * reading, then fetches the current one, which redraws it.
 */
async function openDetails($: EngineInterface): Promise<void> {
  await update($, isCompactArmed, () => false)
  await takeShared($)
  await readContext($)
  const opened = await $.ui.open({ id: PANE, title: 'Plan usage' })
  if (!opened.isPlaced) {
    $.ui.log(`plan-usage-indicator: the pane is not drawn (${opened.reason})`)
  }
  // Together, so that both fit in the time a command has to answer.
  await Promise.all([fetchLive($), fetchPlan($)])
}

/** The panel's Refresh: the pane redraws itself, so only a failure is said. */
async function refreshPanel($: EngineInterface): Promise<void> {
  await readContext($)
  await takeShared($)
  const why = await fetchLive($)
  if (why !== null) $.ui.toast(why)
}

/**
 * A compaction spends plan usage and no reply announces it, so this checks
 * again, saying nothing if that fails. A refresh period of 0 means only when
 * asked.
 */
async function refreshAfterCompact($: EngineInterface): Promise<void> {
  await readContext($)
  await takeShared($)
  if ((await read($, refreshMinutes)) > 0) await fetchLive($)
}

async function compactNow($: EngineInterface): Promise<void> {
  try {
    // The `/compact` command, not `$.session.compact()`: the desktop app and
    // other SDK hosts refuse the latter. It waits for a running reply to end.
    await $.command.run({ command: 'compact', args: '' })
  } catch (error) {
    $.ui.toast(`Could not compact: ${error instanceof Error ? error.message : String(error)}`)
  }
  await readContext($)
}

/** Runs one panel action at a time, counting the seconds while it does. */
async function runAction($: EngineInterface, kind: Working['kind']): Promise<void> {
  if (isWorking) return
  isWorking = true

  const since = await $.clock.now()
  await update($, isCompactArmed, () => false)
  await update($, working, () => ({ kind, since }))
  const clock = $.clock.every(1000, () => {
    void (async () => {
      await update($, tick, n => (n ?? 0) + 1)
      if ((await $.clock.now()) - since >= GIVE_UP_MS) {
        clock.cancel()
        isWorking = false
        await update($, working, () => null)
      }
    })()
  })

  try {
    if (kind === 'refresh') await refreshPanel($)
    else await compactNow($)
  } finally {
    clock.cancel()
    isWorking = false
    await update($, working, () => null)
  }
}

/** The panel's Compact: asks for a second press, as it cannot be undone. */
async function pressCompact($: EngineInterface): Promise<void> {
  if (isWorking) return
  if (await read($, isCompactArmed)) await runAction($, 'compact')
  else await update($, isCompactArmed, () => true)
}

/** `/plan-usage-indicator refresh`: fetches now, else takes a newer saved reading. */
async function refreshNow($: EngineInterface): Promise<string> {
  await readContext($)
  const isNewer = await takeShared($)
  const why = await fetchLive($)
  const value = await read($, reading)
  const now = await $.clock.now()
  const found =
    why === null
      ? 'Fetched current figures from Anthropic.'
      : isNewer
        ? `${why} Picked up a newer reading saved by another session.`
        : `${why} No newer reading from another session; send a message to measure again.`

  return `${found}
${summaryText(value, await read($, breakdown), now)}
${contextLine(await read($, context)).trimEnd()}`
}

/**
 * How far this session is toward compacting. The summary breakdown is counted
 * on this machine and sends nothing. Just after compacting (and before the first
 * reply) Claude Code reports no token count, so the breakdown's estimate stands
 * in until a reply measures it.
 */
async function readContext($: EngineInterface): Promise<void> {
  const usage = (await $.session.usage({ breakdown: 'summary' })).context
  const compactsAt = usage.breakdown?.isAutoCompactEnabled
    ? usage.breakdown.autoCompactThreshold
    : undefined
  const limit = compactsAt ?? usage.window
  const tokens = usage.tokens ?? usage.breakdown?.totalTokens
  const value: ContextReading | null =
    tokens === undefined || !(limit > 0)
      ? null
      : {
          tokens,
          limit,
          isAutoCompact: compactsAt !== undefined,
          isEstimate: usage.tokens === undefined,
        }

  if (JSON.stringify(await read($, context)) !== JSON.stringify(value)) {
    await update($, context, () => value)
  }
}

/** Writes a reading to the session's state and to the store for next time. */
async function keep(
  $: EngineInterface,
  rateLimits: readonly SessionRateLimit[],
  at: number,
): Promise<void> {
  const windows: UsageWindow[] = rateLimits.map(window =>
    window.resetsAt === undefined
      ? { kind: window.kind, percentUsed: window.percentUsed }
      : {
          kind: window.kind,
          percentUsed: window.percentUsed,
          resetsAt: window.resetsAt,
        },
  )
  const value: UsageReading = { windows, at }
  await update($, reading, () => value)
  await $.store.set(STORE_KEY, value)
}
