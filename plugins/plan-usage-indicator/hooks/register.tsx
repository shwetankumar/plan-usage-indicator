import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { Colors, UsageReading, UsageWindow } from '../types'

const PANE = 'plan-usage-indicator'
const STORE_KEY = 'last-reading'
const PING_KEY = 'last-ping'
const CONFIG_FILE = 'plugin_config.json'
const DEFAULT_REFRESH_MINUTES = 15
const MAX_REFRESH_MINUTES = 24 * 60

/**
 * A reading older than two refresh periods is drawn dim: the account may have
 * moved on. With the refresh switched off (0) the default period is assumed.
 */
function staleAfterMs(refreshMinutes: number): number {
  return 2 * (refreshMinutes === 0 ? DEFAULT_REFRESH_MINUTES : refreshMinutes) * 60_000
}

// Change the tag when a reading's fields change: it declines what an earlier
// version stored, which outlives a reload.
const reading = atom(
  { plugin: 'plan-usage-indicator', key: 'reading' } as const,
  null,
  { shape: 'reading-1' },
)
/** Bumped on a timer so the "resets in ..." countdowns stay honest. */
const tick = atom({ plugin: 'plan-usage-indicator', key: 'tick' } as const, 0)
const isHidden = atom({ plugin: 'plan-usage-indicator', key: 'isHidden' } as const, false)
/** The refresh period in minutes from the config file; 0 means no refresh requests. */
const refreshMinutes = atom(
  { plugin: 'plan-usage-indicator', key: 'refreshMinutes' } as const,
  DEFAULT_REFRESH_MINUTES,
)

/**
 * The 16 colours plugin_config.json may name, around the spectrum and all light enough
 * to read on a dark background. Keep this list and the README's table the same.
 */
