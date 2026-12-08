import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

const BAND = {
  plugin: 'plan-usage-indicator',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const PANE = {
  plugin: 'plan-usage-indicator',
  component: 'Pane',
  requestId: 'plan-usage-indicator',
  props: {
    title: 'Plan usage',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

/** 09:00 local on 2026-12-04, with every window resetting two hours later. */
const NOW = new Date(2026, 11, 4, 9, 0, 0).getTime()
const RESETS = new Date(NOW + 2 * 60 * 60 * 1000).toISOString()
const CONTEXT = { window: 200_000 }
const SUMMARY = [{ role: 'user', text: 'summary of the conversation', toolUses: [] }]

/** Nothing sits beneath the plugin: each of these stands for the engine. */
function engine(
  on: On,
  options?: {
    stored?: unknown
    config?: () => string
    /** What the engine reports as the account's windows; none unless supplied. */
    usage?: () => { kind: string; percentUsed: number; resetsAt?: string }[]
    /** The sign-in the session holds; none unless supplied, so nothing is fetched. */
    auth?: { handle: string; kind: 'bearer' | 'api-key' }
    /** The context as the engine reports it; no response yet unless supplied. */
    context?: () => { tokens?: number; threshold?: number; estimate?: number }
    /** Runs on `/compact`; may throw, or return a promise to take its time. */
    compact?: () => void | Promise<void>
    /** Why a compaction was blocked; it runs unless supplied. */
    blocked?: string
  },
) {
  const clock = mock.clock(on, { now: NOW })
  // plugin_config.json beside the mod: empty unless the test supplies one.
  on('fs.read', () => ({ value: options?.config?.() ?? '{}' }))
  // The store file every session shares: a test writes to `saved` to stand for
  // another session saving a reading.
  const saved = new Map<string, unknown>(
    options?.stored === undefined ? [] : [['last-reading', options.stored]],
  )
  on('store.get', (_, e) => ({ value: saved.get(e.key) }))
  on('store.set', (_, e) => {
    saved.set(e.key, e.value)

    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'plan-usage-indicator' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => {
    const { tokens, threshold, estimate } = options?.context?.() ?? {}
    const breakdown = {
      isAutoCompactEnabled: threshold !== undefined,
      autoCompactThreshold: threshold,
      totalTokens: estimate,
    }

    return {
      value: {
        startedAt: NOW,
        context: { ...CONTEXT, tokens, breakdown } as never,
        rateLimits: options?.usage?.() ?? [],
      },
    }
  })
  on('session.compact', () =>
    (options?.blocked === undefined ? { messages: SUMMARY } : { skip: options.blocked }) as never,
  )
  on('command.run', { command: 'compact' }, async () => {
    await options?.compact?.()

    return { text: '' }
  })
  on('session.authorize', () => ({ value: options?.auth ?? null }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  return { advance: (ms: number) => clock.advance(ms), saved }
}

test('the band shows each window and when it resets', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [
      { kind: 'five_hour', percentUsed: 23.5, resetsAt: RESETS },
      { kind: 'seven_day', percentUsed: 61, resetsAt: RESETS },
    ],
    changed: ['rateLimits'],
  })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect((await ui.find({ type: 'Text', text: /wk/ }))?.text).toBe(
      'wk 61% · resets in 2h',
    )
    expect((await ui.find({ type: 'Text', text: /5h/ }))?.text).toBe(
      '5h 23.5% · resets in 2h',
    )
    await ui.unmount()
  }
})

test('a narrow band drops the countdowns rather than wrapping', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [{ kind: 'five_hour', percentUsed: 23.5, resetsAt: RESETS }],
    changed: ['rateLimits'],
  })

  const ui = await $.ui.mount({
    ...BAND,
    props: { ...BAND.props, bodyColumns: 30 },
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /5h/ }))?.text).toBe('5h 23.5%')
  await ui.unmount()
})

test('with no reading the band says it is waiting', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text' }))?.text).toBe(
    'Plan usage: waiting for the first reading',
  )
  await ui.unmount()
})

test('the pane names the window, the percent and the reset time', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [{ kind: 'five_hour', percentUsed: 92, resetsAt: RESETS }],
    changed: ['rateLimits'],
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /5-hour/ }))?.text).toBe(
    '5-hour limit',
  )
  expect((await ui.find({ type: 'Text', text: /92%/ }))?.text).toBe('92%')
  expect((await ui.find({ type: 'Text', text: /resets in/ }))?.text).toBe(
    'resets in 2h, at 11:00',
  )
  await ui.unmount()
})

test('a window with no reset time says so', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [{ kind: 'spend_limit', percentUsed: 104 }],
    changed: ['rateLimits'],
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /Spend/ }))?.text).toBe('Spend limit')
  expect((await ui.find({ type: 'Text', text: /not reported/ }))?.text).toBe(
    'reset time not reported',
  )
  await ui.unmount()
})

test('what the last session stored seeds the band, marked as old', async ($, on) => {
  engine(on, {
    stored: {
      windows: [{ kind: 'seven_day', percentUsed: 44, resetsAt: RESETS }],
      at: NOW - 60 * 60 * 1000,
    },
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /wk/ }))?.text).toBe(
    'wk 44% · resets in 2h',
  )
  expect((await ui.find({ type: 'Text', text: /as of/ }))?.text).toBe('(as of 08:00)')
  await ui.unmount()
})

