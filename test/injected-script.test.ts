import { JSDOM } from 'jsdom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getInjectedScript } from '#/injected-script'

const HTML = `<!DOCTYPE html><html><head></head><body>
<form id="f" class="login"><input id="user" type="text"><input id="pw" type="password" value="initial"></form>
<div></div><div id="box">text</div><button id="btn" class="a b">Go</button>
</body></html>`

describe('injected script', () => {
  type Payload = Record<string, unknown>

  let dom: JSDOM
  let payloads: Payload[]

  const element = (id: string): HTMLElement => {
    const found = dom.window.document.querySelector<HTMLElement>(`#${id}`)
    if (!found) throw new Error(`No element #${id}`)
    return found
  }

  const record = (data: string): void => {
    payloads.push(JSON.parse(data) as Payload)
  }

  const inject = (): void => {
    dom.window.eval(getInjectedScript())
  }

  const actions = (): Payload[] =>
    payloads.filter((payload) => payload.type === 'user_action')

  /** Lets the MutationObserver deliver, then returns every recorded change. */
  const changes = async (): Promise<Payload[]> => {
    await new Promise((resolve) => setImmediate(resolve))
    return payloads
      .filter((payload) => payload.type === 'mutation')
      .flatMap((payload) => payload.changes as Payload[])
  }

  const fire = (target: EventTarget, type: string, key?: string): void => {
    const event = key
      ? new dom.window.KeyboardEvent(type, { key, bubbles: true })
      : new dom.window.Event(type, { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
  }

  beforeEach(() => {
    dom = new JSDOM(HTML, { runScripts: 'outside-only' })
    payloads = []
    Object.assign(dom.window, {
      __wstEvent: record,
    })
    inject()
  })

  afterEach(() => {
    dom.window.close()
  })

  it('reports a click with the element identity', () => {
    fire(element('btn'), 'click')

    expect(actions()).toEqual([
      {
        type: 'user_action',
        frameType: 'main',
        action: 'click',
        tagName: 'BUTTON',
        elementId: 'btn',
        className: 'a b',
        value: '',
      },
    ])
  })

  it('reports keydown, input and submit', () => {
    const user = element('user') as HTMLInputElement
    user.value = 'alice'
    fire(user, 'keydown', 'e')
    fire(user, 'input')
    fire(element('f'), 'submit')

    expect(actions()).toMatchObject([
      { action: 'keydown', elementId: 'user', key: 'e', value: '' },
      { action: 'input', elementId: 'user', value: 'alice' },
      { action: 'submit', elementId: 'f', className: 'login', value: '' },
    ])
  })

  it('masks the key and value of a password field', () => {
    const password = element('pw') as HTMLInputElement
    password.value = 'hunter2'
    fire(password, 'keydown', 'h')
    fire(password, 'input')

    expect(actions()).toMatchObject([
      { action: 'keydown', key: '***' },
      { action: 'input', value: '***' },
    ])
    expect(JSON.stringify(payloads)).not.toContain('hunter2')
  })

  it('reports a shadow-root keydown with the host as its target', () => {
    const root = element('box').attachShadow({ mode: 'open' })
    const password = dom.window.document.createElement('input')
    password.type = 'password'
    root.append(password)

    password.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', {
        key: 'h',
        bubbles: true,
        composed: true,
      })
    )

    expect(actions()).toMatchObject([{ tagName: 'DIV', elementId: 'box' }])
  })

  it('reports a shadow-root input with the host as its target', () => {
    const root = element('box').attachShadow({ mode: 'open' })
    const password = dom.window.document.createElement('input')
    password.type = 'password'
    root.append(password)

    password.dispatchEvent(
      new dom.window.Event('input', { bubbles: true, composed: true })
    )

    expect(actions()).toMatchObject([{ action: 'input', elementId: 'box' }])
  })

  // Defect: a shadow host that exposes its input's value but no type leaks
  // the whole password.
  it.fails('masks the value of a password exposed by a shadow host', () => {
    const host = element('box')
    Object.assign(host, { value: 'hunter2' })
    const root = host.attachShadow({ mode: 'open' })
    const password = dom.window.document.createElement('input')
    password.type = 'password'
    root.append(password)

    password.dispatchEvent(
      new dom.window.Event('input', { bubbles: true, composed: true })
    )

    expect(actions()).toMatchObject([{ value: '***' }])
  })

  // Defect: at the document level the event target of a shadow-root input is
  // the shadow host, so the password check does not see the input.
  it.fails('masks keys typed into a password field in a shadow root', () => {
    const root = element('box').attachShadow({ mode: 'open' })
    const password = dom.window.document.createElement('input')
    password.type = 'password'
    root.append(password)

    password.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', {
        key: 'h',
        bubbles: true,
        composed: true,
      })
    )

    expect(actions()).toMatchObject([{ key: '***' }])
  })

  it('masks password value attribute mutations and keeps null', async () => {
    const password = element('pw')
    password.setAttribute('value', 'hunter2')
    password.removeAttribute('value')

    expect(await changes()).toMatchObject([
      { attributeName: 'value', oldValue: '***' },
      { attributeName: 'value', oldValue: '***', attributeValue: null },
    ])
    expect(JSON.stringify(payloads)).not.toContain('initial')
    expect(JSON.stringify(payloads)).not.toContain('hunter2')
  })

  it('masks the current value of a mutated password attribute', async () => {
    element('pw').setAttribute('value', 'hunter2')

    expect(await changes()).toMatchObject([
      { attributeValue: '***', oldValue: '***' },
    ])
  })

  it('describes childList, attribute and text mutations', async () => {
    const box = element('box')
    const text = box.firstChild as Text
    text.textContent = 'changed'
    box.dataset.x = '1'
    box.append(dom.window.document.createElement('span'))

    expect(await changes()).toEqual([
      {
        mutationType: 'characterData',
        targetPath: '/html[1]/body[1]/div[2]',
        addedNodes: [],
        removedNodes: [],
        attributeName: null,
        attributeValue: null,
        oldValue: 'text',
        characterData: 'changed',
      },
      {
        mutationType: 'attributes',
        targetPath: '/html[1]/body[1]/div[2]',
        addedNodes: [],
        removedNodes: [],
        attributeName: 'data-x',
        attributeValue: '1',
        oldValue: null,
        characterData: null,
      },
      {
        mutationType: 'childList',
        targetPath: '/html[1]/body[1]/div[2]',
        addedNodes: ['SPAN'],
        removedNodes: [],
        attributeName: null,
        attributeValue: null,
        oldValue: null,
        characterData: null,
      },
    ])
  })

  it('does not stack listeners or observers when injected again', async () => {
    inject()
    fire(element('btn'), 'click')
    fire(element('user'), 'keydown', 'a')
    fire(element('user'), 'input')
    fire(element('f'), 'submit')
    element('box').dataset.x = '1'

    expect(await changes()).toHaveLength(1)
    expect(actions().map((payload) => payload.action)).toEqual([
      'click',
      'keydown',
      'input',
      'submit',
    ])
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('boom')
      },
    ],
    ['is missing', undefined],
  ])('does not break the page when __wstEvent %s', (_name, implementation) => {
    const errors: unknown[] = []
    dom.window.addEventListener('error', (event) => {
      errors.push(event.message)
    })
    Object.assign(dom.window, { __wstEvent: implementation })

    fire(element('btn'), 'click')

    expect(errors).toEqual([])
  })

  it('marks events from a subframe as iframe', () => {
    const frame = dom.window.document.createElement('iframe')
    dom.window.document.body.append(frame)
    const child = frame.contentWindow as unknown as typeof dom.window
    Object.assign(child, {
      __wstEvent: record,
    })
    child.eval(getInjectedScript())

    fire(child.document.body, 'click')

    expect(actions()).toMatchObject([{ frameType: 'iframe' }])
  })
})
