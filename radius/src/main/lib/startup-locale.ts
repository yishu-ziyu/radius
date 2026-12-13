import {
  DEFAULT_LOCALE,
  DEFAULT_LOCALE_PREFERENCE,
  initRadiusI18n,
  normalizeLocalePreference,
  resolveRadiusLocale,
  type LocalePreference,
  type SupportedLocale,
} from '@shared/i18n'

export interface StartupLocaleElectronApp {
  commandLine?: {
    hasSwitch: (name: string) => boolean
    getSwitchValue: (name: string) => string
    appendSwitch: (name: string, value?: string) => void
  }
  getPreferredSystemLanguages?: () => string[]
  getSystemLocale?: () => string
  getLocale?: () => string
}

let startupChromiumLocale: SupportedLocale | null = null

/**
 * Read the OS system locale without being shadowed by Chromium's `--lang` flag.
 * Once `--lang` is appended before `app.whenReady()`, `app.getLocale()` returns
 * the flag's locale rather than macOS's preferred language, which would otherwise
 * prevent switching back to `system` during the same session.
 */
export function getElectronSystemLocale(app?: StartupLocaleElectronApp | null): string | undefined {
  const preferred = app?.getPreferredSystemLanguages?.().find(
    (entry) => typeof entry === 'string' && entry.trim().length > 0,
  )?.trim()
  if (preferred) return preferred

  const systemLocale = app?.getSystemLocale?.().trim()
  if (systemLocale) return systemLocale

  const locale = app?.getLocale?.().trim()
  return locale || undefined
}

export function chromiumLangForRadiusLocale(locale: SupportedLocale): 'en-US' | 'zh-CN' {
  return locale === 'zh-CN' ? 'zh-CN' : 'en-US'
}

export function configureStartupChromiumLanguage(
  app: StartupLocaleElectronApp,
  preference: LocalePreference | string | null | undefined,
): SupportedLocale {
  const systemLocale = getElectronSystemLocale(app)
  const normalizedPreference = normalizeLocalePreference(preference ?? DEFAULT_LOCALE_PREFERENCE)
  const resolvedLocale = resolveRadiusLocale(normalizedPreference, systemLocale)

  if (app.commandLine?.hasSwitch('lang')) {
    const explicitLang = app.commandLine.getSwitchValue('lang').trim()
    startupChromiumLocale = explicitLang
      ? resolveRadiusLocale('system', explicitLang)
      : resolvedLocale
  } else {
    app.commandLine?.appendSwitch('lang', chromiumLangForRadiusLocale(resolvedLocale))
    startupChromiumLocale = resolvedLocale
  }

  initRadiusI18n({
    preference: normalizedPreference,
    systemLocale,
  })
  return startupChromiumLocale
}

export function getStartupChromiumLocale(): SupportedLocale {
  return startupChromiumLocale ?? DEFAULT_LOCALE
}

export function doesChromiumLocaleNeedRelaunch(
  targetLocale: SupportedLocale,
  startupLocale: SupportedLocale | null = startupChromiumLocale,
): boolean {
  if (startupLocale === null) return false
  return targetLocale !== startupLocale
}

export function resetStartupChromiumLocaleForTests(): void {
  startupChromiumLocale = null
}
