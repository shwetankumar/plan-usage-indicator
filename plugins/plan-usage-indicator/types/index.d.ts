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
      tick: number
      isHidden: boolean
      colors: Colors
      refreshMinutes: number
    }
  }
}
