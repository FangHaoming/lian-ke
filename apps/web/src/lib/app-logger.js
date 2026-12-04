const STORAGE_KEY = 'lianke_recent_logs'
const MAX_ENTRIES = 120
export const BUILD_COMMIT = import.meta.env?.VITE_BUILD_ID || 'dev'
export const CURRENT_COMMIT_STORAGE_KEY = 'lianke_current_commit'
export const UPDATE_COMMIT_STORAGE_KEY = 'lianke_update_commit'

function readRuntimeValue(key) {
  try {
    return typeof localStorage === 'undefined' ? '' : localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

export function currentRuntimeCommit() {
  return readRuntimeValue(CURRENT_COMMIT_STORAGE_KEY) || BUILD_COMMIT
}

export function latestUpdateCommit() {
  return readRuntimeValue(UPDATE_COMMIT_STORAGE_KEY)
}

export function rememberUpdateCommit(commit, { current = false } = {}) {
  if (!commit) return
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(UPDATE_COMMIT_STORAGE_KEY, String(commit))
    if (current) localStorage.setItem(CURRENT_COMMIT_STORAGE_KEY, String(commit))
  } catch {
    // Version telemetry must never interrupt the application.
  }
}
const MAX_PERSISTED_ENTRIES = 50
const MAX_STRING_LENGTH = 800
const MAX_CAPTURE_BODY_LENGTH = 32 * 1024
const MAX_CAPTURE_HEADERS = 50
const MAX_STORAGE_ITEMS = 80
const MAX_STORAGE_VALUE_LENGTH = 32 * 1024
const REDACTED = '[REDACTED]'
const LOG_DB_NAME = 'lianke_app_logs'
const LOG_DB_VERSION = 1
const LOG_STORE_NAME = 'snapshots'
const LOG_RECORD_KEY = 'recent'

const SENSITIVE_KEY =
  /token|secret|password|authorization|cookie|set-cookie|api[-_]?key|anon[-_]?key|service[-_]?role/i

function clampString(value, limit = MAX_STRING_LENGTH) {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function safeUrl(value, { stripQuery = false } = {}) {
  try {
    const url = new URL(String(value), window.location.origin)
    for (const key of ['access_token', 'apikey', 'token', 'code']) {
      if (url.searchParams.has(key)) url.searchParams.set(key, REDACTED)
    }
    if (stripQuery) url.search = ''
    return clampString(url.toString(), 4000)
  } catch {
    return clampString(value, 4000)
  }
}

function serializeHeaders(headers) {
  const result = {}
  try {
    const entries = headers instanceof Headers ? headers.entries() : Object.entries(headers || {})
    for (const [key, value] of entries) {
      if (Object.keys(result).length >= MAX_CAPTURE_HEADERS) break
      result[key] = SENSITIVE_KEY.test(key) ? REDACTED : clampString(value, 1000)
    }
  } catch {}
  return result
}

function serializeBody(value) {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') {
    const text = clampString(value, MAX_CAPTURE_BODY_LENGTH)
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  if (value instanceof URLSearchParams) return Object.fromEntries(value.entries())
  return '[NOT_CAPTURED]'
}

function serializeQuery(value) {
  try {
    const params = new URL(String(value), window.location.origin).searchParams
    const result = {}
    for (const [key, rawValue] of params.entries()) {
      const nextValue = SENSITIVE_KEY.test(key) ? REDACTED : clampString(rawValue, 1000)
      if (!(key in result)) result[key] = nextValue
      else result[key] = Array.isArray(result[key]) ? [...result[key], nextValue] : [result[key], nextValue]
    }
    return Object.keys(result).length ? result : null
  } catch {
    return null
  }
}

function readStorage(storage) {
  const result = {}
  if (!storage) return result
  try {
    for (let index = 0; index < Math.min(storage.length, MAX_STORAGE_ITEMS); index += 1) {
      const key = storage.key(index)
      if (!key) continue
      if (key === 'lianke_sync_result') continue
      if (SENSITIVE_KEY.test(key)) {
        result[key] = REDACTED
        continue
      }
      const rawValue = storage.getItem(key)
      const value = clampString(rawValue, MAX_STORAGE_VALUE_LENGTH)
      try {
        result[key] = redact(JSON.parse(value), 0, 20)
      } catch {
        result[key] = value
      }
    }
  } catch {
    return { _error: 'storage_unavailable' }
  }
  return result
}

export function storageSnapshot() {
  if (typeof window === 'undefined') return {}
  let localStorageValue
  let sessionStorageValue
  try {
    localStorageValue = window.localStorage
  } catch {
    localStorageValue = null
  }
  try {
    sessionStorageValue = window.sessionStorage
  } catch {
    sessionStorageValue = null
  }
  return {
    localStorage: readStorage(localStorageValue),
    sessionStorage: readStorage(sessionStorageValue),
  }
}

async function readResponseBody(response) {
  const contentType = response.headers.get('content-type') || ''
  const contentLength = Number(response.headers.get('content-length') || 0)
  if (!/json|text|javascript|xml|form-urlencoded/i.test(contentType)) return '[NOT_CAPTURED]'
  if (contentLength > MAX_CAPTURE_BODY_LENGTH) return '[TRUNCATED]'
  try {
    const text = await Promise.race([
      response.clone().text(),
      new Promise((resolve) => setTimeout(() => resolve('[TRUNCATED]'), 200)),
    ])
    return serializeBody(text)
  } catch {
    return '[NOT_CAPTURED]'
  }
}

export function redact(value, depth = 0, maxDepth = 20) {
  if (depth > maxDepth) return '[TRUNCATED]'
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return clampString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (value instanceof Error) return normalizeError(value)
  if (Array.isArray(value))
    return value.slice(0, 30).map((item) => redact(item, depth + 1, maxDepth))
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 60)
        .map(([key, item]) => [
          key,
          SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1, maxDepth),
        ]),
    )
  }
  return clampString(value, MAX_CAPTURE_BODY_LENGTH)
}

