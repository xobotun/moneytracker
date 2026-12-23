import { describe, expect, it } from 'vitest'
import { decodeSharedSetup, encodeSharedSetup } from '../shareApp'

const SETUP = { repo: 'acme-co/budget-data', branch: 'main', token: 'github_pat_FAKE0123456789' }

describe('the Share app payload', () => {
  it('SYNC-14.1 a code made of the repository, branch and token reads back as they were', () => {
    const text = encodeSharedSetup(SETUP)
    expect(decodeSharedSetup(text)).toEqual({ ok: true, setup: SETUP })
  })

  it('SYNC-14.2 a token with quotes, spaces, colons, backslashes and non-Latin letters survives', () => {
    const setup = { ...SETUP, token: 'a"b\\c d:e/f#g?h&i=ü€日本😀' }
    expect(decodeSharedSetup(encodeSharedSetup(setup))).toEqual({ ok: true, setup })
  })

  it('SYNC-14.2 a code that is not this app\'s is refused as foreign, whatever it holds', () => {
    // A valid body behind another app's prefix is still foreign: only this app's prefix opens a code.
    for (const text of [
      encodeSharedSetup(SETUP).replace('moneytracker-setup', 'othertracker-setup'),
      encodeSharedSetup(SETUP).replace('moneytracker-setup:', ''),
      'https://example.com/x', 'hello', '', '{"repo":"a/b","token":"t"}', 'WIFI:S:x;T:WPA;P:y;;']) {
      expect(decodeSharedSetup(text)).toEqual({ ok: false, reason: 'foreign' })
    }
  })

  it('SYNC-14.2 a code of another version is refused as a version this app does not know', () => {
    const text = encodeSharedSetup(SETUP).replace(/:1:/, ':2:')
    expect(decodeSharedSetup(text)).toEqual({ ok: false, reason: 'version' })
  })

  it('SYNC-14.2 a code with a missing, empty or malformed field is refused as incomplete', () => {
    const prefix = encodeSharedSetup(SETUP).replace(/\{.*$/s, '')
    const bad = [
      '{"repo":"acme-co/budget-data","branch":"main"}',
      '{"repo":"","branch":"main","token":"t"}',
      '{"repo":"not a repo","branch":"main","token":"t"}',
      '{"repo":"acme-co/budget-data","branch":"main","token":""}',
      '{"repo":"acme-co/budget-data","branch":"bad..name","token":"t"}',
      '{"repo":"acme-co/budget-data","branch":"main","token":5}',
      '{"repo":"acme-co/budget-data","branch":5,"token":"t"}',
      '{"repo":"acme-co/budget-data","branch":null,"token":"t"}',
      'not json',
      '[]',
    ]
    for (const body of bad) {
      expect(decodeSharedSetup(prefix + body)).toEqual({ ok: false, reason: 'incomplete' })
    }
  })

  it('SYNC-14.1 an empty branch is read as main, like the Branch field', () => {
    const text = encodeSharedSetup({ ...SETUP, branch: '' })
    expect(decodeSharedSetup(text)).toEqual({ ok: true, setup: { ...SETUP, branch: 'main' } })
  })
})
