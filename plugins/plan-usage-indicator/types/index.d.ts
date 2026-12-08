export type UsageWindow = {
  /** `five_hour`, `seven_day`, or a gateway's `spend_limit`. */
  kind: string
  /** 0 to 100, at most one decimal; past 100 on an exceeded spend limit. */
  percentUsed: number
  /** ISO 8601; absent when the window reported none. */
  resetsAt?: string
}

export type UsageReading = {
  windows: UsageWindow[]
  /** When this reading was taken, in `$.clock.now()` milliseconds. */
  at: number
}

/** Where the weekly limit went, from the last live check. */
export type Breakdown = {
  /** Points of the weekly limit used by each place Claude is used. */
  rows: { label: string; percent: number }[]
  /** A model's own weekly limit, for an account that reports one. */
  models: { label: string; percentUsed: number }[]
  /** When it was fetched, in `$.clock.now()` milliseconds. */
  at: number
  /** ISO 8601; when the week it describes ends. */
  endsAt?: string
}

/** How full this session's context is, measured to where it compacts. */
export type ContextReading = {
  tokens: number
  /** Where auto-compaction runs, or the whole window with it off. */
  limit: number
  isAutoCompact: boolean
  /** Counted on this machine, as no reply has measured the context yet. */
  isEstimate: boolean
}

/** The panel action under way; its buttons are away while one is. */
export type Working = {
  kind: 'refresh' | 'compact'
  /** When it was pressed, in `$.clock.now()` milliseconds. */
  since: number
}

/** The colours in use, every name already resolved to a `#RRGGBB` value. */
export type Colors = {
  percent: { low: string; medium: string; high: string }
  /** By window kind; a kind with no entry keeps the default text colour. */
  countdown: Record<string, string>
}

declare module 'claude-code' {
  interface PluginState {
    'plan-usage-indicator': {
      reading: Shaped<UsageReading | null>
      plan: Shaped<string | null>
      limitedUntil: number
      tick: number
      isHidden: boolean
      colors: Colors
      refreshMinutes: number
      isLive: boolean
      breakdown: Shaped<Breakdown | null>
      context: Shaped<ContextReading | null>
      isCompactArmed: boolean
      working: Shaped<Working | null>
    }
  }
}
