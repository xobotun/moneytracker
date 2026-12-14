import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { setDateTimeDisplay } from '@/format/date'
import AppVersion from '../AppVersion.vue'

const FULL = 'a9b36e18c0ffee0123456789abcdef0123456789'
// 12:41 on the clock of the zone the suite runs in, whichever it is.
const BUILT_AT = new Date(2026, 11, 14, 12, 41).toISOString()

function stub(commit: string, dirty = false, dev = false): void {
  vi.stubGlobal('__APP_COMMIT__', commit)
  vi.stubGlobal('__APP_COMMIT_DIRTY__', dirty)
  vi.stubGlobal('__APP_BUILT_AT__', BUILT_AT)
  vi.stubEnv('DEV', dev)
}

describe('AppVersion', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    setDateTimeDisplay({ date: 'system', time: 'system' })
  })

  it('CONF-10.1 shows the short hash as a link to the commit, opening in a new tab', () => {
    stub(FULL)
    const w = mount(AppVersion)
    expect(w.text()).toContain('Version a9b36e1')
    const a = w.get('a')
    expect(a.text()).toBe('a9b36e1')
    expect(a.attributes('href')).toBe(`https://github.com/xobotun/moneytracker/commit/${FULL}`)
    expect(a.attributes('target')).toBe('_blank')
    expect(a.attributes('rel')).toBe('noopener noreferrer')
    expect(w.text()).not.toContain('dev')
  })

  it('CONF-10.2 shows when the build was made, in the device zone, with the UTC instant on hover', () => {
    stub(FULL)
    setDateTimeDisplay({ date: 'day-first', time: '24h' })
    const w = mount(AppVersion)
    expect(w.text()).toContain('built 14 Dec 2026, 12:41')
    expect(w.find('[title]').attributes('title')).toBe(`Built at ${BUILT_AT} (UTC)`)
  })

  it('CONF-10.3 marks a development build "dev" and a dirty tree "+ changes"', () => {
    stub(FULL, true, true)
    const w = mount(AppVersion)
    expect(w.text()).toContain('· dev')
    expect(w.text()).toContain('· + changes')
  })

  it('CONF-10.4 an unknown commit shows without a link', () => {
    stub('unknown')
    const w = mount(AppVersion)
    expect(w.text()).toContain('Version unknown')
    expect(w.find('a').exists()).toBe(false)
  })
})
