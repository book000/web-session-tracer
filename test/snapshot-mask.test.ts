import type { Protocol } from 'puppeteer-core'
import { describe, expect, it } from 'vitest'
import { maskPasswordInputs } from '#/tracer/snapshot-mask'

type Snapshot = Protocol.DOMSnapshot.CaptureSnapshotResponse

/** A snapshot of one `<input>` whose value is both an attribute and `.value`. */
function snapshot(inputType: string, sharedTitle = false): Snapshot {
  const strings = ['INPUT', 'type', inputType, 'value', 'hunter2', 'typed', '']
  return {
    strings,
    documents: [
      {
        documentURL: 6,
        title: sharedTitle ? 4 : 6,
        baseURL: 6,
        contentLanguage: 6,
        encodingName: 6,
        publicId: 6,
        systemId: 6,
        frameId: 6,
        nodes: {
          nodeName: [0],
          attributes: [[1, 2, 3, 4]],
          inputValue: { index: [0], value: [5] },
        },
        layout: {
          nodeIndex: [],
          styles: [],
          bounds: [],
          text: [],
          stackingContexts: { index: [] },
        },
        textBoxes: { layoutIndex: [], bounds: [], start: [], length: [] },
      },
    ],
  }
}

describe('maskPasswordInputs', () => {
  it('masks the value attribute and property and erases the originals', () => {
    const result = maskPasswordInputs(snapshot(' PassWord '))

    expect(result.documents[0].nodes.attributes).toEqual([[1, 2, 3, 7]])
    expect(result.documents[0].nodes.inputValue?.value).toEqual([7])
    expect(result.strings).toEqual([
      'INPUT',
      'type',
      ' PassWord ',
      'value',
      '***',
      '***',
      '',
      '***',
    ])
  })

  it('keeps a string that another field still references', () => {
    const result = maskPasswordInputs(snapshot('password', true))

    expect(result.strings[result.documents[0].title]).toBe('hunter2')
    expect(result.documents[0].nodes.attributes).toEqual([[1, 2, 3, 7]])
  })

  it('leaves a text input untouched', () => {
    expect(maskPasswordInputs(snapshot('text'))).toEqual(snapshot('text'))
  })

  it('rejects a response without documents and strings', () => {
    expect(() => maskPasswordInputs({} as Snapshot)).toThrow(
      new TypeError(
        'Unexpected DOMSnapshot response: documents and strings must be arrays'
      )
    )
  })
})