test('a reading an earlier version stored is declined', async ($, on) => {
  engine(on)
  // What the code before this edit wrote stays through the reload: a reading
  // with no `at`, stored under no shape tag.
  on('state.get', { plugin: 'plan-usage-indicator', key: 'reading' }, () => ({
    value: { value: { windows: [{ kind: 'five_hour', percentUsed: 9 }] }, version: 1 },
  }))

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text' }))?.text).toBe(
    'Plan usage: waiting for the first reading',
  )
  await ui.unmount()
})

test('the command reports every window as text', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [{ kind: 'five_hour', percentUsed: 23.5, resetsAt: RESETS }],
    changed: ['rateLimits'],
  })

  const ran = await $.command.run({
    command: 'plan-usage-indicator',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })

  expect(ran.text).toContain('5-hour limit: 23.5% used, resets in 2h, at 11:00')
})

test('percent is green to 50, yellow 51-80, red from 81', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [
      { kind: 'five_hour', percentUsed: 50, resetsAt: RESETS },
      { kind: 'seven_day', percentUsed: 80.4, resetsAt: RESETS },
      { kind: 'spend_limit', percentUsed: 81 },
    ],
    changed: ['rateLimits'],
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const colorOf = async (text: RegExp) =>
    ((await ui.find({ type: 'Text', text }))?.props as { color?: string } | undefined)?.color

  expect(await colorOf(/^50%$/)).toBe('#4FD96A')
  expect(await colorOf(/^80.4%$/)).toBe('#FFEB5C')
  expect(await colorOf(/^81%$/)).toBe('#FF5C5C')
  await ui.unmount()
})

test('only the countdown is coloured: lilac for 5h, light blue for the week', async ($, on) => {
  engine(on)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [
      { kind: 'five_hour', percentUsed: 20, resetsAt: RESETS },
      { kind: 'seven_day', percentUsed: 30, resetsAt: new Date(NOW + 3 * 86_400_000 + 5 * 3_600_000).toISOString() },
    ],
    changed: ['rateLimits'],
  })

  for (const mounted of [{ ...BAND, surface: 'desktop' as const }, { ...PANE, surface: 'desktop' as const }]) {
    const ui = await $.ui.mount(mounted)
    const colorOf = async (text: RegExp) =>
      ((await ui.find({ type: 'Text', text }))?.props as { color?: string } | undefined)?.color

    expect(await colorOf(/^2h$/)).toBe('#C8A2C8')
    expect(await colorOf(/^3d 5h$/)).toBe('#6CB4EE')
    await ui.unmount()
  }
})

/** Two windows at 20% (five_hour) and 90% (seven_day), 3d 5h to the weekly reset. */
async function measureBoth($: Parameters<TestBody>[0]) {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [
      { kind: 'five_hour', percentUsed: 20, resetsAt: RESETS },
      {
        kind: 'seven_day',
        percentUsed: 90,
        resetsAt: new Date(NOW + 3 * 86_400_000 + 5 * 3_600_000).toISOString(),
      },
    ],
    changed: ['rateLimits'],
  })
}

async function colorOfText(ui: { find: Function }, text: RegExp) {
  const node = await ui.find({ type: 'Text', text })

  return (node?.props as { color?: string } | undefined)?.color
}

test('plugin_config.json sets each colour, by palette name or hex code', async ($, on) => {
  engine(on, {
    config: () =>
      JSON.stringify({
        visual_properties: {
          percent: { low: 'Cyan', medium: '#ff8800', high: 'magenta' },
          countdown: { five_hour: 'peach', seven_day: '#112233' },
        },
      }),
  })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await colorOfText(ui, /^20%$/)).toBe('#4DD8F0')
  expect(await colorOfText(ui, /^90%$/)).toBe('#FF6EDC')
  expect(await colorOfText(ui, /^2h$/)).toBe('#FFB38A')
  expect(await colorOfText(ui, /^3d 5h$/)).toBe('#112233')
  await ui.unmount()
})

test('a value it cannot read keeps its default; none drops a countdown colour', async ($, on) => {
  engine(on, {
    config: () =>
      JSON.stringify({
        visual_properties: {
          percent: { low: 'not-a-colour', high: 42 },
          countdown: { five_hour: 'none', seven_day: '#12345' },
        },
      }),
  })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await colorOfText(ui, /^20%$/)).toBe('#4FD96A')
  expect(await colorOfText(ui, /^90%$/)).toBe('#FF5C5C')
  expect(await colorOfText(ui, /^2h$/)).toBeUndefined()
  expect(await colorOfText(ui, /^3d 5h$/)).toBe('#6CB4EE')
  await ui.unmount()
})

test('a file that is not JSON leaves every default in place', async ($, on) => {
  engine(on, { config: () => '{ this is not json' })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await colorOfText(ui, /^20%$/)).toBe('#4FD96A')
  expect(await colorOfText(ui, /^2h$/)).toBe('#C8A2C8')
  await ui.unmount()
})

test('an edit to plugin_config.json shows on the next minute', async ($, on) => {
  let text = '{}'
  const clock = engine(on, { config: () => text })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await colorOfText(ui, /^20%$/)).toBe('#4FD96A')

  text = JSON.stringify({ visual_properties: { percent: { low: 'pink' } } })
  await clock.advance(60_000)

  expect(await colorOfText(ui, /^20%$/)).toBe('#FF7DB8')
  await ui.unmount()
})

const MINUTE = 60_000

const fiveHour = (percentUsed: number) => [
  { kind: 'five_hour', percentUsed, resetsAt: RESETS },
]

/** What another session saves after one of its replies, `minutes` from now. */
const savedElsewhere = (percentUsed: number, minutes: number) => ({
  windows: fiveHour(percentUsed),
  at: NOW + minutes * MINUTE,
})

