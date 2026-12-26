declare global {
  interface Window {
    holdwell?: {
      mcpStatus: () => Promise<{ endpoint: string | null }>
      appInfo: () => Promise<{ version: string }>
      dispatch: (name: string, input?: unknown) => Promise<unknown>
      onMcpStatusChanged: (
        callback: (status: { endpoint: string | null }) => void,
      ) => () => void
      onSettingsNavigate: (
        callback: (section: string) => void,
      ) => () => void
    }
  }
}

export {}
