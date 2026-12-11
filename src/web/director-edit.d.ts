export function applyDirectorEditCommands(current: any, batch: any): any
export function installDirectorEdit(options: {
  root: HTMLElement
  host: any
  getScene: () => any
  getRevision?: () => number
  apply: (edit: any) => Promise<void> | void
  save?: () => Promise<boolean> | boolean
  status: (message: string, error?: boolean) => void
}): { open?: () => void; destroy: () => void }