/** This session starts and measures 35%. */
async function startAt35($: Parameters<TestBody>[0]) {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: CONTEXT, rateLimits: fiveHour(35), changed: ['rateLimits'] })
}

async function bandPercent($: Parameters<TestBody>[0]) {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const text = (await ui.find({ type: 'Text', text: /5h/ }))?.text
  await ui.unmount()

  return /5h (\S+%)/.exec(text ?? '')?.[1]
}

test('a newer reading from another session is picked up every 15 minutes', async ($, on) => {
  const engineSide = engine(on, { usage: () => fiveHour(35) })
  await startAt35($)

  engineSide.saved.set('last-reading', savedElsewhere(50, 5))
  await engineSide.advance(14 * MINUTE)
  expect(await bandPercent($)).toBe('35%')
  await engineSide.advance(1 * MINUTE)
  expect(await bandPercent($)).toBe('50%')
})

test('an idle session never writes its own older figures over a newer reading', async ($, on) => {
  const engineSide = engine(on, { usage: () => fiveHour(35) })
  await startAt35($)

  engineSide.saved.set('last-reading', savedElsewhere(50, 5))
  await engineSide.advance(60 * MINUTE)

  expect(await bandPercent($)).toBe('50%')
  expect(engineSide.saved.get('last-reading')).toEqual(savedElsewhere(50, 5))
})

test('an older saved reading does not replace a newer one', async ($, on) => {
  const engineSide = engine(on)
  await startAt35($)

  engineSide.saved.set('last-reading', savedElsewhere(5, -60))
  await engineSide.advance(15 * MINUTE)

  expect(await bandPercent($)).toBe('35%')
})

test('a new session starts from the saved reading, not its own older figures', async ($, on) => {
  engine(on, { stored: savedElsewhere(50, 0), usage: () => fiveHour(35) })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await bandPercent($)).toBe('50%')
})

test('refreshing never makes a model request', async ($, on) => {
  let sent = 0
  on('model.complete', () => {
    sent += 1

    return { value: { isAnswered: true, text: '', usage: {} } as never }
  })
  const engineSide = engine(on, { usage: () => fiveHour(35) })
  await startAt35($)

  await engineSide.advance(120 * MINUTE)
  await $.command.run(typed('refresh'))

  expect(sent).toBe(0)
})

test('refresh_interval_minutes sets how often it looks', async ($, on) => {
  const engineSide = engine(on, {
    config: () => JSON.stringify({ refresh_interval_minutes: 5 }),
  })
  await startAt35($)

  engineSide.saved.set('last-reading', savedElsewhere(50, 1))
  await engineSide.advance(4 * MINUTE)
  expect(await bandPercent($)).toBe('35%')
  await engineSide.advance(1 * MINUTE)
  expect(await bandPercent($)).toBe('50%')
})

test('refresh_interval_minutes of 0 looks only when asked', async ($, on) => {
  const engineSide = engine(on, {
    config: () => JSON.stringify({ refresh_interval_minutes: 0 }),
  })
  await startAt35($)

  engineSide.saved.set('last-reading', savedElsewhere(50, 1))
  await engineSide.advance(120 * MINUTE)
  expect(await bandPercent($)).toBe('35%')

  const ran = await $.command.run(typed('  Refresh '))
  expect(ran.text).toContain('Picked up a newer reading saved by another session.')
  expect(ran.text).toContain('5-hour limit: 50% used')
  expect(await bandPercent($)).toBe('50%')
})

test('refresh says so when no other session has anything newer', async ($, on) => {
  engine(on)
  await startAt35($)

  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain('No newer reading from another session;')
  expect(ran.text).toContain('5-hour limit: 35% used')
})

for (const bad of [-3, 0.5, 5000, 'soon', null, true]) {
  test(`an unusable interval (${JSON.stringify(bad)}) keeps the 15-minute default`, async ($, on) => {
    const engineSide = engine(on, {
      config: () => JSON.stringify({ refresh_interval_minutes: bad }),
    })
    await startAt35($)

    engineSide.saved.set('last-reading', savedElsewhere(50, 1))
    await engineSide.advance(14 * MINUTE)
    expect(await bandPercent($)).toBe('35%')
    await engineSide.advance(1 * MINUTE)
    expect(await bandPercent($)).toBe('50%')
  })
}

test('a new interval saved in the config takes over within a minute', async ($, on) => {
  let text = JSON.stringify({ refresh_interval_minutes: 30 })
  const engineSide = engine(on, { config: () => text })
  await startAt35($)
  engineSide.saved.set('last-reading', savedElsewhere(50, 1))

  await engineSide.advance(10 * MINUTE)
  text = JSON.stringify({ refresh_interval_minutes: 5 })
  await engineSide.advance(1 * MINUTE) // the config is re-read; the 5-minute timer starts here
  expect(await bandPercent($)).toBe('35%')
  await engineSide.advance(5 * MINUTE)
  expect(await bandPercent($)).toBe('50%')
})

test('clicking details picks up a newer reading before the next interval', async ($, on) => {
  const engineSide = engine(on, {
    config: () => JSON.stringify({ refresh_interval_minutes: 0 }),
  })
  await startAt35($)
  engineSide.saved.set('last-reading', savedElsewhere(50, 1))

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'details' })

  expect((await ui.find({ type: 'Text', text: /5h/ }))?.text).toBe('5h 50% · resets in 2h')
  await ui.unmount()
})

const LIVE_BODY = JSON.stringify({
  five_hour: { utilization: 47, resets_at: '2026-12-08T03:00:00.263668+00:00' },
  seven_day: { utilization: 31, resets_at: null },
  seven_day_opus: null,
})

