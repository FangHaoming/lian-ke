import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  symlinkSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Codex's shell may select an older Node even when the project's Node 22 is installed.
if (typeof globalThis.WebSocket !== 'function') {
  const candidates = []
  for (const [directory, suffix] of [
    [join(homedir(), '.nvm/versions/node'), 'bin/node'],
    [join(homedir(), '.local/share/fnm/node-versions'), 'installation/bin/node'],
  ]) {
    if (existsSync(directory)) {
      for (const version of readdirSync(directory)
        .filter((v) => /^v?22\./.test(v))
        .sort()
        .reverse()) {
        candidates.push(join(directory, version, suffix))
      }
    }
  }
  const node = candidates.find((candidate) => existsSync(candidate))
  if (!node) throw Error('Node.js 22 is required. Select Node 22 and run this command again.')
  try {
    execFileSync(node, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      stdio: 'inherit',
    })
  } catch (error) {
    process.exit(error.status || 1)
  }
  process.exit(0)
}

// Builds a disposable copy of the current working tree, including uncommitted fixes.
// This runner intentionally never uses Live Reload: E2E must exercise the
// packaged APK and the real native WebView asset lifecycle.
// The installed package and all data resets are confined to com.fanghaoming.lianke.e2e.
const root = fileURLToPath(new URL('../../', import.meta.url))
const work = join(root, '.local/android-e2e')
const source = join(work, 'source')
const reportDir = join(work, 'reports', new Date().toISOString().replace(/[:.]/g, '-'))
const sdk =
  process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(root, '.local/android-sdk')
const javaHome =
  process.env.LIANKE_JAVA_HOME || process.env.JAVA_HOME || join(root, '.local/jdk21/Contents/Home')
const adb = join(sdk, 'platform-tools/adb')
const pkg = 'com.fanghaoming.lianke.e2e'
const reuseDevice = process.argv.includes('--reuse-device')
const headed = process.argv.includes('--headed') || process.argv.includes('--non-headless')
const stopDevice = process.argv.includes('--stop-device')
const keepDeviceOnFailure = process.argv.includes('--keep-device-on-failure')
const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  LIANKE_E2E: '1',
  CAPACITOR_BUILD: '1',
  GRADLE_USER_HOME: join(root, '.local/gradle'),
  ANDROID_USER_HOME: join(root, '.local/android-user'),
  ANDROID_AVD_HOME: join(root, '.local/android-avd'),
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: options.timeout ?? 120000,
    killSignal: 'SIGTERM',
    ...options,
  })
let serial, client, fixture, forwardPort, emulator
let phase = 'initializing'
const results = []
let runPassed = false
mkdirSync(reportDir, { recursive: true })
function record(name, details = {}) {
  results.push({ name, ...details })
  console.log(`PASS ${name}`)
}
async function until(label, action, timeout = 60000) {
  const deadline = Date.now() + timeout
  let error
  while (Date.now() < deadline) {
    try {
      const result = await action()
      if (result) return result
    } catch (e) {
      error = e
    }
    await pause(500)
  }
  throw Error(`Timeout: ${label}${error ? `: ${error.message}` : ''}`)
}
function device(...args) {
  return run(adb, ['-s', serial, ...args], { timeout: 30000 }).trim()
}

async function waitForPackageManager() {
  await until(
    'Android Package Manager ready',
    () => {
      try {
        return device('shell', 'pm', 'path', 'android').includes('package:')
      } catch {
        return false
      }
    },
    120000,
  )
}

function resetAdbServer() {
  try {
    run(adb, ['kill-server'], { timeout: 10000 })
  } catch {}
  run(adb, ['start-server'], { timeout: 30000 })
}

async function installE2eApk(apk) {
  await waitForPackageManager()
  let lastError
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      device('install', '-r', '-g', apk)
      return
    } catch (error) {
      lastError = error
      console.warn(`APK installation attempt ${attempt}/3 failed; restarting ADB…`)
      try {
        run(adb, ['kill-server'], { timeout: 10000 })
        run(adb, ['start-server'], { timeout: 30000 })
      } catch {}
      await pause(2000 * attempt)
      await waitForPackageManager()
    }
  }
  throw lastError
}