const PALETTE: Readonly<Record<string, string>> = {
  red: '#FF5C5C',
  orange: '#FF9A4D',
  gold: '#FFD24D',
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
  countdown: { five_hour: 'lilac', seven_day: 'sky' },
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

/**
 * `refresh_interval_minutes`: a whole number of minutes from 1 to 1440, or 0 for
 * no refresh requests at all. Anything else keeps the default.
 */
let pingTimer: { cancel: () => void } | undefined
let armedMinutes: number | undefined

/** (Re)starts the refresh timer for a period; 0 leaves it off. */
function arm($: EngineInterface, minutes: number): void {
  pingTimer?.cancel()
  pingTimer = undefined
  armedMinutes = minutes
  if (minutes > 0) {
    pingTimer = $.clock.every(minutes * 60_000, () => {
      void ping($, minutes)
    })
  }
}

/** Re-reads the config and, when the refresh period changed, restarts the timer. */
async function applyConfig($: EngineInterface): Promise<void> {
  const minutes = await loadConfig($)
  if (minutes !== armedMinutes) arm($, minutes)
}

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

  return Number.isFinite(at) ? at : null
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

function summaryText(value: UsageReading | null, now: number): string {
  if (value === null || value.windows.length === 0) {
    return 'No plan usage reported yet. Claude Code reads the windows off a model response, so the first one of this session fills it in. An account billed by the API reports none at all.'
  }

  const lines = byUrgency(value.windows).map(
    window =>
      `${longLabel(window.kind)}: ${percentText(window.percentUsed)} used, ${longReset(window, now)}`,
  )
  const age = now - value.at

  return [
    ...lines,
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
    })

    // Seed from this session if a response has already reported the windows,
    // else from what the last session stored, so the band is never blank.
    const live = await $.session.usage()
    if (live.rateLimits.length > 0) {
      await keep($, live.rateLimits, await $.clock.now())
    } else {
      const stored = (await $.store.get(STORE_KEY)) as UsageReading | undefined
      if (stored !== undefined && Array.isArray(stored.windows)) {
        await update($, reading, () => stored)
      }
    }

    arm($, await loadConfig($))

    timer?.cancel()
    timer = $.clock.every(60_000, () => {
      void update($, tick, n => (n ?? 0) + 1)
      void resync($)
      // A saved edit to the config shows within a minute, a new period included.
      void applyConfig($)
    })

    return next(e)
  })

  // The engine pushes a measurement after every turn and whenever a window
  // moves a whole point: no polling.
  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length > 0) {
      await keep($, e.rateLimits, await $.clock.now())
    }

    return next(e)
  })

  on('command.run', { command: 'plan-usage-indicator' }, async $ => {
    await update($, isHidden, () => false)
    const opened = await $.ui.open({ id: PANE, title: 'Plan usage' })
    if (!opened.isPlaced) {
      $.ui.log(`plan-usage-indicator: the pane is not drawn (${opened.reason})`)
    }

    const now = await $.clock.now()
    const lastPing = (await $.store.get(PING_KEY)) as
      | { at: number; outcome: string }
      | undefined
    const minutes = await read($, refreshMinutes)
    const pingLine =
      lastPing === undefined
        ? minutes === 0
          ? `Refresh request: switched off (refresh_interval_minutes is 0 in ${CONFIG_FILE}).`
          : `Refresh request: none sent yet (one goes out every ${minutes} minutes while the reading is older than that).`
        : `Refresh request: ${lastPing.outcome} at ${wallClock(lastPing.at, now)}.`

    return { text: `${summaryText(await read($, reading), now)}\n${pingLine}` }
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

    if (value === null || value.windows.length === 0) {
      return (
        <Box>
          <Text dimColor>Plan usage: waiting for the first reading</Text>
        </Box>
      )
    }

    const windows = byUrgency(value.windows)
    const isStale = now - value.at > staleAfterMs(await read($, refreshMinutes))
    // The full form carries each window's reset; drop them when the row is
    // too narrow for it rather than letting the row wrap or truncate.
    const full = windows
      .map(w => `${shortLabel(w.kind)} ${percentText(w.percentUsed)} · ${shortReset(w, now)}`)
      .join('   ')
    const isRoomy = full.length + 22 <= room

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
              {isRoomy && ` · ${reset.lead}`}
              {isRoomy && reset.span !== '' && (
                <Text color={isStale ? undefined : countdownColor(window.kind, palette)}>
                  {reset.span}
                </Text>
              )}
            </Text>
          )
        })}
        {isStale && <Text dimColor>(as of {wallClock(value.at, now)})</Text>}
        <Button
          key="details"
          plain
          label="details"
          onPress={() => void $.ui.open({ id: PANE, title: 'Plan usage' })}
        />
        <Button
          key="hide"
          plain
          label="hide"
          onPress={() => void update($, isHidden, () => true)}
        />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const value = await read($, reading)
    void (await read($, tick))
    const now = await $.clock.now()
    const palette = await read($, colors)

    if (value === null || value.windows.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No plan limits reported yet.</Text>
          <Text dimColor>
            They arrive with the first model response of the session, and an
            account billed by the API reports none.
          </Text>
        </Box>
      )
    }

    const windows = byUrgency(value.windows)
    const isGlance = e.props.placement === 'widget'
    const barWidth = Math.max(8, Math.min(28, e.props.bodyColumns - 24))

    return (
      <Box flexDirection="column" gap={isGlance ? 0 : 1}>
        {windows.map(window => {
          const color = levelColor(window.percentUsed, palette)
          const reset = resetParts(window, now, true)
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
            </Box>
          )
        })}
        {!isGlance && (
          <Text dimColor>
            {now - value.at > 60_000
              ? `Measured ${wallClock(value.at, now)}, ${howLong(now - value.at)} ago.`
              : 'Measured just now.'}
          </Text>
        )}
      </Box>
    )
  })
}

function sameWindows(a: UsageWindow[], b: readonly SessionRateLimit[]): boolean {
  return (
    a.length === b.length &&
    a.every((w, i) => {
      const o = b[i]

      return (
        o !== undefined &&
        w.kind === o.kind &&
        w.percentUsed === o.percentUsed &&
        w.resetsAt === o.resetsAt
      )
    })
  )
}

/** Takes up what the engine knows when it differs from the band: free, no request. */
async function resync($: EngineInterface): Promise<void> {
  const usage = await $.session.usage()
  if (usage.rateLimits.length === 0) return

  const current = await read($, reading)
  if (current !== null && sameWindows(current.windows, usage.rateLimits)) return

  await keep($, usage.rateLimits, await $.clock.now())
}

/**
 * A one-token Haiku request, the same kind the engine makes itself to read the
 * limits: it works from session start, touches no conversation and bills next
 * to nothing. Skipped while the reading is fresh anyway.
 */
async function ping($: EngineInterface, minutes: number): Promise<void> {
  const now = await $.clock.now()
  const current = await read($, reading)
  if (current !== null && now - current.at < minutes * 60_000 - 60_000) return

  const result = await $.model.complete({ model: 'haiku', prompt: '.', maxTokens: 1 })
  const outcome = result.isAnswered ? 'ok' : result.reason
  await $.store.set(PING_KEY, { at: now, outcome })
  if (outcome !== 'ok' && outcome !== 'empty-reply') {
    $.ui.log(`plan-usage-indicator: the refresh request failed (${outcome})`)

    return
  }

  await resync($)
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
