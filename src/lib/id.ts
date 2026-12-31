/**
 * A UUID v4 for anything that needs to name a newly made thing.
 *
 * `crypto.randomUUID` only exists in a secure context — on a plain-HTTP page
 * (a phone opening the dev server over the tailnet, say) it's `undefined`,
 * and the app crashed at store creation there before this existed.
 * `crypto.getRandomValues` is available everywhere, so the fallback builds
 * the v4 by hand.
 */
export function newId(): string {
  const c = globalThis.crypto
  if (typeof c.randomUUID === 'function') return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant 1
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}