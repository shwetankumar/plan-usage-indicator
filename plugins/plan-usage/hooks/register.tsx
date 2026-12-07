import { atom, read, update } from 'claude-code'
import type { Color, EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { UsageReading, UsageWindow } from '../types'

const PANE = 'plan-usage'
const STORE_KEY = 'last-reading'
const PING_KEY = 'last-ping'
const PING_MS = 15 * 60 * 1000
/** A reading older than two refresh periods is drawn dim: the account may have moved on. */
const STALE_MS = 2 * PING_MS

// Change the tag when a reading's fields change: it declines what an earlier
// version stored, which outlives a reload.
const reading = atom(
  { plugin: 'plan-usage', key: 'reading' } as const,
  null,
  { shape: 'reading-1' },
)
/** Bumped on a timer so the "resets in ..." countdowns stay honest. */
const tick = atom({ plugin: 'plan-usage', key: 'tick' } as const, 0)
const isHidden = atom({ plugin: 'plan-usage', key: 'isHidden' } as const, false)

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

/** Green up to 50%, yellow 51-80%, red from 81%, judged on the whole percent shown. */
function levelColor(percentUsed: number): Color {
  const whole = Math.round(percentUsed)
  if (whole >= 81) return 'error'
  if (whole >= 51) return 'warning'

  return 'success'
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

const LILAC = '#C8A2C8'
const LIGHT_BLUE = '#6CB4EE'

/** The countdown's colour: lilac for the 5-hour window, light blue for the weekly one. */
function countdownColor(kind: string): Color | undefined {
  if (kind === 'five_hour') return LILAC
  if (kind === 'seven_day') return LIGHT_BLUE

  return undefined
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
  let pingTimer: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'plan-usage',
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

    timer?.cancel()
    timer = $.clock.every(60_000, () => {
      void update($, tick, n => (n ?? 0) + 1)
      void resync($)
    })

    pingTimer?.cancel()
    pingTimer = $.clock.every(PING_MS, () => {
      void ping($)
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

  on('command.run', { command: 'plan-usage' }, async $ => {
    await update($, isHidden, () => false)
    const opened = await $.ui.open({ id: PANE, title: 'Plan usage' })
    if (!opened.isPlaced) {
      $.ui.log(`plan-usage: the pane is not drawn (${opened.reason})`)
    }

    const now = await $.clock.now()
    const lastPing = (await $.store.get(PING_KEY)) as
      | { at: number; outcome: string }
      | undefined
    const pingLine =
      lastPing === undefined
        ? 'Refresh request: none sent yet (one goes out every 15 minutes while the reading is older than that).'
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
    const room = e.props.bodyColumns

    if (value === null || value.windows.length === 0) {
      return (
        <Box>
          <Text dimColor>Plan usage: waiting for the first reading</Text>
        </Box>
      )
    }

    const windows = byUrgency(value.windows)
    const isStale = now - value.at > STALE_MS
    // The full form carries each window's reset; drop them when the row is
    // too narrow for it rather than letting the row wrap or truncate.
    const full = windows
      .map(w => `${shortLabel(w.kind)} ${percentText(w.percentUsed)} · ${shortReset(w, now)}`)
      .join('   ')
    const isRoomy = full.length + 22 <= room

    return (
      <Box key="plan-usage-band" gap={1}>
        <Text dimColor>Plan</Text>
        {windows.map(window => {
          const reset = resetParts(window, now, false)

          return (
            <Text key={window.kind} dimColor={isStale} tabular>
              {shortLabel(window.kind)}{' '}
              <Text color={isStale ? undefined : levelColor(window.percentUsed)}>
                {percentText(window.percentUsed)}
              </Text>
              {isRoomy && ` · ${reset.lead}`}
              {isRoomy && reset.span !== '' && (
                <Text color={isStale ? undefined : countdownColor(window.kind)}>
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
          const color = levelColor(window.percentUsed)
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
                  <Text color={countdownColor(window.kind)}>{reset.span}</Text>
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
async function ping($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const current = await read($, reading)
  if (current !== null && now - current.at < PING_MS - 60_000) return

  const result = await $.model.complete({ model: 'haiku', prompt: '.', maxTokens: 1 })
  const outcome = result.isAnswered ? 'ok' : result.reason
  await $.store.set(PING_KEY, { at: now, outcome })
  if (outcome !== 'ok' && outcome !== 'empty-reply') {
    $.ui.log(`plan-usage: the refresh request failed (${outcome})`)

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
