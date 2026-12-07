import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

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

/** Nothing sits beneath the plugin: each of these stands for the engine. */
function engine(
  on: On,
  options?: { stored?: unknown; colors?: () => string },
) {
  const clock = mock.clock(on, { now: NOW })
  // colors.json beside the mod: absent unless the test supplies one.
  on('fs.read', () => ({ value: options?.colors?.() ?? '{}' }))
  mock.store(
    on,
    options?.stored === undefined ? {} : { 'last-reading': options.stored },
  )
  on('command.register', () => ({ value: { command: 'plan-usage-indicator' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: { startedAt: NOW, context: CONTEXT, rateLimits: [] },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  return clock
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
async function measureBoth($: Parameters<Parameters<typeof test>[1]>[0]) {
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

test('colors.json sets each option, by palette name or hex code', async ($, on) => {
  engine(on, {
    colors: () =>
      JSON.stringify({
        percent: { low: 'Cyan', medium: '#ff8800', high: 'magenta' },
        countdown: { five_hour: 'gold', seven_day: '#112233' },
      }),
  })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await colorOfText(ui, /^20%$/)).toBe('#4DD8F0')
  expect(await colorOfText(ui, /^90%$/)).toBe('#FF6EDC')
  expect(await colorOfText(ui, /^2h$/)).toBe('#FFD24D')
  expect(await colorOfText(ui, /^3d 5h$/)).toBe('#112233')
  await ui.unmount()
})

test('a value it cannot read keeps its default; none drops a countdown colour', async ($, on) => {
  engine(on, {
    colors: () =>
      JSON.stringify({
        percent: { low: 'not-a-colour', high: 42 },
        countdown: { five_hour: 'none', seven_day: '#12345' },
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
  engine(on, { colors: () => '{ this is not json' })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(await colorOfText(ui, /^20%$/)).toBe('#4FD96A')
  expect(await colorOfText(ui, /^2h$/)).toBe('#C8A2C8')
  await ui.unmount()
})

test('an edit to colors.json shows on the next minute', async ($, on) => {
  let text = '{}'
  const clock = engine(on, { colors: () => text })
  await measureBoth($)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await colorOfText(ui, /^20%$/)).toBe('#4FD96A')

  text = JSON.stringify({ percent: { low: 'orchid' } })
  await clock.advance(60_000)

  expect(await colorOfText(ui, /^20%$/)).toBe('#E08AEA')
  await ui.unmount()
})
