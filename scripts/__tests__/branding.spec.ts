// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const read = (path: string) => readFileSync(join(root, path))

/** The size, colour type and first pixel (RGBA) of a PNG; the first row's first pixel is never filtered. */
function png(path: string) {
  const bytes = read(path)
  const idat: Buffer[] = []
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at)
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(bytes.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colourType: bytes[25],
    firstPixel: [...raw.subarray(1, 5)],
  }
}

describe('MTKR-139 app branding', () => {
  const config = read('vite.config.ts').toString()
  it('APP-04.6 names the app Moneytracker with the light-green theme colour', () => {
    expect(config).toContain("name: 'Moneytracker'")
    expect(config).toContain("short_name: 'Moneytracker'")
    expect(config).toContain("theme_color: '#e8f5ea'")
    const html = read('index.html').toString()
    expect(html).toContain('<title>Moneytracker</title>')
    expect(html).toContain('Loading Moneytracker…')
    expect(read('src/startupScreen.ts').toString()).toContain('Moneytracker couldn')
    expect(html).toContain('<meta name="theme-color" content="#e8f5ea">')
  })
  it('APP-04.7 the manifest icons are real size, with transparent corners', () => {
    for (const [file, size] of [
      ['public/pwa-192x192.png', 192],
      ['public/pwa-512x512.png', 512],
    ] as const) {
      const icon = png(file)
      expect([icon.width, icon.height]).toEqual([size, size])
      expect(icon.colourType).toBe(6)
      expect(icon.firstPixel[3]).toBe(0)
    }
    const maskable = png('public/pwa-maskable-512x512.png')
    expect([maskable.width, maskable.height]).toEqual([512, 512])
    expect(config).toContain("purpose: 'maskable'")
    expect(png('public/apple-touch-icon.png').width).toBe(180)
  })
})