/** A signed-in engine whose usage address answers `status` and `body`. */
function liveEngine(
  on: On,
  options?: {
    config?: unknown
    status?: number | (() => number)
    /** The usage answer's headers. */
    headers?: Record<string, string>
    body?: string
    kind?: 'bearer' | 'api-key'
    blocked?: string
    /** The account profile's answer; a Pro account unless supplied. */
    profile?: { status?: number; type?: string; tier?: string }
  },
) {
  const sent: { url: string; auth: unknown }[] = []
  // Requests for the account's profile, counted apart from the usage checks.
  const asked: { url: string; auth: unknown }[] = []
  on('http.fetch', (_, e) => {
    if (e.url.endsWith('/profile')) {
      asked.push({ url: e.url, auth: (e.init as { auth?: unknown } | undefined)?.auth })
      const status = options?.profile?.status ?? 200
      const organization = {
        name: 'Somebody',
        organization_type: options?.profile?.type ?? 'claude_pro',
        rate_limit_tier: options?.profile?.tier ?? 'default_claude_ai',
      }

      return {
        value: {
          status,
          ok: status < 300,
          headers: {},
          text: JSON.stringify({ account: { email: 'a@b.test' }, organization }),
        },
      }
    }
    sent.push({ url: e.url, auth: (e.init as { auth?: unknown } | undefined)?.auth })
    const wanted = options?.status ?? 200
    const status = typeof wanted === 'function' ? wanted() : wanted

    return {
      value: {
        status,
        ok: status < 300,
        headers: options?.headers ?? {},
        text: options?.body ?? LIVE_BODY,
      },
    }
  })
  const base = engine(on, {
    config: () => JSON.stringify(options?.config ?? {}),
    auth: { handle: 'held', kind: options?.kind ?? 'bearer' },
    blocked: options?.blocked,
  })

  return { ...base, sent, asked }
}

test('refresh fetches the current figures, signed with the session handle', async ($, on) => {
  const live = liveEngine(on, { config: { refresh_interval_minutes: 0 } })
  await startAt35($)
  expect(live.sent).toEqual([])

  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain('Fetched current figures from Anthropic.')
  expect(ran.text).toContain('5-hour limit: 47% used')
  expect(ran.text).toContain('Weekly limit: 31% used, reset time not reported')
  expect(live.sent).toEqual([
    { url: 'https://api.anthropic.com/api/oauth/usage', auth: 'held' },
  ])
  expect(await bandPercent($)).toBe('47%')
})

test('clicking details fetches the current figures', async ($, on) => {
  liveEngine(on, { config: { refresh_interval_minutes: 0 } })
  await startAt35($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'details' })

  expect((await ui.find({ type: 'Text', text: /5h/ }))?.text).toContain('5h 47%')
  await ui.unmount()
})

test('a session with nothing saved fetches as it starts', async ($, on) => {
  const live = liveEngine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await live.advance(0)

  expect(live.sent.length).toBe(1)
  expect(await bandPercent($)).toBe('47%')
})

