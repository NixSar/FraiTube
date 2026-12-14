import { defineModule } from '@fraitube/app-api'
import { debugSettings } from '../../../shared/debugSettings'

/** Debugging owns the last section of Settings, with the Verbose logging switch and the log's place. */
export const debugModule = defineModule({
  id: 'debug',
  settings: debugSettings,
  settingsPanel: () => import('./DebugPanel.vue')
})
