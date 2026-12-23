import { encodeSharedSetup, type SharedSetup } from './shareApp'

// Drawing the setup code (SYNC-14.1). lean-qr is loaded here, when a code is made, never at the
// app's start. The text may hold a token: nothing here logs it or puts it in an error.

/**
 * The QR code of `setup`. The modes are listed so that text beyond ASCII is written as UTF-8:
 * lean-qr's default writes Latin-1 letters (a branch like "café") as ISO-8859-1 under an ECI
 * mark, which jsQR (the scanner) reads as UTF-8 and so as nothing (SYNC-14.2).
 */
export async function makeSetupCode(setup: SharedSetup) {
  const { generate, mode } = await import('lean-qr')
  return generate(encodeSharedSetup(setup), {
    modes: [mode.numeric, mode.alphaNumeric, mode.ascii, mode.utf8],
  })
}
