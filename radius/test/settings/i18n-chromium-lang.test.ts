import assert from 'node:assert/strict'
import test from 'node:test'

import { buildGeneralSettingsRows } from '../../src/main/features/settings/general-settings-snapshot'
import {
  chromiumLangForRadiusLocale,
  configureStartupChromiumLanguage,
  doesChromiumLocaleNeedRelaunch,
  getElectronSystemLocale,
  getStartupChromiumLocale,
  resetStartupChromiumLocaleForTests,
  type StartupLocaleElectronApp,
} from '../../src/main/lib/startup-locale'
import { getRadiusLocale, resolveRadiusLocale, syncRadiusLanguage } from '../../src/shared/i18n'
import type { BrowserShellUpdateState } from '../../src/shared/updates/contracts'

function createMockApp(options: {
  preferredSystemLanguages?: string[]
  systemLocale?: string
  locale?: string
  initialSwitches?: Record<string, string>
} = {}) {
  const switches = new Map<string, string>(Object.entries(options.initialSwitches ?? {}))
  const appended: Array<{ name: string; value: string | undefined }> = []
  let currentLocale = options.locale ?? 'en-US'

  const app: StartupLocaleElectronApp = {
    commandLine: {
      hasSwitch: (name) => switches.has(name),
      getSwitchValue: (name) => switches.get(name) ?? '',
      appendSwitch: (name, value) => {
        switches.set(name, value ?? '')
        appended.push({ name, value })
        // Match real Electron behavior: --lang overrides app.getLocale() after startup.
        if (name === 'lang' && value) currentLocale = value
      },
    },
    ...(options.preferredSystemLanguages
      ? { getPreferredSystemLanguages: () => options.preferredSystemLanguages! }
      : {}),
    ...(options.systemLocale
      ? { getSystemLocale: () => options.systemLocale! }
      : {}),
    getLocale: () => currentLocale,
  }

  return { app, switches, appended }
}

const basePreferences = {
  keepMacAwake: false,
  warnBeforeQuitting: true,
  updateAutomatically: true,
  spaceSwipeHaptics: true,
  fitPdfsInSplitView: false,
}

const updateState = {
  status: 'no-update',
  currentVersion: '0.1.106',
  channel: 'stable',
  requestedChannel: 'stable',
  updateChecksEnabled: true,
  buildMetadata: {},
} as BrowserShellUpdateState

const baseRuntime = {
  downloads: {
    defaultDirectory: '/Users/example/Downloads',
    promptForDownload: false,
  },
  openAtLogin: false,
  loginSupported: true,
  updateChannels: [{ id: 'stable', label: 'Stable' }],
}

test('configureStartupChromiumLanguage appends --lang before ready and keeps OS locale unpolluted', (context) => {
  context.after(() => {
    resetStartupChromiumLocaleForTests()
    syncRadiusLanguage('en')
  })

  // English Mac launching with zh-CN preference gets --lang=zh-CN
  const { app, appended } = createMockApp({
    preferredSystemLanguages: ['en-US'],
    systemLocale: 'en-US',
    locale: 'en-US',
  })

  const startupLocale = configureStartupChromiumLanguage(app, 'zh-CN')
  assert.equal(startupLocale, 'zh-CN')
  assert.equal(getStartupChromiumLocale(), 'zh-CN')
  assert.deepEqual(appended, [{ name: 'lang', value: 'zh-CN' }])
  assert.equal(getRadiusLocale(), 'zh-CN')

  // Even though app.getLocale() now returns 'zh-CN' due to --lang,
  // getElectronSystemLocale still reads the real macOS preferred language ('en-US').
  assert.equal(app.getLocale?.(), 'zh-CN')
  assert.equal(getElectronSystemLocale(app), 'en-US')

  // Switching preference back to 'system' during the session resolves to 'en'
  // and flags that Chromium native UI needs a relaunch.
  const switchedLocale = syncRadiusLanguage('system', getElectronSystemLocale(app))
  assert.equal(switchedLocale, 'en')
  assert.equal(doesChromiumLocaleNeedRelaunch(switchedLocale), true)

  // Switching back to 'zh-CN' matches the startup --lang again, clearing the relaunch flag.
  const revertedLocale = syncRadiusLanguage('zh-CN', getElectronSystemLocale(app))
  assert.equal(revertedLocale, 'zh-CN')
  assert.equal(doesChromiumLocaleNeedRelaunch(revertedLocale), false)
})

test('configureStartupChromiumLanguage maps en and Traditional Chinese system fallback to --lang=en-US', (context) => {
  context.after(() => {
    resetStartupChromiumLocaleForTests()
    syncRadiusLanguage('en')
  })

  assert.equal(chromiumLangForRadiusLocale('en'), 'en-US')
  assert.equal(chromiumLangForRadiusLocale('zh-CN'), 'zh-CN')

  const traditionalMac = createMockApp({
    preferredSystemLanguages: ['zh-Hant-TW', 'en-US'],
    systemLocale: 'zh-TW',
    locale: 'zh-TW',
  })
  const startupLocale = configureStartupChromiumLanguage(traditionalMac.app, 'system')
  assert.equal(startupLocale, 'en')
  assert.deepEqual(traditionalMac.appended, [{ name: 'lang', value: 'en-US' }])
  assert.equal(resolveRadiusLocale('system', getElectronSystemLocale(traditionalMac.app)), 'en')
})

