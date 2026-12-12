import { describe, expect, it } from 'vitest'
import { appendRecord, type StartupRecord } from './startupTiming.ts'

const rec = (at: string): StartupRecord => ({ at, sw: true, html: 10, stages: {} })

describe('appendRecord', () => {
  it('新しい記録を先頭に足す', () => {
    expect(appendRecord([rec('a')], rec('b')).map((r) => r.at)).toEqual(['b', 'a'])
  })

  it('上限を超えた古い記録は捨てる', () => {
    expect(appendRecord([rec('a'), rec('b')], rec('c'), 2).map((r) => r.at)).toEqual(['c', 'a'])
  })
})