test('an idle session fetches once a period, not while its reading is fresh', async ($, on) => {
  const live = liveEngine(on, { config: { refresh_interval_minutes: 15 } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await live.advance(0)

  await live.advance(14 * MINUTE)
  expect(live.sent.length).toBe(1)
  await live.advance(1 * MINUTE)
  expect(live.sent.length).toBe(2)
})

test("another session's fresh reading saves this one a request", async ($, on) => {
  const live = liveEngine(on, { config: { refresh_interval_minutes: 15 } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await live.advance(0)

  live.saved.set('last-reading', savedElsewhere(50, 10))
  await live.advance(15 * MINUTE)

  expect(live.sent.length).toBe(1)
  expect(await bandPercent($)).toBe('50%')
})

test('live_refresh false sends nothing, even when asked', async ($, on) => {
  const live = liveEngine(on, { config: { live_refresh: false } })
  await startAt35($)
  await live.advance(60 * MINUTE)

  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain('Live refresh is off.')
  expect(live.sent).toEqual([])
})

test('an API key is not used to ask', async ($, on) => {
  const live = liveEngine(on, { kind: 'api-key' })
  await startAt35($)

  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain('No Claude plan sign-in to ask with.')
  expect(live.sent).toEqual([])
})

for (const [name, answer, said] of [
  ['a refusal', { status: 429 }, 'Anthropic is limiting checks. Try again in 5m.'],
  ['a server error', { status: 500 }, 'Live check failed (HTTP 500).'],
  ['a page that is not JSON', { body: '<html>' }, 'Live check returned no limits.'],
  ['an answer with no windows', { body: '{}' }, 'Live check returned no limits.'],
] as const) {
  test(`${name} keeps the last reading and says so`, async ($, on) => {
    liveEngine(on, { ...answer, config: { refresh_interval_minutes: 0 } })
    await startAt35($)

    const ran = await $.command.run(typed('refresh'))

    expect(ran.text).toContain(said)
    expect(ran.text).toContain('5-hour limit: 35% used')
  })
}

const WEEK_BODY = (extra?: Record<string, unknown>) =>
  JSON.stringify({
    five_hour: { utilization: 47, resets_at: RESETS },
    seven_day: { utilization: 31, resets_at: RESETS },
    seven_day_opus: null,
    seven_day_sonnet: null,
    seven_day_breakdown: {
      rows: [
        { key: 'claude_code', display_name: 'Claude Code', percent_of_limit: 13 },
        { key: 'chat', display_name: 'Chats', percent_of_limit: 0 },
        { key: 'cowork', display_name: 'Cowork', percent_of_limit: 18 },
        { key: 'other', display_name: 'Other', percent_of_limit: 0 },
      ],
    },
    ...extra,
  })

const SPLIT = 'Weekly breakdown: Cowork 18%, Claude Code 13%, Chats 0%'

async function paneTexts($: Parameters<TestBody>[0], text: RegExp) {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const found = (await ui.find({ type: 'Text', text }))?.text
  await ui.unmount()

  return found
}

test('the pane breaks the week down by where it was used', async ($, on) => {
  liveEngine(on, { config: { refresh_interval_minutes: 0 }, body: WEEK_BODY() })
  await startAt35($)

  const ran = await $.command.run(typed(''))

  expect(ran.text).toContain(SPLIT)
  expect(await paneTexts($, /Cowork/)).toBe('Cowork')
  expect(await paneTexts($, /^18%$/)).toBe('18%')
  expect(await paneTexts($, /Other/)).toBeUndefined()
})

test('a later reply keeps the breakdown and dates it', async ($, on) => {
  const live = liveEngine(on, { config: { refresh_interval_minutes: 0 }, body: WEEK_BODY() })
  await startAt35($)
  await $.command.run(typed('refresh'))

  await live.advance(5 * MINUTE)
  await $.session.measure({ context: CONTEXT, rateLimits: fiveHour(60), changed: ['rateLimits'] })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [{ kind: 'seven_day', percentUsed: 33, resetsAt: RESETS }],
    changed: ['rateLimits'],
  })

  expect(await paneTexts($, /Cowork/)).toBe('Cowork')
  expect(await paneTexts($, /Breakdown as of/)).toBe('Breakdown as of 09:00.')
})

test('a breakdown from a week that has ended is not shown', async ($, on) => {
  const live = liveEngine(on, {
    config: { refresh_interval_minutes: 0, live_refresh: false },
  })
  live.saved.set('last-breakdown', {
    rows: [{ label: 'Cowork', percent: 18 }],
    models: [],
    at: NOW - MINUTE,
    endsAt: new Date(NOW - MINUTE).toISOString(),
  })
  await startAt35($)

  const ran = await $.command.run(typed(''))

  expect(ran.text).not.toContain('Weekly breakdown')
})

test("another session's breakdown is shown without a request", async ($, on) => {
  const live = liveEngine(on, { config: { refresh_interval_minutes: 0, live_refresh: false } })
  live.saved.set('last-breakdown', {
    rows: [{ label: 'Cowork', percent: 18 }],
    models: [],
    at: NOW,
    endsAt: RESETS,
  })
  await startAt35($)

  const ran = await $.command.run(typed(''))

  expect(ran.text).toContain('Weekly breakdown: Cowork 18%')
  expect(live.sent).toEqual([])
})

test("a model's own weekly limit is listed when the account has one", async ($, on) => {
  liveEngine(on, {
    config: { refresh_interval_minutes: 0 },
    body: WEEK_BODY({ seven_day_opus: { utilization: 12, resets_at: RESETS } }),
  })
  await startAt35($)

  const ran = await $.command.run(typed(''))

  expect(ran.text).toContain(`${SPLIT}, Opus limit 12%`)
  expect(ran.text).not.toContain('Sonnet')
})

test('a reset a fraction short of the minute reads as that minute', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: CONTEXT,
    rateLimits: [
      {
        kind: 'five_hour',
        percentUsed: 5,
        resetsAt: new Date(NOW + 120 * MINUTE - 100).toISOString(),
      },
    ],
    changed: ['rateLimits'],
  })

  const ran = await $.command.run(typed(''))

  expect(ran.text).toContain('resets in 2h, at 11:00')
})

async function contextRow($: Parameters<TestBody>[0], columns = 160) {
  const ui = await $.ui.mount({
    ...BAND,
    props: { ...BAND.props, bodyColumns: columns },
    surface: 'desktop',
  })
  const row = (await ui.find({ type: 'Text', text: /ctx/ }))?.text
  const percent = await colorOfText(ui, /^\d+%$/)
  await ui.unmount()

  return { row, percent }
}

for (const [tokens, percent, color] of [
  [50_000, '25%', '#4FD96A'],
  [120_000, '60%', '#FFEB5C'],
  [170_000, '85%', '#FF5C5C'],
] as const) {
  test(`context at ${percent} of the way to compaction is coloured like usage`, async ($, on) => {
    engine(on, { context: () => ({ tokens, threshold: 200_000 }) })
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

    const shown = await contextRow($)

    expect(shown.row).toBe(`(ctx ${percent})`)
    expect(shown.percent).toBe(color)
  })
}

test('with auto-compaction off the context is measured against the window', async ($, on) => {
  engine(on, { context: () => ({ tokens: 50_000 }) })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect((await contextRow($)).row).toBe('(ctx 25%)')
  const ran = await $.command.run(typed(''))
  expect(ran.text).toContain("This session's context: 25%, 150k free")
})

test('a narrow row keeps the context percent and drops the rest', async ($, on) => {
  engine(on, { context: () => ({ tokens: 50_000, threshold: 200_000 }) })
  await startAt35($)

  expect((await contextRow($, 40)).row).toBe('(ctx 25%)')
})

test('no context shows when there is nothing to measure', async ($, on) => {
  engine(on)
  await startAt35($)

  expect((await contextRow($)).row).toBeUndefined()
})

