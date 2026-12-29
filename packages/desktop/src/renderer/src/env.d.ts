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
      onDatasourcesTablesUpdated: (
        callback: (payload: {
          database: string
          tables: {
            name: string
            rowCount: number
            title?: string
            description?: string
          }[]
        }) => void,
      ) => () => void
      onTasksChanged: (
        callback: (tasks: {
          id: string
          name: string
          description: string
          category: string
          command: string
          args: string[]
          cwd: string | null
          timeoutSecs: number
          enabled: boolean
          running: boolean
          lastRun: {
            id: number
            taskId: string
            status: string
            startedAt: string
            finishedAt: string | null
            exitCode: number | null
            pid: number | null
            logPath: string | null
            progressDone: number
            progressTotal: number
            progressNote: string | null
            err: string | null
          } | null
        }[]) => void,
      ) => () => void
      onDashboardCardsChanged: (
        callback: (
          cards: {
            id: string
            title: string
            description: string
            colSpan: number
            height: number
            kind: 'sql'
            database: string
            sql: string
            limit: number
            display: 'metric' | 'table' | 'line' | 'bar'
            template: string
            refreshSecs: number
            createdAt: string
            updatedAt: string
          }[],
        ) => void,
      ) => () => void
      appearanceInitial: () => {
        theme: 'light' | 'dark' | 'system'
        effective: 'light' | 'dark'
      }
      onAppearanceChanged: (
        callback: (state: {
          theme: 'light' | 'dark' | 'system'
          effective: 'light' | 'dark'
        }) => void,
      ) => () => void
    }
  }
}

export {}
