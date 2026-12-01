const STORAGE_KEY = 'lianke_developer_options'
let instance = null
let pending = null

export function developerOptionsEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function setDeveloperOptions(enabled) {
  // Serialize startup restoration and settings changes to avoid duplicate consoles.
  pending = (pending || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if (enabled && !instance) {
        const { default: VConsole } = await import('vconsole')
        instance = new VConsole({ theme: 'dark' })
      } else if (!enabled && instance) {
        instance.destroy()
        instance = null
      }
      try {
        localStorage.setItem(STORAGE_KEY, String(enabled))
      } catch {
        // Debugging still works when browser storage is unavailable.
      }
    })
  return pending
}

export function setupMobileDebug() {
  if (developerOptionsEnabled()) {
    return setDeveloperOptions(true).catch((error) => {
      console.error('移动端调试启动失败', error)
    })
  }
}
