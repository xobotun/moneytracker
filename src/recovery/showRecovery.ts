import type { App } from 'vue'
import { showStartupError } from '../startupScreen'
import type { RecoveryScreenProps } from './mountRecoveryScreen'

/**
 * Shows the recovery screen (MTKR-388, APP-13.1) in `container` in place of the app: a failed
 * start, Database repair, or a Load again under way. An app that a failed start had mounted is
 * unmounted first, so none of it keeps running behind the screen. The screen is loaded only now;
 * should that fail, the plain startup error stands in.
 */
export async function showRecoveryInstead(
  container: HTMLElement | null,
  props: RecoveryScreenProps,
  mounted: Pick<App, 'unmount'> | null = null,
  load: () => Promise<Pick<typeof import('./mountRecoveryScreen'), 'mountRecoveryScreen'>> = () =>
    import('./mountRecoveryScreen'),
): Promise<void> {
  try {
    mounted?.unmount()
  } catch (e) {
    console.warn('Could not unmount the app.', e)
  }
  if (!container) return
  try {
    const { mountRecoveryScreen } = await load()
    mountRecoveryScreen(container, props)
  } catch (e) {
    console.error('Could not show the recovery screen:', e)
    showStartupError(container, props.mode === 'failed' ? props.error : e)
  }
}
