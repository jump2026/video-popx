import zhCNWorkflow from './locales/zh-CN/workflow.json' with { type: 'json' }
import enWorkflow from './locales/en/workflow.json' with { type: 'json' }
import zhCNBilling from './locales/zh-CN/billing.json' with { type: 'json' }
import enBilling from './locales/en/billing.json' with { type: 'json' }
import zhCNEditing from './locales/zh-CN/editing.json' with { type: 'json' }
import enEditing from './locales/en/editing.json' with { type: 'json' }
import zhCNAdmin from './locales/zh-CN/admin.json' with { type: 'json' }
import enAdmin from './locales/en/admin.json' with { type: 'json' }
import zhCNConnect from './locales/zh-CN/connect.json' with { type: 'json' }
import enConnect from './locales/en/connect.json' with { type: 'json' }
import zhCNErrors from './locales/zh-CN/errors.json' with { type: 'json' }
import enErrors from './locales/en/errors.json' with { type: 'json' }
import zhCNNodes from './locales/zh-CN/nodes.json' with { type: 'json' }
import enNodes from './locales/en/nodes.json' with { type: 'json' }
import zhCNSourceAdmin from './locales/zh-CN/sourceAdmin.json' with { type: 'json' }
import enSourceAdmin from './locales/en/sourceAdmin.json' with { type: 'json' }
import zhCNAssistant from './locales/zh-CN/assistant.json' with { type: 'json' }
import enAssistant from './locales/en/assistant.json' with { type: 'json' }
import zhCNLibrary from './locales/zh-CN/library.json' with { type: 'json' }
import enLibrary from './locales/en/library.json' with { type: 'json' }
import zhCNGallery from './locales/zh-CN/gallery.json' with { type: 'json' }
import enGallery from './locales/en/gallery.json' with { type: 'json' }
import zhCNExternal from './locales/zh-CN/external.json' with { type: 'json' }
import enExternal from './locales/en/external.json' with { type: 'json' }
import zhCNOnboarding from './locales/zh-CN/onboarding.json' with { type: 'json' }
import enOnboarding from './locales/en/onboarding.json' with { type: 'json' }
import zhCNWorkbench from './locales/zh-CN/workbench.json' with { type: 'json' }
import enWorkbench from './locales/en/workbench.json' with { type: 'json' }
/**
 * Server-side i18n: per-request translation binding
 * Zero external dependencies — pure JSON lookup + Intl.*
 */

import type { SupportedLocale } from './locale.ts'

// Import locale resources
import zhCNAccount from './locales/zh-CN/account.json' with { type: 'json' }
import enAccount from './locales/en/account.json' with { type: 'json' }
import zhCNSetup from './locales/zh-CN/setup.json' with { type: 'json' }
import enSetup from './locales/en/setup.json' with { type: 'json' }
import zhCNCommon from './locales/zh-CN/common.json' with { type: 'json' }
import zhCNAuth from './locales/zh-CN/auth.json' with { type: 'json' }
import zhCNProject from './locales/zh-CN/project.json' with { type: 'json' }
import zhCNHome from './locales/zh-CN/home.json' with { type: 'json' }
import enCommon from './locales/en/common.json' with { type: 'json' }
import enAuth from './locales/en/auth.json' with { type: 'json' }
import enProject from './locales/en/project.json' with { type: 'json' }
import enHome from './locales/en/home.json' with { type: 'json' }

export const ALL_RESOURCES = {
  'zh-CN': {
    workflow: zhCNWorkflow,
    billing: zhCNBilling,
    editing: zhCNEditing,
    admin: zhCNAdmin,
    connect: zhCNConnect,
    errors: zhCNErrors,
    nodes: zhCNNodes,
    sourceAdmin: zhCNSourceAdmin,
    assistant: zhCNAssistant,
    library: zhCNLibrary,
    gallery: zhCNGallery,
    external: zhCNExternal,
    onboarding: zhCNOnboarding,
    workbench: zhCNWorkbench,
    common: zhCNCommon,
    account: zhCNAccount,
    setup: zhCNSetup,
    auth: zhCNAuth,
    project: zhCNProject,
    home: zhCNHome,
  },
  en: {
    workflow: enWorkflow,
    billing: enBilling,
    editing: enEditing,
    admin: enAdmin,
    connect: enConnect,
    errors: enErrors,
    nodes: enNodes,
    sourceAdmin: enSourceAdmin,
    assistant: enAssistant,
    library: enLibrary,
    gallery: enGallery,
    external: enExternal,
    onboarding: enOnboarding,
    workbench: enWorkbench,
    common: enCommon,
    account: enAccount,
    setup: enSetup,
    auth: enAuth,
    project: enProject,
    home: enHome,
  },
} as const

export type LocaleResources = (typeof ALL_RESOURCES)[SupportedLocale]

/** Translation function: "namespace:dot.key" or "dot.key" (default ns = common) */
export type TFunction = (key: string, params?: Record<string, string | number>) => string

/** Resolve a dot-delimited path in a flat or nested JSON object */
function lookup(obj: Record<string, unknown> | undefined, path: string): string | undefined {
  if (!obj) return undefined
  const parts = path.split('.')
  let cur: unknown = obj
  for (const p of parts) {
    if (cur !== null && typeof cur === 'object' && Object.hasOwn(cur, p)) {
      cur = (cur as Record<string, unknown>)[p]
    } else {
      return undefined
    }
  }
  return typeof cur === 'string' ? cur : undefined
}

/**
 * Create a translation function bound to a specific locale.
 * Falls back to zh-CN for missing keys.
 * Use this in request handlers — each request gets its own t(), no global state.
 */
export function createServerT(locale: SupportedLocale): TFunction {
  const resources = ALL_RESOURCES[locale]
  const fallback = ALL_RESOURCES['zh-CN']

  return (key: string, params?: Record<string, string | number>): string => {
    const colonIdx = key.indexOf(':')
    const ns = colonIdx > -1 ? key.slice(0, colonIdx) : 'common'
    const path = colonIdx > -1 ? key.slice(colonIdx + 1) : key

    const nsResources = (resources as Record<string, Record<string, unknown>>)[ns]
    const nsFallback = (fallback as Record<string, Record<string, unknown>>)[ns]

    const pick = (bundle: Record<string, unknown> | undefined, language: SupportedLocale) => {
      if (typeof params?.count === 'number') {
        const form = new Intl.PluralRules(language).select(params.count)
        const plural = lookup(bundle, path + '_' + form) ?? lookup(bundle, path + '_other')
        if (plural !== undefined) return plural
      }
      return lookup(bundle, path)
    }
    const value = pick(nsResources, locale) ?? pick(nsFallback, 'zh-CN') ?? key
    if (!params) return value
    return value.replace(/\{\{(\w+)\}\}/g, (_, k) => String(params[k] ?? ''))
  }
}

/** Format date/time for the given locale */
export function formatDateTime(
  date: Date | number,
  locale: SupportedLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  return new Intl.DateTimeFormat(locale, options).format(date)
}

/** Format relative time (e.g., "2 hours ago") */
export function formatRelativeTime(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  locale: SupportedLocale
): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(value, unit)
}

/** Format numbers */
export function formatNumber(
  value: number,
  locale: SupportedLocale,
  options?: Intl.NumberFormatOptions
): string {
  return new Intl.NumberFormat(locale, options).format(value)
}

/** Collator for locale-aware string sorting */
export function createCollator(locale: SupportedLocale, options?: Intl.CollatorOptions): Intl.Collator {
  return new Intl.Collator(locale, options)
}
