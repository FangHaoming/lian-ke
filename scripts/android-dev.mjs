import { existsSync, mkdirSync, openSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import process from 'node:process'

const root = process.cwd()
if (Number(process.versions.node.split('.')[0]) < 22) {
  const candidates = []
  for (const [directory, suffix] of [
    [join(homedir(), '.nvm/versions/node'), 'bin/node'],
    [join(homedir(), '.local/share/fnm/node-versions'), 'installation/bin/node'],
  ]) {
    if (!existsSync(directory)) continue
    for (const version of readdirSync(directory).filter((v) => /^v?22\./.test(v)).sort().reverse())
      candidates.push(join(directory, version, suffix))
  }
  const node22 = candidates.find((candidate) => existsSync(candidate))
  if (!node22) throw new Error('Node.js 22 is required. Select Node 22 and run again.')
  const result = spawnSync(node22, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
  })
  process.exit(result.status ?? 1)
}
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(root, '.local/android-sdk')
const javaHome = process.env.LIANKE_JAVA_HOME || process.env.JAVA_HOME || join(root, '.local/jdk21/Contents/Home')
const adb = join(sdk, 'platform-tools/adb')
const emulatorBin = join(sdk, 'emulator/emulator')
const avd = process.env.LIANKE_AVD || 'lianke-e2e'
const headed = !process.argv.includes('--headless')
const port = process.env.LIANKE_DEV_PORT || '5173'
const env = {
  ...process.env,
  ANDROID_HOME: process.env.ANDROID_HOME || sdk,
  ANDROID_SDK_ROOT: process.env.ANDROID_SDK_ROOT || sdk,
  ANDROID_AVD_HOME: process.env.ANDROID_AVD_HOME || join(root, '.local/android-avd'),
  JAVA_HOME: javaHome,
  PATH: `${join(javaHome, 'bin')}:${process.env.PATH || ''}`,
  CAPACITOR_BUILD: '1',
}
const reportDir = join(root, '.local/android-dev')
mkdirSync(reportDir, { recursive: true })
const emulatorLog = join(reportDir, 'emulator.log')

if (!existsSync(adb) || !existsSync(emulatorBin)) {
  throw new Error(`Android SDK not ready: ${sdk}. Run test:android-setup first.`)
}

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10000, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr || `${command} failed`)
  return result.stdout.trim()
}

const findDevice = () => {
  try {
    return run(adb, ['devices'])
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .find(([id, state]) => state === 'device' && id.startsWith('emulator-'))?.[0]
  } catch {
    return undefined
  }
}

let serial = findDevice()
let emulator
if (!serial) {
  console.log(`No running emulator found; starting ${avd} in ${headed ? 'headed' : 'headless'} mode...`)
  const args = ['-avd', avd, '-no-snapshot', '-no-boot-anim', '-no-audio', '-gpu', 'swiftshader']
  if (!headed) args.push('-no-window')
  const log = openSync(emulatorLog, 'w')
  emulator = spawn(emulatorBin, args, { env, stdio: ['ignore', log, log], detached: false })
  emulator.on('error', (error) => console.error(`Failed to start emulator: ${error.message}`))
  const deadline = Date.now() + 180000
  let lastNotice = 0
  while (Date.now() < deadline) {
    try {
      serial = findDevice()
      if (serial && run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed']) === '1') break
    } catch {}
    if (Date.now() - lastNotice > 5000) {
      console.log('Waiting for Android emulator boot...')
      lastNotice = Date.now()
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
if (!serial) throw new Error(`Emulator ${avd} did not become ready; see ${emulatorLog}`)

console.log(`Using ${serial}; starting Capacitor live reload on port ${port}.`)
run(adb, ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`])
const webRoot = join(root, 'apps/web')
const androidRoot = join(root, 'apps/android')
const cap = join(androidRoot, 'node_modules/@capacitor/cli/bin/capacitor')
const vite = join(webRoot, 'node_modules/vite/bin/vite.js')
const viteProcess = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', port], {
  cwd: webRoot,
  stdio: 'inherit',
  env,
})
await new Promise((resolve, reject) => {
  const deadline = Date.now() + 30000
  const check = async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`)
      if (response.ok) return resolve()
    } catch {}
    if (Date.now() >= deadline) return reject(new Error(`Vite did not start on port ${port}`))
    setTimeout(check, 250)
  }
  check()
})
const child = spawn(
  process.execPath,
  [
    cap,
    'run',
    'android',
    '--live-reload',
    '--host',
    'localhost',
    '--port',
    port,
    '--forwardPorts',
    `${port}:${port}`,
    '--target',
    serial,
  ],
  {
  cwd: androidRoot,
  stdio: 'inherit',
  env: { ...env, CAPACITOR_DEV_SERVER_PORT: port },
  },
)

const cleanup = () => {
  if (child.exitCode === null) child.kill('SIGINT')
  if (viteProcess.exitCode === null) viteProcess.kill('SIGTERM')
  if (emulator && serial) {
    try { run(adb, ['-s', serial, 'emu', 'kill']) } catch {}
  }
}
process.on('SIGINT', cleanup)
process.on('SIGTERM', cleanup)
child.on('exit', (code) => {
  cleanup()
  process.exit(code ?? 1)
})
