/** Types for the actual browser runtime shipped by inject.ts. */
import type { SupportedLocale } from './locale.ts'
import type { TFunction } from './server.ts'
export interface I18nBootstrap {
  locale: SupportedLocale
  resources: Record<string, Record<string, unknown>>
  fallback: Record<string, Record<string, unknown>>
}
declare global {
  interface Window {
    __POPXTV_I18N__: I18nBootstrap
    popRegisterLocaleGuard: (guard: () => Promise<boolean | string> | boolean | string) => void
    popCheckLocaleChange: () => Promise<boolean | string>
    popLabel: (value: string) => string
    popErrorMessage: (error: unknown) => string
    popLocalizeSpec: <T>(spec: T) => T
    popH: TFunction
    popT: TFunction
    popApply: (root?: unknown) => void
  }
}
