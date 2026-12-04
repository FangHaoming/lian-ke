const DEFAULT_URL = 'https://gzeewrmhmpynzrqgrcgk.supabase.co'
const STORAGE_KEY = 'lianke_log_management_session'
const url = (import.meta.env?.VITE_LOG_SUPABASE_URL || DEFAULT_URL).replace(/\/$/, '')
const anonKey = import.meta.env?.VITE_LOG_SUPABASE_ANON_KEY || ''

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
  } catch {
    return null
  }
}

export function session() {
  return loadSession()
}

function saveSession(value) {
  if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  else localStorage.removeItem(STORAGE_KEY)
}

let refreshPromise = null

function tokenExpiresSoon(value) {
  try {
    const payload = JSON.parse(atob(value.access_token.split('.')[1]))
    return Number(payload.exp) * 1000 - Date.now() < 60_000
  } catch {
    return false
  }
}

export async function refreshSession(value = session()) {
  if (!value?.refresh_token) return null
  if (refreshPromise) return refreshPromise

  refreshPromise = (async () => {
    try {
      const refreshed = await request(
        '/auth/v1/token?grant_type=refresh_token',
        {
          method: 'POST',
          body: JSON.stringify({ refresh_token: value.refresh_token }),
        },
        null,
        false,
      )
      saveSession(refreshed)
      return refreshed
    } catch {
      return null
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

async function request(
  path,
  options = {},
  accessToken = session()?.access_token,
  retryOnAuthError = true,
) {
  if (retryOnAuthError && accessToken && tokenExpiresSoon(session())) {
    const refreshed = await refreshSession()
    if (refreshed?.access_token) {
      return request(path, options, refreshed.access_token, false)
    }
  }
  const response = await fetch(`${url}${path}`, {
    ...options,
    headers: {
      apikey: anonKey,
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  })
  const body = await response.text()
  let payload = null
  try {
    payload = body ? JSON.parse(body) : null
  } catch {
    payload = body
  }
  if (
    response.status === 401 &&
    retryOnAuthError &&
    accessToken &&
    session()?.access_token === accessToken
  ) {
    const refreshed = await refreshSession()
    if (refreshed?.access_token) {
      return request(path, options, refreshed.access_token, false)
    }
  }
  if (!response.ok)
    throw new Error(
      payload?.msg ||
        payload?.message ||
        payload?.error_description ||
        payload?.error ||
        `请求失败 HTTP ${response.status}`,
    )
  return payload
}

export async function signIn(email, password) {
  const value = await request(
    '/auth/v1/token?grant_type=password',
    {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    },
    null,
  )
  saveSession(value)
  await assertAdmin(value)
  return value
}

export async function assertAdmin(value = session()) {
  if (!value?.access_token || !value?.user?.id) throw new Error('请先登录')
  const rows = await request(
    `/rest/v1/app_admins?select=user_id,role,enabled&user_id=eq.${encodeURIComponent(value.user.id)}&limit=1`,
    {},
    value.access_token,
  )
  if (!rows?.[0]?.enabled) {
    saveSession(null)
    throw new Error('当前账号没有日志管理权限')
  }
  return rows[0]
}

export async function restoreSession() {
  const value = session()
  if (!value?.access_token) return null
  try {
    await assertAdmin(value)
    return session()
  } catch {
    const refreshed = await refreshSession(value)
    if (!refreshed?.access_token) {
      saveSession(null)
      return null
    }
    try {
      await assertAdmin(refreshed)
      return refreshed
    } catch {
      saveSession(null)
      return null
    }
  }
}

export function signOut() {
  saveSession(null)
}

export async function listReports({ status = '', search = '', limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams({
    select: 'id,report_code,message,status,app_version,current_commit,update_commit,platform,device,page,created_at,updated_at',
    order: 'created_at.desc',
    limit: String(limit),
    offset: String(offset),
  })
  if (status) params.set('status', `eq.${status}`)
  const value = search.trim().replace(/[^a-zA-Z0-9_-]/g, '')
  if (value) {
    params.set(
      'or',
      `(report_code.ilike.*${value}*,current_commit.ilike.*${value}*,update_commit.ilike.*${value}*)`,
    )
  }
  return request(`/rest/v1/app_reports?${params}`)
}

export async function getReport(id) {
  const reports = await request(
    `/rest/v1/app_reports?select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
  )
  if (!reports?.[0]) throw new Error('找不到日志报告')
  const logs = await request(
    `/rest/v1/app_report_logs?select=*&report_id=eq.${encodeURIComponent(id)}&order=occurred_at.asc&limit=200`,
  )
  return { ...reports[0], logs: logs || [] }
}

export async function getReportByCode(code) {
  const reports = await request(
    `/rest/v1/app_reports?select=*&report_code=eq.${encodeURIComponent(code)}&limit=1`,
  )
  if (!reports?.[0]) throw new Error('找不到日志报告')
  const logs = await request(
    `/rest/v1/app_report_logs?select=*&report_id=eq.${encodeURIComponent(reports[0].id)}&order=occurred_at.asc&limit=200`,
  )
  return { ...reports[0], logs: logs || [] }
}

export async function createReportShare(reportCode) {
  return request('/functions/v1/report-share', {
    method: 'POST',
    body: JSON.stringify({ reportCode }),
  })
}

export async function getSharedReport(token) {
  const payload = await request(
    `/functions/v1/report-share?token=${encodeURIComponent(token)}`,
    {},
    null,
    false,
  )
  return payload?.report || null
}

export async function updateReportStatus(id, status) {
  const rows = await request(`/rest/v1/app_reports?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status }),
  })
  return rows?.[0]
}

export { url as logProjectUrl }