function findRunningDedicatedEmulator(avd) {
  return run(adb, ['devices'])
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([id, state]) => state === 'device' && id.startsWith('emulator-'))
    .find(([id]) => {
      try {
        return (
          run(adb, ['-s', id, 'emu', 'avd', 'name'], { timeout: 5000 }).trim().split('\n')[0] ===
          avd
        )
      } catch {
        return false
      }
    })?.[0]
}

async function launchDedicatedEmulator(avd) {
  const emulatorBin = join(sdk, 'emulator/emulator')
  const out = await import('node:fs').then(({ openSync }) =>
    openSync(join(reportDir, 'emulator.log'), 'w'),
  )
  const emulatorArgs = [
    '-avd',
    avd,
    '-no-snapshot',
    '-no-boot-anim',
    '-no-audio',
    '-gpu',
    'swiftshader',
    '-memory',
    '4096',
    '-cores',
    '4',
  ]
  if (!headed) emulatorArgs.push('-no-window')
  emulator = spawn(emulatorBin, emulatorArgs, { env, stdio: ['ignore', out, out] })
  let launchError
  emulator.on('error', (error) => {
    launchError = error
  })
  return until(
    'emulator online',
    () => {
      if (launchError) throw launchError
      if (emulator.exitCode !== null)
        throw Error(`Emulator exited ${emulator.exitCode}; see emulator.log`)
      return run(adb, ['devices'])
        .split('\n')
        .slice(1)
        .map((line) => line.trim().split(/\s+/))
        .find(([id, state]) => state === 'device' && id.startsWith('emulator-'))?.[0]
    },
    180000,
  )
}

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', ({ data }) => {
      const message = JSON.parse(String(data))
      const pending = this.pending.get(message.id)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pending.delete(message.id)
      if (message.error) pending.reject(Error(JSON.stringify(message.error)))
      else pending.resolve(message.result)
    })
    ws.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(Error('WebView disconnected'))
      }
      this.pending.clear()
    })
  }
  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(Error(`CDP timeout: ${method}`))
      }, 60000)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails))
    return result.result?.value
  }
  close() {
    this.ws.close()
  }
}
async function attach() {
  client?.close()
  if (forwardPort) {
    device('forward', '--remove', `tcp:${forwardPort}`)
    forwardPort = null
  }
  return until('attach Android WebView', async () => {
    const pid = device('shell', 'pidof', pkg).split(' ')[0]
    if (!pid) return false
    // Capacitor may recreate the WebView immediately after Activity launch.
    // Do not attach to a target whose process is still changing.
    await pause(500)
    if (device('shell', 'pidof', pkg).split(' ')[0] !== pid) {
      if (forwardPort) {
        device('forward', '--remove', `tcp:${forwardPort}`)
        forwardPort = null
      }
      return false
    }
    if (!forwardPort)
      forwardPort = device('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`)
    const pages = await fetch(`http://127.0.0.1:${forwardPort}/json/list`, {
      signal: AbortSignal.timeout(2000),
    }).then((r) => r.json())
    const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl)
    if (!page) return false
    const url = new URL(page.webSocketDebuggerUrl)
    url.host = `127.0.0.1:${forwardPort}`
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })
    client = new CDP(ws)
    return true
  })
}
async function screenshot(name) {
  writeFileSync(
    join(reportDir, `${name}.png`),
    run(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], { encoding: 'buffer' }),
  )
}
async function start() {
  device('shell', 'am', 'start', '-n', `${pkg}/com.fanghaoming.lianke.MainActivity`)
  await pause(1000)
  await attach()
  await until(
    'render app',
    async () => {
      try {
        return await client.evaluate(
          'Boolean(window.Capacitor && document.querySelector("button"))',
        )
      } catch (error) {
        // A headed emulator can leave the first DevTools socket connected while
        // Chromium is still blocked during startup. Reconnect instead of
        // retrying Runtime.evaluate on the same unhealthy socket.
        client?.close()
        client = null
        await attach()
        throw error
      }
    },
    180000,
  )
}
async function restart() {
  client?.close()
  client = null
  device('shell', 'am', 'force-stop', pkg)
  await start()
}
const marker = () =>
  client.evaluate('document.querySelector("meta[name=lianke-e2e-version]")?.content')
