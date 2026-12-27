import type { QuickDockAPI } from '../../shared/contracts'
declare global {
  interface Window {
    readonly quickDock: QuickDockAPI
  }
}
