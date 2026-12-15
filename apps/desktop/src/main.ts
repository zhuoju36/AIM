import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, Menu, Notification, shell, Tray } from 'electron'

interface DaemonMessage {
  type?: string
  url?: string
  nodeId?: string
  ticket?: string
  title?: string
  reason?: string
  error?: string
}

const singleLock = app.requestSingleInstanceLock()
if (!singleLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let daemonProc: ChildProcess | null = null
let daemonLogs: string[] = []
let appUrl: string | null = null
let isQuitting = false

function resolvePaths(): { daemonEntry: string; webDir: string; iconPath: string } {
  const here = path.dirname(fileURLToPath(import.meta.url))
  if (app.isPackaged) {
    return {
      daemonEntry: path.join(process.resourcesPath, 'daemon', 'dist', 'desktop-daemon.js'),
      webDir: path.join(process.resourcesPath, 'web'),
      iconPath: path.join(here, '..', 'build', 'icon.png'),
    }
  }
  const repoRoot = path.resolve(here, '../../..')
  return {
    daemonEntry: path.join(repoRoot, 'packages', 'cli', 'dist', 'desktop-daemon.js'),
    webDir: path.join(repoRoot, 'apps', 'web', 'dist'),
    iconPath: path.join(here, '..', 'build', 'icon.png'),
  }
}

function appendLog(line: string) {
  daemonLogs.push(line)
  if (daemonLogs.length > 80) {
    daemonLogs = daemonLogs.slice(-80)
  }
}

function showMainWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  mainWindow.show()
  mainWindow.focus()
}

async function startDaemon(): Promise<string> {
  const { daemonEntry, webDir } = resolvePaths()
  if (!fs.existsSync(daemonEntry)) {
    throw new Error(`AIM daemon entrypoint not found: ${daemonEntry}`)
  }
  const dataDir = path.join(app.getPath('userData'), 'aim-node')
  fs.mkdirSync(dataDir, { recursive: true })

  return await new Promise<string>((resolve, reject) => {
    let settled = false
    const args = [daemonEntry, '--data', dataDir, '--web', '0']
    if (fs.existsSync(path.join(webDir, 'index.html'))) {
      args.push('--static', webDir)
    }

    const child = spawn(process.execPath, args, {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    daemonProc = child

    child.stdout?.on('data', (chunk: Buffer) => {
      appendLog(chunk.toString('utf8').trimEnd())
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      appendLog(chunk.toString('utf8').trimEnd())
    })

    child.on('message', (msg: DaemonMessage) => {
      if (msg.type === 'ready' && msg.url && !settled) {
        settled = true
        appUrl = msg.url
        resolve(msg.url)
        return
      }
      if (msg.type === 'error' && !settled) {
        settled = true
        reject(new Error(msg.error ?? 'AIM daemon startup error'))
        return
      }
      if (msg.type === 'approval-requested') {
        if (Notification.isSupported() && (!mainWindow || !mainWindow.isFocused())) {
          const note = new Notification({
            title: `AIM 待你拍板：${msg.title ?? '协作会话'}`,
            body: msg.reason ?? '请打开 AIM 控制台审批或接管对话。',
          })
          note.on('click', showMainWindow)
          note.show()
        }
      }
    })

    child.once('exit', (code, signal) => {
      daemonProc = null
      if (!settled) {
        settled = true
        reject(
          new Error(
            `AIM local daemon exited prematurely (code=${code}, signal=${signal})\n\n${daemonLogs.join('\n')}`,
          ),
        )
        return
      }
      if (!isQuitting) {
        dialog.showErrorBox(
          'AIM 本地节点异常退出',
          `退出码: ${code ?? signal}\n\n${daemonLogs.slice(-20).join('\n')}`,
        )
        app.quit()
      }
    })
  })
}

async function stopDaemon(): Promise<void> {
  const proc = daemonProc
  if (!proc) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL')
      } catch {
        // ignore
      }
      resolve()
    }, 4000)

    proc.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })

    try {
      proc.send({ type: 'shutdown' })
    } catch {
      proc.kill('SIGTERM')
    }
  })
}

function createWindow(url: string, iconPath: string) {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'AIM — P2P AI Collaboration IM',
    backgroundColor: '#0c1016',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.once('ready-to-show', () => {
    win.show()
  })

  win.on('close', (event: { preventDefault(): void }) => {
    if (!isQuitting && process.platform === 'darwin') {
      event.preventDefault()
      win.show()
      app.quit()
    }
  })

  mainWindow = win
  void win.loadURL(url)
}

function setupTrayAndMenu(iconPath: string) {
  const menu = Menu.buildFromTemplate([
    {
      label: 'AIM',
      submenu: [
        { label: '显示主窗口', click: showMainWindow },
        {
          label: '在浏览器打开控制台',
          click: () => {
            if (appUrl) void shell.openExternal(appUrl)
          },
        },
        { type: 'separator' },
        {
          label: '退出 AIM',
          accelerator: 'CmdOrCtrl+Q',
          click: () => {
            isQuitting = true
            app.quit()
          },
        },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
  ])
  Menu.setApplicationMenu(menu)

  if (fs.existsSync(iconPath)) {
    tray = new Tray(iconPath)
    tray.setToolTip('AIM — P2P AI Collaboration IM')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开 AIM 控制台', click: showMainWindow },
        { type: 'separator' },
        {
          label: '退出',
          click: () => {
            isQuitting = true
            app.quit()
          },
        },
      ]),
    )
    tray.on('click', showMainWindow)
  }
}

app.on('second-instance', () => {
  showMainWindow()
})

app.on('before-quit', () => {
  isQuitting = true
})

app.on('will-quit', (event: { preventDefault(): void }) => {
  if (daemonProc) {
    event.preventDefault()
    void stopDaemon().finally(() => {
      tray?.destroy()
      tray = null
      app.quit()
    })
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

void app.whenReady().then(async () => {
  const { iconPath } = resolvePaths()
  try {
    const url = await startDaemon()
    setupTrayAndMenu(iconPath)
    createWindow(url, iconPath)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    dialog.showErrorBox('AIM 启动失败', message)
    isQuitting = true
    app.quit()
  }
})
