import { createApp } from 'vue'
import App from './App.vue'
import { installLogging } from './log'
import { installedModules } from './modules'
import { buildRegistry, registryKey } from './registry'
import { createAppRouter } from './router'
import { loadSettings, settings } from './settings'
import { applyTheme } from './theme'
import { SettingKey, startPageRoute } from '../shared/settings'
import './styles.css'

const registry = buildRegistry(installedModules)

await loadSettings()
applyTheme()

const router = createAppRouter(registry, () => startPageRoute(settings[SettingKey.startPage]))
const app = createApp(App, { nav: registry.nav, frames: registry.frames, navPanels: registry.navPanels })
installLogging(app, router)
app.provide(registryKey, registry).use(router).mount('#app')
