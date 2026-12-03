import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sdk =
  process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(root, '.local/android-sdk')
const javaHome =
  process.env.LIANKE_JAVA_HOME || process.env.JAVA_HOME || join(root, '.local/jdk21/Contents/Home')
const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  ANDROID_USER_HOME: join(root, '.local/android-user'),
  ANDROID_AVD_HOME: join(root, '.local/android-avd'),
}
const run = (file, args, options = {}) =>
  execFileSync(file, args, { cwd: root, env, stdio: 'inherit', ...options })
const accept = process.argv.includes('--accept-sdk-licenses')
if (!accept) {
  console.error(
    'This installs the official Android SDK and accepts its licenses. Read https://developer.android.com/studio/terms, then run with --accept-sdk-licenses.',
  )
  process.exit(1)
}
if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw Error(
    'Automatic SDK bootstrap currently supports Apple Silicon macOS. On other hosts install Android SDK manually and set ANDROID_HOME.',
  )
}
if (!existsSync(join(javaHome, 'bin/java')))
  throw Error('Install JDK 21 first or set LIANKE_JAVA_HOME.')
mkdirSync(sdk, { recursive: true })
mkdirSync(env.ANDROID_USER_HOME, { recursive: true })
mkdirSync(env.ANDROID_AVD_HOME, { recursive: true })
const tools = join(sdk, 'cmdline-tools/latest/bin')
if (!existsSync(join(tools, 'sdkmanager'))) {
  const zip = join(root, '.local/android-commandlinetools.zip')
  run('curl', [
    '-fL',
    '--retry',
    '2',
    'https://dl.google.com/android/repository/commandlinetools-mac_arm64-15859902_latest.zip',
    '-o',
    zip,
  ])
  if (
    createHash('sha256').update(readFileSync(zip)).digest('hex') !==
    '835b62a26162b229b441d1f6d4680383815a270809eb33522c0d480fa5002c4e'
  )
    throw Error('Android tools checksum mismatch')
  mkdirSync(join(sdk, 'cmdline-tools'), { recursive: true })
  run('unzip', ['-q', zip, '-d', join(sdk, 'cmdline-tools')])
  renameSync(join(sdk, 'cmdline-tools/cmdline-tools'), join(sdk, 'cmdline-tools/latest'))
}
run(join(tools, 'sdkmanager'), [`--sdk_root=${sdk}`, '--licenses'], { input: 'y\n'.repeat(100) })
run(join(tools, 'sdkmanager'), [
  `--sdk_root=${sdk}`,
  'platform-tools',
  'platforms;android-36',
  'build-tools;36.0.0',
  'emulator',
  'system-images;android-35;google_apis;arm64-v8a',
])
const avd = process.env.LIANKE_AVD || 'lianke-e2e'
const list = execFileSync(join(tools, 'avdmanager'), ['list', 'avd', '-c'], {
  env,
  encoding: 'utf8',
})
if (!list.split(/\r?\n/).includes(avd)) {
  run(
    join(tools, 'avdmanager'),
    [
      'create',
      'avd',
      '--name',
      avd,
      '--package',
      'system-images;android-35;google_apis;arm64-v8a',
      '--device',
      'pixel_7',
    ],
    { input: 'no\n' },
  )
}
// Some command-line tools emit literal <build> placeholders for new device names.
const avdConfig = join(env.ANDROID_AVD_HOME, `${avd}.avd/config.ini`)
if (!existsSync(avdConfig)) throw Error(`AVD creation failed: ${avdConfig}`)
writeFileSync(
  avdConfig,
  readFileSync(avdConfig, 'utf8')
    .replace(/^avd\.id=.*$/m, `avd.id=${avd}`)
    .replace(/^avd\.name=.*$/m, `avd.name=${avd}`)
    .replace(/^hw\.ramSize=.*$/m, 'hw.ramSize=4096')
    .replace(/^hw\.gpu\.enabled=.*$/m, 'hw.gpu.enabled=yes')
    .replace(/^hw\.gpu\.mode=.*$/m, 'hw.gpu.mode=swiftshader')
    .replace(/^hw\.audioInput=.*$/m, 'hw.audioInput=no')
    .replace(/^hw\.audioOutput=.*$/m, 'hw.audioOutput=no')
    .replace(/^hw\.camera\.back=.*$/m, 'hw.camera.back=none'),
)
writeFileSync(
  join(root, '.local/android-e2e-environment.json'),
  JSON.stringify({ sdk, javaHome, avd }, null, 2),
)
console.log('Android E2E environment ready. Run: node scripts/android-e2e/run.mjs (Node.js 22+)')
