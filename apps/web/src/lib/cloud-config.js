const CONFIG_KEY = 'lianke_supabase_config'
const SESSION_KEY = 'lianke_supabase_session'
const SYNC_SELECTION_KEY = 'lianke_sync_selection'
const SELECTED_PROJECT_KEY = 'lianke_supabase_selected_project'
const PROJECT_CONFIGS_KEY = 'lianke_supabase_project_configs'

export const defaultSyncSelection = {
  exerciseNames: true,
  plans: true,
  records: true,
  weights: true,
  sleep: true,
  sounds: true,
  challenges: true,
}
export function loadSyncSelection() {
  try {
    return { ...defaultSyncSelection, ...JSON.parse(localStorage.getItem(SYNC_SELECTION_KEY)) }
  } catch {
    return { ...defaultSyncSelection }
  }
}
export function saveSyncSelection(selection) {
  localStorage.setItem(SYNC_SELECTION_KEY, JSON.stringify(selection))
}
export function cloudConfig() {
  const fallback = {
    url: import.meta.env?.VITE_SUPABASE_URL || '',
    anonKey: import.meta.env?.VITE_SUPABASE_ANON_KEY || '',
  }
  try {
    return JSON.parse(localStorage.getItem(CONFIG_KEY)) || fallback
  } catch {
    return fallback
  }
}
export function saveCloudConfig(config) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
}

export function loadProjectCloudConfig(projectRef) {
  if (!projectRef) return null
  try {
    const configs = JSON.parse(localStorage.getItem(PROJECT_CONFIGS_KEY) || '{}')
    const config = configs?.[projectRef]
    return config?.url && config?.anonKey ? config : null
  } catch {
    return null
  }
}

export function saveProjectCloudConfig(projectRef, config) {
  if (!projectRef || !config?.url || !config?.anonKey) return
  try {
    const configs = JSON.parse(localStorage.getItem(PROJECT_CONFIGS_KEY) || '{}')
    localStorage.setItem(
      PROJECT_CONFIGS_KEY,
      JSON.stringify({ ...configs, [projectRef]: { url: config.url, anonKey: config.anonKey } }),
    )
  } catch {
    // Ignore storage failures; the active config is still saved separately.
  }
}

export function supabaseProjectRef(url) {
  return String(url || '').match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i)?.[1] || ''
}

export function cloudSession() {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY))
    const selectedProjectRef = localStorage.getItem(SELECTED_PROJECT_KEY) || ''
    const configuredProjectRef = supabaseProjectRef(cloudConfig().url)
    if (selectedProjectRef && configuredProjectRef && selectedProjectRef !== configuredProjectRef) {
      localStorage.removeItem(SESSION_KEY)
      return null
    }
    return session
  } catch {
    return null
  }
}
export function signOut() {
  localStorage.removeItem(SESSION_KEY)
}
export function saveSessionValue(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  return session
}