test('the context follows replies and compaction', async ($, on) => {
  let tokens: number | undefined = 50_000
  engine(on, { context: () => ({ tokens, threshold: 200_000 }) })
  await startAt35($)

  tokens = 180_000
  await $.session.measure({ context: CONTEXT, rateLimits: fiveHour(35), changed: ['context'] })
  expect((await contextRow($)).row).toBe('(ctx 90%)')

})

test('after compacting, the estimate stands in until the next reply', async ($, on) => {
  let now: { tokens?: number; estimate?: number } = { tokens: 150_000, estimate: 151_000 }
  const engineSide = engine(on, { context: () => ({ ...now, threshold: 200_000 }) })
  await startAt35($)

  await $.session.compact({ trigger: 'manual', messages: SUMMARY } as never)
  // As in the app: the smaller figure is readable only once the hook has returned.
  now = { estimate: 30_000 }
  await engineSide.advance(1000)

  expect((await contextRow($)).row).toBe('(ctx 15%)')
  expect(await paneTexts($, /compacts in/)).toBe('compacts in 170k tokens (about 30k of 200k used)')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ key: 'compact' })) !== undefined).toBe(true)
  await ui.unmount()

  now = { tokens: 40_000, estimate: 41_000 }
  await $.session.measure({ context: CONTEXT, rateLimits: fiveHour(35), changed: ['context'] })
  expect(await paneTexts($, /compacts in/)).toBe('compacts in 160k tokens (40k of 200k used)')
})

test('the pane and the command describe the context', async ($, on) => {
  engine(on, { context: () => ({ tokens: 50_000, threshold: 200_000 }) })
  await startAt35($)

  const ran = await $.command.run(typed(''))

  expect(ran.text).toContain("This session's context: 25%, compacts in 150k")
  expect(await paneTexts($, /compacts in/)).toBe('compacts in 150k tokens (50k of 200k used)')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await colorOfText(ui, /^150k$/)).toBe('#FFB38A')
  await ui.unmount()
})

test('refresh reads the context again and prints it', async ($, on) => {
  let threshold = 200_000
  engine(on, { context: () => ({ tokens: 50_000, threshold }) })
  await startAt35($)

  // As after `/autocompact`: no reply and no minute has passed.
  threshold = 500_000
  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain("This session's context: 10%, compacts in 450k")
  expect((await contextRow($)).row).toBe('(ctx 10%)')
})

test('refresh says when there is no context to read yet', async ($, on) => {
  engine(on)
  await startAt35($)

  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain("This session's context: shows after its next reply.")
})

for (const [columns, week, session] of [
  [82, 'wk 90% · resets in 3d 5h', '5h 20% · resets in 2h'],
  [81, 'wk 90% · 3d 5h', '5h 20% · 2h'],
  [62, 'wk 90% · 3d 5h', '5h 20% · 2h'],
  [61, 'wk 90%', '5h 20%'],
] as const) {
  test(`at ${columns} columns the one-line row reads "${week}"`, async ($, on) => {
    engine(on, { context: () => ({ tokens: 50_000, threshold: 200_000 }) })
    await measureBoth($)

    const ui = await $.ui.mount({
      ...BAND,
      props: { ...BAND.props, bodyColumns: columns },
      surface: 'desktop',
    })

    expect((await ui.find({ type: 'Text', text: /^wk/ }))?.text).toBe(week)
    expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toBe(session)
    expect((await ui.find({ type: 'Text', text: /ctx/ }))?.text).toBe('(ctx 25%)')
    if (columns > 61) {
      expect(await colorOfText(ui, /^2h$/)).toBe('#C8A2C8')
      expect(await colorOfText(ui, /^3d 5h$/)).toBe('#6CB4EE')
    }
    await ui.unmount()
  })
}

// Two hours before the reset: three of the five hours, 60%, are gone.
for (const [used, verdict, color] of [
  [20, 'well within pace', '#4FD96A'],
  [55, 'within pace', '#4FD96A'],
  [65, 'slightly ahead of pace', '#FFEB5C'],
  [90, 'well ahead of pace', '#FF5C5C'],
  [100, 'limit reached', '#FF5C5C'],
] as const) {
  test(`${used}% used with 60% of the window gone is "${verdict}"`, async ($, on) => {
    engine(on)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await $.session.measure({ context: CONTEXT, rateLimits: fiveHour(used), changed: ['rateLimits'] })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

    expect((await ui.find({ type: 'Text', text: /gone/ }))?.text).toBe(
      `60% of the 5 hours gone: ${verdict}`,
    )
    expect(await colorOfText(ui, new RegExp(`^${verdict}$`))).toBe(color)
    await ui.unmount()
  })
}

test('an old reading gets no pace line', async ($, on) => {
  engine(on, { stored: savedElsewhere(50, -60) })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await paneTexts($, /gone/)).toBeUndefined()
})

test('the panel Refresh button fetches the current figures', async ($, on) => {
  const live = liveEngine(on, { config: { refresh_interval_minutes: 0 } })
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })

  expect(live.sent.length).toBe(1)
  expect((await ui.find({ type: 'Text', text: /^47%$/ }))?.text).toBe('47%')
  await ui.unmount()
})

test('Compact waits for a second press', async ($, on) => {
  let compactions = 0
  engine(on, {
    context: () => ({ tokens: 150_000, threshold: 200_000 }),
    compact: () => {
      compactions += 1
    },
  })
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const label = async () =>
    ((await ui.find({ key: 'compact' }))?.props as { label?: string } | undefined)?.label

  await ui.press({ key: 'compact' })
  expect(compactions).toBe(0)
  expect(await label()).toBe('Press again to compact')

  await ui.press({ key: 'compact' })
  expect(compactions).toBe(1)
  expect(await label()).toBe('Compact')
  await ui.unmount()
})