test('configureStartupChromiumLanguage respects an explicit --lang command-line flag', (context) => {
  context.after(() => {
    resetStartupChromiumLocaleForTests()
    syncRadiusLanguage('en')
  })

  const { app, appended } = createMockApp({
    preferredSystemLanguages: ['en-US'],
    initialSwitches: { lang: 'zh-CN' },
  })

  const startupLocale = configureStartupChromiumLanguage(app, 'en')
  assert.equal(startupLocale, 'zh-CN')
  assert.deepEqual(appended, [])
  assert.equal(getRadiusLocale(), 'en')
  // App UI is English per preference while Chromium started with explicit --lang=zh-CN.
  assert.equal(doesChromiumLocaleNeedRelaunch(getRadiusLocale()), true)
})

test('buildGeneralSettingsRows shows localized relaunch description only when Chromium locale differs from startup', (context) => {
  context.after(() => {
    resetStartupChromiumLocaleForTests()
    syncRadiusLanguage('en')
  })

  syncRadiusLanguage('en')
  const alignedRow = buildGeneralSettingsRows(
    { ...basePreferences, language: 'en' },
    updateState,
    { ...baseRuntime, chromiumLanguageNeedsRelaunch: false },
  ).find((row) => row.id === 'language')
  assert.equal(alignedRow?.description, undefined)

  syncRadiusLanguage('zh-CN')
  const switchedToZhRow = buildGeneralSettingsRows(
    { ...basePreferences, language: 'zh-CN' },
    updateState,
    { ...baseRuntime, chromiumLanguageNeedsRelaunch: true },
  ).find((row) => row.id === 'language')
  assert.equal(
    switchedToZhRow?.description,
    '重新启动 Radius 后，网页右键菜单与开发者工具也将切换为所选语言。',
  )

  syncRadiusLanguage('en')
  const switchedToEnRow = buildGeneralSettingsRows(
    { ...basePreferences, language: 'en' },
    updateState,
    { ...baseRuntime, chromiumLanguageNeedsRelaunch: true },
  ).find((row) => row.id === 'language')
  assert.equal(
    switchedToEnRow?.description,
    'Relaunch Radius to apply to browser menus and DevTools.',
  )
})

test('property: 300 randomized OS locales, startup flags, live switches, and relaunches preserve invariants', (context) => {
  context.after(() => {
    resetStartupChromiumLocaleForTests()
    syncRadiusLanguage('en')
  })

  let seed = 0x51a7e18
  const nextInt = (bound: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % bound
  }

  const osSamples = ['en-US', 'en-GB', 'zh-CN', 'zh-Hans-US', 'zh-SG', 'zh-Hant-TW', 'zh-HK', 'ja-JP'] as const
  const preferences = ['en', 'zh-CN', 'system'] as const

  for (let run = 0; run < 300; run++) {
    resetStartupChromiumLocaleForTests()
    const osLocale = osSamples[nextInt(osSamples.length)]
    let savedPref = preferences[nextInt(preferences.length)]
    const explicitCli = nextInt(5) === 0 ? (nextInt(2) === 0 ? 'en-US' : 'zh-CN') : null

    const launch = () => {
      const mock = createMockApp({
        preferredSystemLanguages: [osLocale],
        systemLocale: osLocale,
        locale: osLocale,
        ...(explicitCli ? { initialSwitches: { lang: explicitCli } } : {}),
      })
      const bootLocale = configureStartupChromiumLanguage(mock.app, savedPref)
      assert.equal(getElectronSystemLocale(mock.app), osLocale)
      if (!explicitCli) {
        assert.equal(bootLocale, resolveRadiusLocale(savedPref, osLocale))
        assert.deepEqual(mock.appended, [{ name: 'lang', value: chromiumLangForRadiusLocale(bootLocale) }])
        assert.equal(doesChromiumLocaleNeedRelaunch(getRadiusLocale()), false)
      }
      return mock
    }

    let current = launch()
    const steps = 2 + nextInt(5)
    for (let step = 0; step < steps; step++) {
      if (nextInt(3) === 0) {
        // Simulate app relaunch with latest savedPref
        current = launch()
      } else {
        savedPref = preferences[nextInt(preferences.length)]
        const liveLocale = syncRadiusLanguage(savedPref, getElectronSystemLocale(current.app))
        assert.equal(liveLocale, resolveRadiusLocale(savedPref, osLocale))
        const expectedNeedRelaunch = liveLocale !== getStartupChromiumLocale()
        assert.equal(doesChromiumLocaleNeedRelaunch(liveLocale), expectedNeedRelaunch)
        const languageRow = buildGeneralSettingsRows(
          { ...basePreferences, language: savedPref },
          updateState,
          baseRuntime,
        ).find((row) => row.id === 'language')
        assert.equal(Boolean(languageRow?.description), expectedNeedRelaunch)
      }
    }
  }
})
