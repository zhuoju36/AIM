declare namespace NodeJS {
  interface Process {
    resourcesPath: string
  }
}

declare module 'electron' {
  export interface BrowserWindowConstructorOptions {
    width?: number
    height?: number
    minWidth?: number
    minHeight?: number
    title?: string
    icon?: string
    backgroundColor?: string
    show?: boolean
    webPreferences?: {
      contextIsolation?: boolean
      nodeIntegration?: boolean
      sandbox?: boolean
    }
  }

  export class BrowserWindow {
    constructor(options?: BrowserWindowConstructorOptions)
    static getAllWindows(): BrowserWindow[]
    loadURL(url: string): Promise<void>
    show(): void
    focus(): void
    isMinimized(): boolean
    isFocused(): boolean
    restore(): void
    on(event: string, listener: (...args: any[]) => void): this
    once(event: string, listener: (...args: any[]) => void): this
  }

  export class Menu {
    static buildFromTemplate(template: Array<Record<string, unknown>>): Menu
    static setApplicationMenu(menu: Menu | null): void
  }

  export class Tray {
    constructor(image: string)
    setToolTip(toolTip: string): void
    setContextMenu(menu: Menu | null): void
    on(event: string, listener: () => void): this
    destroy(): void
  }

  export class Notification {
    static isSupported(): boolean
    constructor(options: { title: string; body: string })
    show(): void
    on(event: string, listener: () => void): this
  }

  export const app: {
    isPackaged: boolean
    getPath(name: 'userData' | 'logs'): string
    requestSingleInstanceLock(): boolean
    whenReady(): Promise<void>
    quit(): void
    on(event: string, listener: (...args: any[]) => void): void
  }

  export const dialog: {
    showErrorBox(title: string, content: string): void
  }

  export const shell: {
    openExternal(url: string): Promise<void>
  }
}