export function normalizeError(error) {
  if (!error) return null
  if (error instanceof Error) {
    return {
      name: clampString(error.name, 120),
      message: clampString(error.message),
      stack: clampString(error.stack || '', 1800),
    }
  }
  return { name: 'Error', message: clampString(error) }
}

function readLegacyEntries() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(value) ? value.slice(-MAX_PERSISTED_ENTRIES) : []
  } catch {
    return []
  }
}

function openLogDatabase() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOG_DB_NAME, LOG_DB_VERSION)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(LOG_STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function readLogSnapshot(db) {
  return new Promise((resolve, reject) => {
    const request = db
      .transaction(LOG_STORE_NAME, 'readonly')
      .objectStore(LOG_STORE_NAME)
      .get(LOG_RECORD_KEY)
    request.onsuccess = () => resolve(request.result?.entries || [])
    request.onerror = () => reject(request.error)
  })
}

function writeLogSnapshot(db, entries) {
  return new Promise((resolve, reject) => {
    const request = db
      .transaction(LOG_STORE_NAME, 'readwrite')
      .objectStore(LOG_STORE_NAME)
      .put({ entries: entries.slice(-MAX_PERSISTED_ENTRIES) }, LOG_RECORD_KEY)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

async function loadPersistedEntries() {
  try {
    const db = await openLogDatabase()
    if (!db) return readLegacyEntries()
    const entries = await readLogSnapshot(db)
    if (entries.length) {
      localStorage.removeItem(STORAGE_KEY)
      return entries.slice(-MAX_PERSISTED_ENTRIES)
    }
    const legacyEntries = readLegacyEntries()
    if (legacyEntries.length) {
      await writeLogSnapshot(db, legacyEntries)
      localStorage.removeItem(STORAGE_KEY)
    }
    return legacyEntries
  } catch {
    return readLegacyEntries()
  }
}

function persistEntries(entries) {
  void openLogDatabase()
    .then(async (db) => {
      if (db) {
        await writeLogSnapshot(db, entries)
        localStorage.removeItem(STORAGE_KEY)
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_PERSISTED_ENTRIES)))
      }
    })
    .catch(() => {
      // Logging must never break the application when storage is unavailable.
    })
}

export function createLogger({
  appVersion = 'unknown',
  getContext,
  maxEntries = MAX_ENTRIES,
} = {}) {
  let entries = []
  let lastError = null
  const persistenceReady =
    typeof localStorage === 'undefined'
      ? Promise.resolve([])
      : loadPersistedEntries().then((persisted) => {
          entries = [...persisted, ...entries].slice(-maxEntries)
          lastError = entries.filter((entry) => entry.level === 'error').at(-1)?.error || null
          return entries
        })

  function add(level, scope, message, metadata = {}, error = null, details = {}) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      scope: clampString(scope, 100),
      message: clampString(message),
      metadata: redact(metadata),
      ...details,
      ...(error ? { error: normalizeError(error) } : {}),
    }
    entries = [...entries, entry].slice(-maxEntries)
    if (level === 'error') lastError = entry.error || { message: entry.message }
    void persistenceReady.then(() => persistEntries(entries))
    return entry
  }

  return {
    appVersion,
    info(scope, message, metadata) {
      return add('info', scope, message, metadata, null, {
        eventType: 'console',
        consoleMethod: 'info',
      })
    },
    warn(scope, message, metadata) {
      return add('warn', scope, message, metadata, null, {
        eventType: 'console',
        consoleMethod: 'warn',
      })
    },
    error(scope, error, metadata = {}) {
      const normalized = normalizeError(error)
      return add('error', scope, normalized?.message || 'Unknown error', metadata, error, {
        eventType: 'console',
        consoleMethod: 'error',
      })
    },
    trace(scope, message, metadata) {
      return add('debug', scope, message, metadata, null, {
        eventType: 'console',
        consoleMethod: 'trace',
        stack: clampString(new Error().stack || '', 1800),
      })
    },
    console(method, args, stack) {
      const level =
        method === 'error'
          ? 'error'
          : method === 'warn'
            ? 'warn'
            : method === 'debug' || method === 'trace'
              ? 'debug'
              : 'info'
      const message = args
        .map((item) =>
          item instanceof Error
            ? item.message
            : typeof item === 'string'
              ? item
              : JSON.stringify(redact(item)),
        )
        .join(' ')
      return add(level, 'console', message || `console.${method}`, { method }, null, {
        eventType: 'console',
        consoleMethod: method,
        consoleArgs: redact(args),
        stack: clampString(stack || '', 1800),
      })
    },
    network(details) {
      const status = details.status == null ? 'failed' : details.status
      return add(
        details.status == null ? 'error' : details.status >= 400 ? 'error' : 'info',
        'network',
        `${details.method} ${status}`,
        {},
        details.error,
        {
          eventType: 'network',
          requestMethod: details.method,
          requestUrl: details.url,
          statusCode: details.status ?? null,
          durationMs: details.durationMs ?? null,
          requestHeaders: redact(details.requestHeaders || {}),
          requestPayload: redact(details.requestPayload),
          responseHeaders: redact(details.responseHeaders || {}),
          responseBody: redact(details.responseBody),
        },
      )
    },
    event(scope, name, metadata) {
      return add('info', scope, name, metadata)
    },
    snapshot() {
      return { entries: entries.slice(-maxEntries), lastError, appVersion }
    },
    async context() {
      return typeof getContext === 'function' ? redact(await getContext()) : {}
    },
    clear() {
      entries = []
      lastError = null
      void persistenceReady.then(() => persistEntries(entries))
    },
  }
}

