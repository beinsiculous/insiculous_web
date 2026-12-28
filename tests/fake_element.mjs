// Minimal DOM harness for testing the party room's page controllers in Node.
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
