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

declare module 'claude-code' {
  interface PluginState {
    'plan-usage': {
      reading: Shaped<UsageReading | null>
      tick: number
      isHidden: boolean
    }
  }
}