export const logger = createLogger({
  appVersion: BUILD_COMMIT,
})

let installed = false
let fetchInstalled = false

function installFetchLogger() {
  if (fetchInstalled || typeof window.fetch !== 'function') return
  fetchInstalled = true
  const originalFetch = window.fetch.bind(window)
  window.fetch = async (input, init = {}) => {
    const startedAt = Date.now()
    const isRequest = typeof Request !== 'undefined' && input instanceof Request
    const requestUrl = isRequest ? input.url : input
    const method = String(init.method || (isRequest ? input.method : 'GET'))
      .toUpperCase()
      .slice(0, 12)
    const metadata = {
      method,
      url: safeUrl(requestUrl, { stripQuery: ['GET', 'HEAD'].includes(method) }),
      requestHeaders: serializeHeaders(init.headers || (isRequest ? input.headers : {})),
      requestPayload: ['GET', 'HEAD'].includes(method)
        ? serializeQuery(requestUrl)
        : serializeBody(init.body),
    }
    try {
      const response = await originalFetch(input, init)
      logger.network({
        ...metadata,
        url: metadata.url,
        status: response.status,
        durationMs: Date.now() - startedAt,
        responseHeaders: serializeHeaders(response.headers),
        responseBody: await readResponseBody(response),
      })
      return response
    } catch (error) {
      logger.network({ ...metadata, durationMs: Date.now() - startedAt, error })
      throw error
    }
  }
}

export function installGlobalLogger() {
  if (installed || typeof window === 'undefined') return logger
  installed = true
  installFetchLogger()

  const consoleMethods = ['log', 'info', 'debug', 'warn', 'error', 'trace']
  for (const method of consoleMethods) {
    const original = console[method]
    if (typeof original !== 'function') continue
    console[method] = (...args) => {
      original.apply(console, args)
      try {
        const stack = new Error().stack
        logger.console(method, args, stack)
      } catch {
        // Console capture must never affect the application.
      }
    }
  }
  window.addEventListener('error', (event) => {
    logger.error('window', event.error || event.message || 'Uncaught error', {
      filename: event.filename,
      line: event.lineno,
      column: event.colno,
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    logger.error('promise', event.reason || 'Unhandled promise rejection')
  })
  return logger
}