test('a first press of Compact lapses after a minute', async ($, on) => {
  let compactions = 0
  const engineSide = engine(on, {
    context: () => ({ tokens: 150_000, threshold: 200_000 }),
    compact: () => {
      compactions += 1
    },
  })
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'compact' })
  await engineSide.advance(MINUTE)
  await ui.press({ key: 'compact' })

  expect(compactions).toBe(0)
  await ui.unmount()
})

test('there is no Compact button before the context is known', async ($, on) => {
  engine(on)
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ key: 'compact' })).toBeUndefined()
  await ui.unmount()
})

test('a Compact that is refused says why', async ($, on) => {
  const said: string[] = []
  on('ui.toast', (_, e) => {
    said.push((e as { text: string }).text)

    return { value: undefined }
  })
  engine(on, {
    context: () => ({ tokens: 150_000, threshold: 200_000 }),
    compact: () => {
      throw new Error('compaction is switched off')
    },
  })
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'compact' })
  await ui.press({ key: 'compact' })

  expect(said.join()).toContain('Could not compact:')
  await ui.unmount()
})

test('a running Compact counts the time and takes both buttons away', async ($, on) => {
  let compactions = 0
  let finish = () => {}
  const engineSide = engine(on, {
    context: () => ({ tokens: 150_000, threshold: 200_000 }),
    compact: () => {
      compactions += 1

      return new Promise<void>(resolve => {
        finish = resolve
      })
    },
  })
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'compact' })
  await ui.press({ key: 'compact' })

  expect(await ui.find({ key: 'refresh' })).toBeUndefined()
  expect(await ui.find({ key: 'compact' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /Compacting/ }))?.text).toBe('Compacting… 0s')

  await engineSide.advance(65_000)
  expect((await ui.find({ type: 'Text', text: /Compacting/ }))?.text).toBe('Compacting… 1m 05s')

  finish()
  await engineSide.advance(1000)
  expect(await ui.find({ type: 'Text', text: /Compacting/ })).toBeUndefined()
  expect((await ui.find({ key: 'refresh' })) !== undefined).toBe(true)
  expect((await ui.find({ key: 'compact' })) !== undefined).toBe(true)
  expect(compactions).toBe(1)
  await ui.unmount()
})

// Six hundred seconds of ticking takes the test longer than the default limit.
test(
  'a Compact that never answers gives the buttons back after ten minutes',
  { timeoutMs: 60_000 },
  async ($, on) => {
    let finish = () => {}
    const engineSide = engine(on, {
      context: () => ({ tokens: 150_000, threshold: 200_000 }),
      compact: () =>
        new Promise<void>(resolve => {
          finish = resolve
        }),
    })
    await startAt35($)

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'compact' })
    await ui.press({ key: 'compact' })
    await engineSide.advance(10 * MINUTE)

    expect((await ui.find({ key: 'refresh' })) !== undefined).toBe(true)
    finish()
    await ui.unmount()
  },
)

/** Compacts, waits out the settling second, and counts the requests it caused. */
async function compactAndCount(
  $: Parameters<TestBody>[0],
  live: ReturnType<typeof liveEngine>,
  input: { trigger: string; agentId?: string },
) {
  const before = live.sent.length
  await $.session.compact({ ...input, messages: SUMMARY } as never)
  await live.advance(1000)

  return live.sent.length - before
}

for (const trigger of ['manual', 'auto'] as const) {
  test(`a ${trigger} compaction is followed by a live check`, async ($, on) => {
    const live = liveEngine(on)
    await startAt35($)

    expect(await compactAndCount($, live, { trigger })).toBe(1)
    expect(await bandPercent($)).toBe('47%')
  })
}

for (const [name, options, input] of [
  ['prepared ahead', {}, { trigger: 'precompute' }],
  ["a subagent's own", {}, { trigger: 'auto', agentId: 'a1' }],
  ['blocked', { blocked: 'a hook said no' }, { trigger: 'manual' }],
  ['with a refresh period of 0', { config: { refresh_interval_minutes: 0 } }, { trigger: 'manual' }],
  ['with live_refresh off', { config: { live_refresh: false } }, { trigger: 'manual' }],
] as const) {
  test(`no live check for a compaction ${name}`, async ($, on) => {
    const live = liveEngine(on, options)
    await startAt35($)

    expect(await compactAndCount($, live, input)).toBe(0)
  })
}

test('a failed check after compacting says nothing and keeps the figures', async ($, on) => {
  const said: string[] = []
  on('ui.toast', (_, e) => {
    said.push((e as { text: string }).text)

    return { value: undefined }
  })
  const live = liveEngine(on, { status: 500 })
  await startAt35($)

  expect(await compactAndCount($, live, { trigger: 'manual' })).toBe(1)
  expect(said).toEqual([])
  expect(await bandPercent($)).toBe('35%')
})

async function planText($: Parameters<TestBody>[0]) {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const line = (await ui.find({ type: 'Text', text: /^Current plan:/ }))?.text
  await ui.unmount()

  return line
}

for (const [type, tier, shown] of [
  ['claude_pro', 'default_claude_ai', 'Current plan: Pro'],
  ['claude_max', 'default_claude_max_5x', 'Current plan: Max 5x'],
  ['claude_max', 'default_claude_max_20x', 'Current plan: Max 20x'],
  ['claude_max', 'default_claude_ai', 'Current plan: Max'],
  ['claude_team', 'default_raven', 'Current plan: Team'],
  ['claude_enterprise', 'default_raven', 'Current plan: Enterprise'],
  ['claude_free', 'default_claude_ai', 'Current plan: N/A'],
  ['something_new', 'default_claude_ai', 'Current plan: N/A'],
] as const) {
  test(`details names ${type} at ${tier} as ${shown}`, async ($, on) => {
    liveEngine(on, { profile: { type, tier } })
    await startAt35($)
    await $.command.run(typed(''))

    expect(await planText($)).toBe(shown)
  })
}

