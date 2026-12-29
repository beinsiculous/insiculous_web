// Minimal DOM harness for testing page controllers in Node: FakeElement for the party room's, and
// FakePageElement, a tree with parents and text, for the pages that draw a keep.
export class FakeElement {
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 200, height: 200 };
  }

  constructor(tagName = 'div', id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.focused = false;
    this.style = {
      props: new Map(),
      setProperty(name, value) {
        this.props.set(name, value);
      },
    };
    this.classList = {
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  dispatch(type, event = {}) {
    const payload = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {
        this.propagationStopped = true;
      },
      propagationStopped: false,
      ...event,
    };
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(payload);
    }
    return payload;
  }

  closest() {
    return null;
  }

  focus() {
    this.focused = true;
  }

  querySelector(selector) {
    if (selector.startsWith('#')) {
      const targetId = selector.slice(1);
      if (this.id === targetId) return this;
      for (const child of this.children) {
        const match = child.querySelector?.(selector);
        if (match) return match;
      }
    }
    return null;
  }
}

/** An element of a tree: it knows its parent, its text is its children's, and it takes focus. */
export class FakePageElement extends FakeElement {
  constructor(tagName, page) {
    super(tagName);
    this.page = page;
    this.parent = null;
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (name) => names().includes(name),
      add: (name) => { if (!names().includes(name)) this.className = [...names(), name].join(' '); },
      remove: (name) => { this.className = names().filter((other) => other !== name).join(' '); },
      toggle: (name, isOn) => this.classList[isOn ? 'add' : 'remove'](name),
    };
  }

  get parentElement() {
    return this.parent;
  }

  contains(node) {
    return node === this || (node instanceof FakePageElement && node.parent !== null && this.contains(node.parent));
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  /** Understands `[hidden]` and no other selector. */
  closest(selector) {
    if (selector !== '[hidden]') throw new Error(`the fake page has no closest(${selector})`);
    return this.hidden ? this : this.parent?.closest(selector) ?? null;
  }

  /** Understands `button[aria-pressed]` and no other selector. */
  querySelector(selector) {
    if (selector !== 'button[aria-pressed]') return super.querySelector(selector);
    return this.descendants().find((node) => node.tagName === 'BUTTON' && node.getAttribute('aria-pressed') !== null) ?? null;
  }

  click() {
    this.dispatch('click');
  }

  get textContent() {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }

  set textContent(text) {
    this.replaceChildren(...(text === '' ? [] : [String(text)]));
  }

  get isConnected() {
    return this.parent === null ? this === this.page?.body : this.parent.isConnected;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof FakePageElement) {
        node.remove();
        node.parent = this;
        this.children.push(node);
      } else this.children.push(String(node));
    }
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  insertBefore(node, reference) {
    this.append(node);
    this.children.splice(this.children.indexOf(reference), 0, this.children.pop());
    return node;
  }

  replaceChildren(...nodes) {
    for (const child of this.children) if (child instanceof FakePageElement) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }

  focus() {
    this.page.activeElement = this;
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
    this.dispatch('close');
  }

  /** Every element under this one, itself left out, in document order. */
  descendants() {
    return this.children.filter((child) => child instanceof FakePageElement).flatMap((child) => [child, ...child.descendants()]);
  }
}

/** Put a document and a window on globalThis for code that draws a page. Returns the document. */
export function openFakePage() {
  const page = new FakeElement('document');
  page.createElement = (tag) => new FakePageElement(tag, page);
  page.dispatchEvent = (event) => page.dispatch(event.type);
  page.body = page.createElement('body');
  page.activeElement = page.body;
  page.querySelectorAll = (tag) => page.body.descendants().filter((node) => node.tagName === tag.toUpperCase());
  const windowTarget = new FakeElement('window');
  windowTarget.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.document = page;
  globalThis.window = windowTarget;
  return page;
}
