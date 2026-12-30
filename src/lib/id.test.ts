import { describe, expect, it, vi } from 'vitest'
import { newId } from './id'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('newId', () => {
  it('is a UUID v4 on a native crypto.randomUUID', () => {
    // Whatever node's crypto provides, the native path is the one taken.
    expect(newId()).toMatch(UUID_V4)
  })

  it('falls back to getRandomValues where randomUUID is missing (plain HTTP)', () => {
    // A non-secure context has crypto.getRandomValues but no randomUUID.
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) })
    try {
      const id = newId()
      expect(id).toMatch(UUID_V4)
      expect(new Set(Array.from({ length: 50 }, newId))).toHaveLength(50)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})