test('an unrecognized plan is asked for only once', async ($, on) => {
  const live = liveEngine(on, { profile: { type: 'something_new' } })
  await startAt35($)

  const ran = await $.command.run(typed(''))
  await $.command.run(typed(''))

  expect(ran.text).toMatch(/^Current plan: N\/A\n/)
  expect(live.asked.length).toBe(1)
})

test('the plan is asked for once a session, when details is first opened', async ($, on) => {
  const live = liveEngine(on)
  await startAt35($)
  expect(live.asked).toEqual([])

  const ran = await $.command.run(typed(''))
  await $.command.run(typed(''))
  await $.command.run(typed('refresh'))

  expect(ran.text).toMatch(/^Current plan: Pro\n/)
  expect(live.asked).toEqual([
    { url: 'https://api.anthropic.com/api/oauth/profile', auth: 'held' },
  ])
})

for (const [name, options, requests] of [
  ['live_refresh off', { config: { live_refresh: false } }, 0],
  ['an API key', { kind: 'api-key' }, 0],
  ['a failed answer', { profile: { status: 500 } }, 1],
] as const) {
  test(`the plan reads N/A with ${name}`, async ($, on) => {
    const live = liveEngine(on, options)
    await startAt35($)
    await $.command.run(typed(''))

    expect(await planText($)).toBe('Current plan: N/A')
    expect(live.asked.length).toBe(requests)
  })
}

// The row's text takes 82 columns at its longest here, as the cases above show.
for (const [columns, apart] of [
  [160, 7],
  [100, 4],
  [83, 1],
  [82, 0],
] as const) {
  test(`at ${columns} columns the buttons stand ${apart} further off`, async ($, on) => {
    engine(on, { context: () => ({ tokens: 50_000, threshold: 200_000 }) })
    await measureBoth($)

    const ui = await $.ui.mount({
      ...BAND,
      props: { ...BAND.props, bodyColumns: columns },
      surface: 'desktop',
    })
    const buttons = (await ui.find({ key: 'buttons' }))?.props as { marginLeft?: number }

    expect(buttons.marginLeft).toBe(apart)
    expect((await ui.find({ type: 'Text', text: /^wk/ }))?.text).toContain('resets in')
    await ui.unmount()
  })
}

const ASKED_ONLY = { config: { refresh_interval_minutes: 0 } }

test('after a refusal nothing more is asked for five minutes', async ($, on) => {
  let status = 429
  const live = liveEngine(on, { ...ASKED_ONLY, status: () => status })
  await startAt35($)

  const first = await $.command.run(typed('refresh'))
  status = 200
  await live.advance(MINUTE)
  const second = await $.command.run(typed('refresh'))
  await $.command.run(typed(''))

  expect(first.text).toContain('Anthropic is limiting checks. Try again in 5m.')
  expect(second.text).toContain('Anthropic is limiting checks. Try again in 4m.')
  expect(live.sent.length).toBe(1)
  expect(await bandPercent($)).toBe('35%')
  expect(await paneTexts($, /limiting/)).toBe('Anthropic is limiting checks. Try again in 4m.')

  await live.advance(4 * MINUTE)
  const third = await $.command.run(typed('refresh'))

  expect(third.text).toContain('Fetched current figures from Anthropic.')
  expect(live.sent.length).toBe(2)
  expect(await paneTexts($, /limiting/)).toBeUndefined()
})

for (const [retryAfter, wait] of [
  ['120', '2m'],
  ['5', '1m'],
  ['86400', '30m'],
  ['soon', '5m'],
] as const) {
  test(`a refusal asking for "${retryAfter}" pauses ${wait}`, async ($, on) => {
    liveEngine(on, { ...ASKED_ONLY, status: 429, headers: { 'retry-after': retryAfter } })
    await startAt35($)

    const ran = await $.command.run(typed('refresh'))

    expect(ran.text).toContain(`Try again in ${wait}.`)
  })
}

test('a refusal seen by another session pauses this one too', async ($, on) => {
  const live = liveEngine(on, ASKED_ONLY)
  await startAt35($)
  live.saved.set('limited-until', NOW + 3 * MINUTE)

  const ran = await $.command.run(typed('refresh'))

  expect(ran.text).toContain('Anthropic is limiting checks. Try again in 3m.')
  expect(live.sent.length).toBe(0)
})

test('the panel Refresh button says that checks are limited', async ($, on) => {
  const said: string[] = []
  on('ui.toast', (_, e) => {
    said.push((e as { text: string }).text)

    return { value: undefined }
  })
  liveEngine(on, { ...ASKED_ONLY, status: 429 })
  await startAt35($)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })

  expect(said).toEqual(['Anthropic is limiting checks. Try again in 5m.'])
  await ui.unmount()
})

test('another kind of failure does not pause checks', async ($, on) => {
  const live = liveEngine(on, { ...ASKED_ONLY, status: 500 })
  await startAt35($)

  await $.command.run(typed('refresh'))
  await $.command.run(typed('refresh'))

  expect(live.sent.length).toBe(2)
})

/** `/plan-usage-indicator <args>` as typed in the composer. */
function typed(args: string) {
  return {
    command: 'plan-usage-indicator',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  } as const
}
