import App from './app-shell.svelte'
import './app.css'
import { setupOfflineSupport } from './lib/service-worker-client.js'
import { setupPwaInstall } from './lib/pwa-install.js'
import { setupMobileDebug } from './lib/mobile-debug.js'
import { installGlobalLogger } from './lib/app-logger.js'

const target = document.getElementById('app')
target.innerHTML = ''

setupPwaInstall()
installGlobalLogger()
setupMobileDebug()
const app = new App({ target })
setupOfflineSupport()
export default app