async function downloadPage() {
  if (await client.evaluate('location.pathname !== "/download"')) {
    await client.evaluate('location.href = location.origin + "/download"; true')
  }
  await until('download page button', () =>
    client.evaluate('Boolean(document.querySelector(".download-manual-update:not(:disabled)"))'),
  )
}
async function clickUpdate() {
  await client.evaluate('document.querySelector(".download-manual-update").click(); true')
}

try {
  assert.ok(typeof WebSocket === 'function', 'Use Node.js 22 or newer (global WebSocket required)')
  if (!process.argv.includes('--prepare-only'))
    assert.ok(existsSync(adb), `Android SDK not ready: ${sdk}`)
  if (stopDevice) {
    const requestedAvd = process.env.LIANKE_AVD || 'lianke-e2e'
    let runningSerial = process.env.ANDROID_SERIAL || findRunningDedicatedEmulator(requestedAvd)
    if (!runningSerial) {
      resetAdbServer()
      runningSerial = process.env.ANDROID_SERIAL || findRunningDedicatedEmulator(requestedAvd)
    }
    if (!runningSerial) {
      console.log(`Dedicated emulator ${requestedAvd} is not running.`)
      process.exit(0)
    }
    run(adb, ['-s', runningSerial, 'emu', 'kill'], { timeout: 30000 })
    console.log(`Stopped dedicated emulator ${requestedAvd} (${runningSerial}).`)
    process.exit(0)
  }
  assert.ok(existsSync(join(javaHome, 'bin/javac')), `JDK not ready: ${javaHome}`)
  if (reuseDevice) {
    const requestedAvd = process.env.LIANKE_AVD || 'lianke-e2e'
    let readySerial = process.env.ANDROID_SERIAL || findRunningDedicatedEmulator(requestedAvd)
    if (!readySerial) {
      resetAdbServer()
      readySerial = process.env.ANDROID_SERIAL || findRunningDedicatedEmulator(requestedAvd)
    }
    if (readySerial) {
      if (headed) {
        console.log(
          `Running emulator ${readySerial} may be headless; restarting ${requestedAvd} in headed mode.`,
        )
        run(adb, ['-s', readySerial, 'emu', 'kill'], { timeout: 30000 })
        await until('dedicated emulator stopped', () => !findRunningDedicatedEmulator(requestedAvd), 30000)
        serial = await launchDedicatedEmulator(requestedAvd)
      } else {
        console.log(
          `Reusing running emulator ${readySerial}; APK will still be rebuilt and installed.`,
        )
        serial = readySerial
      }
    } else {
      console.log(
        `Dedicated emulator ${requestedAvd} is not running; it will be started automatically.`,
      )
      serial = await launchDedicatedEmulator(requestedAvd)
    }
  }
  rmSync(source, { recursive: true, force: true })
  mkdirSync(source, { recursive: true })
  const files = run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter(Boolean)
  for (const path of files) {
    if (path.startsWith('.git/') || !existsSync(join(root, path))) continue
    mkdirSync(dirname(join(source, path)), { recursive: true })
    copyFileSync(join(root, path), join(source, path))
  }
  symlinkSync(join(root, 'node_modules'), join(source, 'node_modules'), 'dir')
  const webRoot = join(source, 'apps/web')
  const androidRoot = join(source, 'apps/android')
  // The workspace package dependencies live in package-local node_modules;
  // linking only the workspace root leaves Vite and Capacitor unavailable in
  // the disposable copy.
  symlinkSync(join(root, 'apps/web/node_modules'), join(webRoot, 'node_modules'), 'dir')
  symlinkSync(join(root, 'apps/android/node_modules'), join(androidRoot, 'node_modules'), 'dir')
  const configPath = join(androidRoot, 'capacitor.config.json')
  const config = JSON.parse(readFileSync(configPath))
  config.android = { ...config.android, allowMixedContent: true, webContentsDebuggingEnabled: true }
  config.server = { androidScheme: 'http' }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  phase = 'building-web-and-apk'
  console.log('Building isolated E2E app...')
  run(process.execPath, [join(webRoot, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: webRoot,
    stdio: 'inherit',
  })
  const dist = join(webRoot, 'dist')
  const manifest = readFileSync(join(dist, 'service-worker.js'), 'utf8')
  const paths = [
    ...new Set(
      JSON.parse(manifest.match(/const REQUIRED_URLS = (\[[\s\S]*?\])/)[1]).map((p) =>
        p === './' ? './index.html' : p,
      ),
    ),
  ]
  for (const path of paths.filter((p) => p.endsWith('.html'))) {
    const file = join(dist, path)
    writeFileSync(
      file,
      readFileSync(file, 'utf8')
        .replace('</head>', '<meta name="lianke-e2e-version" content="A"></head>')
        .replace(
          '</body>',
          '<div id="e2e-resource-badge" style="position:fixed;right:8px;bottom:8px;z-index:2147483647;padding:8px;background:#b8f66a;color:#000">E2E resource A</div></body>',
        ),
    )
  }
  run(
    process.execPath,
    [join(androidRoot, 'node_modules/@capacitor/cli/bin/capacitor'), 'sync', 'android'],
    { cwd: androidRoot, stdio: 'inherit' },
  )
  if (process.argv.includes('--prepare-only')) {
    console.log(`Prepared isolated Android source: ${source}`)
    process.exit(0)
  }
  run(join(androidRoot, 'android/gradlew'), ['assembleE2e', '--no-daemon'], {
    cwd: join(androidRoot, 'android'),
    stdio: 'inherit',
  })
  if (!serial) resetAdbServer()
  const avd = process.env.LIANKE_AVD || 'lianke-e2e'
  const findDedicatedEmulator = () =>
    run(adb, ['devices'])
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter(([id, state]) => state === 'device' && id.startsWith('emulator-'))
      .find(([id]) => {
        try {
          return (
            run(adb, ['-s', id, 'emu', 'avd', 'name'], { timeout: 5000 }).trim().split('\n')[0] ===
            avd
          )
        } catch {
          return false
        }
      })?.[0]
  const detectedSerial = process.env.ANDROID_SERIAL || findDedicatedEmulator()
  if (headed && !serial && detectedSerial) {
    console.log(
      `Running emulator ${detectedSerial} may be headless; restarting ${avd} in headed mode.`,
    )
    run(adb, ['-s', detectedSerial, 'emu', 'kill'], { timeout: 30000 })
    await until('dedicated emulator stopped', () => !findDedicatedEmulator(), 30000)
    serial = await launchDedicatedEmulator(avd)
  } else {
    serial = serial || detectedSerial
  }
  if (reuseDevice && !serial) {
    throw Error(
      `--reuse-device requires a running dedicated emulator (${avd}). Start it first or omit --reuse-device.`,
    )
  }
  if (reuseDevice && !headed)
    console.log(`Reusing running emulator ${serial}; APK will still be rebuilt and installed.`)
  if (!serial) {
    serial = await launchDedicatedEmulator(avd)
  }
  // Only a dedicated emulator may have its radios changed. A real phone is never reset.
  assert.ok(
    serial.startsWith('emulator-'),
    'This destructive-data E2E runner supports emulators only',
  )
  await until(
    'Android boot complete',
    () => device('shell', 'getprop', 'sys.boot_completed') === '1',
    180000,
  )
  writeFileSync(
    join(reportDir, 'device.txt'),
    `Android API: ${device('shell', 'getprop', 'ro.build.version.sdk')}`,
  )
  device('shell', 'input', 'keyevent', '82')
  phase = 'installing-e2e-apk'
  await installE2eApk(join(androidRoot, 'android/app/build/outputs/apk/e2e/app-e2e.apk'))
  device('shell', 'pm', 'clear', pkg)
  device('reverse', 'tcp:18765', 'tcp:18765')
  let online = false
  let targetVersion = 'B'
  let assetRequests = 0
  let manifestRequests = 0
  const bytes = (path) => {
    const content = readFileSync(join(dist, path))
    return path.endsWith('.html')
      ? Buffer.from(
          content
            .toString()
            .replace('content="A"', `content="${targetVersion}"`)
            .replace('E2E resource A', `E2E resource ${targetVersion}`),
        )
      : content
  }
  fixture = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Cache-Control', 'no-store')
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (!online) {
      res.writeHead(503)
      res.end('fixture offline')
      return
    }
    if (path === '/service-worker.js') {
      manifestRequests++
      res.setHeader('Content-Type', 'application/javascript')
      res.end(
        `const VERSION = "e2e-${targetVersion}"\nconst ASSET_URLS = ${JSON.stringify(paths)}\nconst ASSET_HASHES = ${JSON.stringify(Object.fromEntries(paths.map((p) => [p, createHash('sha256').update(bytes(p)).digest('hex')])))}\n`,
      )
    } else if (paths.includes(`.${path}`)) {
      assetRequests++
      res.end(bytes(`.${path}`))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(18765, '127.0.0.1', resolve)
  })
  phase = 'starting-webview'
  await start()
  await downloadPage()
  await pause(3000)
  assert.equal(await marker(), 'A')
  record('bundled A renders in real Android WebView')
  await screenshot('01-bundled-A')
  online = true
  phase = 'manual-resource-update'
  await clickUpdate()
  await until('updated B rendered', async () => (await marker()) === 'B')
  record('manual update button downloads and renders B')
  await screenshot('02-updated-B')
  // Wait until the post-reload automatic check has observed the already installed version.
  await until('automatic resource check after reload', () => manifestRequests >= 2)
  const before = assetRequests
  await restart()
  await downloadPage()
  assert.equal(await marker(), 'B')
  await pause(3000)
  assert.equal(assetRequests, before)
  record('cold start preserves B and automatic check does not redownload')
  await screenshot('03-cold-start-B')
  const checks = manifestRequests
  await clickUpdate()
  await until('manual latest check completed', () => manifestRequests > checks)
  await until('latest toast', () =>
    client.evaluate('document.body.innerText.includes("应用资源已是最新")'),
  )
  assert.equal(assetRequests, before)
  assert.equal(await client.evaluate('/e2e-B\\s*→\\s*e2e-B/.test(document.body.innerText)'), false)
  record('same-version manual check displays latest without downloading')
  await screenshot('04-already-latest')
  // Simulate a truly offline cold start, restoring both radio states in finally.
  const wifi = device('shell', 'settings', 'get', 'global', 'wifi_on')
  const data = device('shell', 'settings', 'get', 'global', 'mobile_data')
  try {
    online = false
    device('shell', 'svc', 'wifi', 'disable')
    device('shell', 'svc', 'data', 'disable')
    await restart()
    await downloadPage()
    assert.equal(await marker(), 'B')
    record('offline cold start renders installed B')
    await screenshot('05-offline-B')
  } finally {
    device('shell', 'svc', 'wifi', wifi === '1' ? 'enable' : 'disable')
    device('shell', 'svc', 'data', data === '1' ? 'enable' : 'disable')
  }
  phase = 'automatic-resource-update'
  targetVersion = 'C'
  online = true
  await restart()
  await until(
    'automatic update applies C without button click',
    async () => (await marker()) === 'C',
  )
  await downloadPage()
  assert.equal(await marker(), 'C')
  record('automatic resource check applies new C without manual interaction')
  await screenshot('06-automatic-C')
  online = false
  await restart()
  await until(
    'C survives cold start with update server unavailable',
    async () => (await marker()) === 'C',
  )
  await downloadPage()
  assert.equal(await marker(), 'C')
  record('automatically updated C survives another cold start')
  await screenshot('07-persisted-C')
  writeFileSync(
    join(reportDir, 'report.json'),
    JSON.stringify({ passed: true, serial, package: pkg, tests: results }, null, 2),
  )
  runPassed = true
  console.log(`All Android WebView E2E checks passed. Report: ${reportDir}`)
} catch (error) {
  try {
    if (serial) {
      await screenshot('failure')
      writeFileSync(join(reportDir, 'logcat.txt'), device('logcat', '-d', '-t', '1500'))
    }
  } catch {}
  writeFileSync(
    join(reportDir, 'report.json'),
    JSON.stringify({ passed: false, phase, error: error.stack, tests: results }, null, 2),
  )
  console.error(error)
  console.error(`Diagnostics: ${reportDir}`)
  process.exitCode = 1
} finally {
  client?.close()
  fixture?.closeAllConnections()
  fixture?.close()
  if (serial) {
    try {
      if (forwardPort) device('forward', '--remove', `tcp:${forwardPort}`)
      device('reverse', '--remove', 'tcp:18765')
    } catch {}
    if (emulator && (runPassed || !keepDeviceOnFailure)) {
      try {
        device('emu', 'kill')
      } catch {}
    } else if (emulator && keepDeviceOnFailure) {
      console.log(`Keeping emulator ${serial} running for failure inspection.`)
    }
  }
}
