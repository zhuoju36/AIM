#!/usr/bin/env node
/**
 * Desktop packaging staging script:
 *  1. Stages the thin Electron shell into `stage/app/` (`dist/` + `build/` + standalone package.json);
 *  2. Deploys flattened `@aim/cli` production bundle into `stage/resources/daemon/` via
 *     `pnpm --config.node-linker=hoisted deploy --prod --legacy` and asserts zero symlinks;
 *  3. Copies `apps/web/dist/` static assets into `stage/resources/web/`.
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(scriptDir, '..')
const repoRoot = resolve(packageRoot, '../..')

const argv = process.argv.slice(2)
const versionIndex = argv.indexOf('--version')
const versionOverride =
  (versionIndex !== -1 ? argv[versionIndex + 1] : undefined)?.trim() ||
  process.env['AIM_DESKTOP_VERSION']?.trim()

const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
const version = versionOverride || pkg.version

const desktopDistDir = join(packageRoot, 'dist')
if (!existsSync(join(desktopDistDir, 'main.js'))) {
  throw new Error('[aim-desktop] Missing apps/desktop/dist/main.js. Run `pnpm build` first.')
}

const webDistDir = join(repoRoot, 'apps', 'web', 'dist')
if (!existsSync(join(webDistDir, 'index.html'))) {
  throw new Error('[aim-desktop] Missing apps/web/dist/index.html. Run `pnpm build` first.')
}

const stageRoot = join(packageRoot, 'stage')
const appStage = join(stageRoot, 'app')
const daemonStage = join(stageRoot, 'resources', 'daemon')
const webStage = join(stageRoot, 'resources', 'web')

rmSync(stageRoot, { recursive: true, force: true })
mkdirSync(appStage, { recursive: true })
mkdirSync(webStage, { recursive: true })

cpSync(desktopDistDir, join(appStage, 'dist'), { recursive: true })
cpSync(join(packageRoot, 'build'), join(appStage, 'build'), { recursive: true })
cpSync(webDistDir, webStage, { recursive: true })

for (const legalFile of ['LICENSE', 'README.md']) {
  const src = join(repoRoot, legalFile)
  if (existsSync(src)) {
    cpSync(src, join(appStage, legalFile))
  }
}

writeFileSync(
  join(appStage, 'package.json'),
  `${JSON.stringify(
    {
      name: 'aim-desktop-app',
      productName: 'AIM',
      version,
      private: true,
      description: pkg.description,
      license: pkg.license,
      author: pkg.author,
      type: 'module',
      main: 'dist/main.js',
    },
    null,
    2,
  )}\n`,
  'utf8',
)

const runPnpm = (args) => {
  const cmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  execFileSync(cmd, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
}

const sanitizeAndVerifyStageDir = (stageDir, requiredRelativeFiles) => {
  const nodeModulesDir = join(stageDir, 'node_modules')
  rmSync(join(nodeModulesDir, '.bin'), { recursive: true, force: true })
  rmSync(join(nodeModulesDir, '.pnpm'), { recursive: true, force: true })

  const findSymlinks = (dir) => {
    if (!existsSync(dir)) return []
    const hits = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        hits.push(fullPath)
      } else if (entry.isDirectory()) {
        hits.push(...findSymlinks(fullPath))
      }
    }
    return hits
  }

  const symlinks = findSymlinks(stageDir)
  if (symlinks.length > 0) {
    throw new Error(
      `[aim-desktop] Unflattened symlinks found in ${stageDir} (breaks Windows packaging):\n${symlinks.slice(0, 10).join('\n')}`,
    )
  }

  for (const rel of requiredRelativeFiles) {
    const abs = join(stageDir, rel)
    if (!existsSync(abs)) {
      throw new Error(`[aim-desktop] Staging verification failed, missing: ${abs}`)
    }
  }
}

console.log('[aim-desktop] Deploying flattened @aim/cli daemon -> stage/resources/daemon')
runPnpm([
  '--config.node-linker=hoisted',
  '--filter',
  '@aim/cli',
  'deploy',
  '--prod',
  '--legacy',
  daemonStage,
])

sanitizeAndVerifyStageDir(daemonStage, [
  join('dist', 'desktop-daemon.js'),
  join('node_modules', '@aim', 'core', 'package.json'),
  join('node_modules', '@aim', 'plugin-im', 'package.json'),
  join('node_modules', '@aim', 'plugin-ai', 'package.json'),
  join('node_modules', '@aim', 'plugin-web', 'package.json'),
  join('node_modules', '@aim', 'plugin-transport-p2p', 'package.json'),
  join('node_modules', 'cordis', 'package.json'),
  join('node_modules', '@number0', 'iroh', 'package.json'),
])

console.log(`[aim-desktop] Staging complete (version=${version}): ${stageRoot}`)
