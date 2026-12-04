import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))
process.chdir(projectRoot)

// Homebrew's keg-only JDK is not visible to macOS /usr/bin/java by default.
const javaHome =
  process.env.LIANKE_JAVA_HOME ||
  process.env.JAVA_HOME ||
  [
    join(projectRoot, '.local/jdk21/Contents/Home'),
    '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
    '/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
  ].find((home) => existsSync(join(home, 'bin', 'javac')))
const bin = (name) => (javaHome ? join(javaHome, 'bin', name) : name)
try {
  execFileSync(bin('javac'), ['-version'], { stdio: 'pipe' })
  execFileSync(bin('java'), ['-version'], { stdio: 'pipe' })
} catch {
  console.error(
    '未找到可用 JDK。macOS 可运行 brew install openjdk@21；或通过 LIANKE_JAVA_HOME 指定 JDK 目录。',
  )
  process.exit(1)
}
const classes = mkdtempSync(join(tmpdir(), 'lianke-java-tests-'))
try {
  execFileSync(
    bin('javac'),
    [
      '--release',
      '8',
      '-d',
      classes,
      'apps/android/android/app/src/main/java/com/fanghaoming/lianke/AssetStore.java',
    ],
    { stdio: 'inherit' },
  )
  execFileSync(bin('javac'), ['-cp', classes, '-d', classes, 'apps/web/tests/java/AssetStoreTest.java'], {
    stdio: 'inherit',
  })
  execFileSync(bin('java'), ['-cp', classes, 'com.fanghaoming.lianke.AssetStoreTest'], {
    stdio: 'inherit',
  })
  execFileSync(process.execPath, ['--test', 'scripts/native-assets.test.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      LIANKE_TEST_JAVA: javaHome ? resolve(bin('java')) : 'java',
      LIANKE_TEST_CLASSES: classes,
    },
  })
} finally {
  rmSync(classes, { recursive: true, force: true })
}
