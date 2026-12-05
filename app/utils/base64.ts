// Base64 for byte arrays of any size. `String.fromCharCode(...bytes)` on a whole image throws
// RangeError (too many arguments), so bytes are converted in slices.
const SLICE = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += SLICE) binary += String.fromCharCode(...bytes.subarray(i, i + SLICE))
  return btoa(binary)
}

/** base64url without padding, of the UTF-8 encoding of `text`. */
export function textToBase64url(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
