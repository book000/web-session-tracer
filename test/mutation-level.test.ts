import { describe, expect, it } from 'vitest'
import { computeChangeLevel } from '#/tracer/mutation-level'
import type { RawDomChange } from '#/types'

function change(overrides: Partial<RawDomChange>): RawDomChange {
  return {
    mutationType: 'childList',
    targetPath: '/html[1]/body[1]/div[1]',
    addedNodes: [],
    removedNodes: [],
    attributeName: null,
    attributeValue: null,
    oldValue: null,
    characterData: null,
    ...overrides,
  }
}

const attribute = (attributeName: string): RawDomChange =>
  change({ mutationType: 'attributes', attributeName })

describe('computeChangeLevel', () => {
  it.each([
    [
      'anything inside head, even a visible attribute',
      change({
        mutationType: 'attributes',
        attributeName: 'class',
        targetPath: '/html[1]/head[1]/title[1]',
      }),
      1,
    ],
    [
      'only resource nodes and comments',
      change({ addedNodes: ['SCRIPT', '#comment'], removedNodes: ['LINK'] }),
      1,
    ],
    ['a visible attribute', attribute('style'), 3],
    ['an unlisted aria-* attribute', attribute('aria-busy'), 3],
    ['a data-* attribute', attribute('data-state'), 2],
    ['only text nodes', change({ addedNodes: ['#text'] }), 2],
    ['an added element', change({ addedNodes: ['DIV', '#text'] }), 3],
    ['a removed element', change({ removedNodes: ['SPAN'] }), 3],
    [
      'text mixed with a script',
      change({ addedNodes: ['#text', 'SCRIPT'] }),
      2,
    ],
    ['an empty childList', change({}), 2],
    ['character data', change({ mutationType: 'characterData' }), 2],
    ['an unresolved target path', change({ targetPath: '' }), 2],
  ])('classifies %s', (_name, raw, level) => {
    expect(computeChangeLevel(raw)).toBe(level)
  })
})
