import { appPath, basePath } from './config.js'
import {
  currentRuntimeCommit,
  latestUpdateCommit,
  logger,
  redact,
  storageSnapshot,
} from './app-logger.js'
import { nativeAppInfo } from './native-training.js'

const DEFAULT_LOG_PROJECT = 'https://gzeewrmhmpynzrqgrcgk.supabase.co'
const REPORT_ENDPOINT =
  import.meta.env?.VITE_LOG_REPORT_URL || `${DEFAULT_LOG_PROJECT}/functions/v1/log-report`
const REPORT_ANON_KEY = import.meta.env?.VITE_LOG_REPORT_ANON_KEY || ''
const MAX_REPORT_BYTES = 256 * 1024

function makeTraceId() {
  const random = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)
  return `LK-${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${random.slice(0, 8)}`
}

function currentPage() {
  if (typeof window === 'undefined') return 'unknown'
  const pathname = window.location.pathname || '/'
  const normalizedBase = basePath.replace(/\/+$/, '')
  if (normalizedBase && (pathname === normalizedBase || pathname.startsWith(`${normalizedBase}/`))) {
    return pathname
  }
  return appPath(pathname)
}

export async function buildLogReport(message) {
  const nativeInfo = await nativeAppInfo()
  const snapshot = logger.snapshot()
  const report = {
    traceId: makeTraceId(),
    message: String(message || '')
      .trim()
      .slice(0, 4000),
    appVersion: nativeInfo?.version || (typeof navigator !== 'undefined' ? 'web' : 'unknown'),
    currentCommit: currentRuntimeCommit(),
    updateCommit: latestUpdateCommit(),
    platform: nativeInfo?.platform || (typeof navigator !== 'undefined' ? 'web' : 'unknown'),
    osVersion:
      nativeInfo?.osVersion || (typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'),
    device:
      nativeInfo?.device || (typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'),
    page: currentPage(),
    context: redact({
      language: typeof navigator !== 'undefined' ? navigator.language : undefined,
      online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
      lastError: snapshot.lastError,
      viewport:
        typeof window !== 'undefined'
          ? { width: window.innerWidth, height: window.innerHeight }
          : undefined,
    }),
    storage: storageSnapshot(),
    logs: snapshot.entries,
  }
  const encoded = JSON.stringify(report)
  if (new Blob([encoded]).size <= MAX_REPORT_BYTES) return report
  return {
    ...report,
    logs: report.logs.slice(-40),
    context: { ...report.context, truncated: true },
  }
}

export async function submitLogReport(report) {
  if (!report) throw new Error('日志上报数据无效')
  const headers = {
    'Content-Type': 'application/json',
    'X-Client-Info': 'lianke-web',
    ...(REPORT_ANON_KEY
      ? { apikey: REPORT_ANON_KEY, Authorization: `Bearer ${REPORT_ANON_KEY}` }
      : {}),
  }
  const response = await fetch(REPORT_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(report),
  })
  let payload = null
  try {
    payload = await response.json()
  } catch {
    // Keep the HTTP status as the useful error when the function returned no JSON.
  }
  if (!response.ok) {
    const error = new Error(payload?.error || `日志上报失败 HTTP ${response.status}`)
    error.code = payload?.code || 'LOG_REPORT_FAILED'
    throw error
  }
  if (!payload?.reportCode) throw new Error('日志上报响应无效')
  logger.event('log-report', 'report_submitted', { reportCode: payload.reportCode })
  return payload
}

export { DEFAULT_LOG_PROJECT, REPORT_ENDPOINT, MAX_REPORT_BYTES }
