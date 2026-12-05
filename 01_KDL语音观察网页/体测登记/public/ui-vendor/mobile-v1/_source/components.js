import { logoUrl } from './brand-asset.js';
/** Small DOM components shared by the homepage and its frontend preview. */
export function element(tag, { className, text, testId, ...attributes } = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (testId) node.dataset.testid = testId;
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) node.setAttribute(name, String(value));
  }
  return node;
}

export function createBrand({ compact = false } = {}) {
  const brand = element('header', { className: compact ? 'kdl-brand kdl-brand--compact' : 'kdl-brand' });
  const logo = element('img', {
    className: 'kdl-brand__logo',
    testId: 'kdl-logo',
    src: logoUrl,
    alt: 'KDL 团队：Know It, Do It, Love It',
    width: compact ? 56 : 180,
    height: compact ? undefined : 80,
    decoding: 'async',
    draggable: 'false',
  });
  const heading = element(compact ? 'h2' : 'h1', {
    className: 'kdl-brand__title', text: '智能观察', id: 'home-title',
  });
  brand.append(logo, heading);
  if (!compact) {
    brand.append(element('p', { className: 'kdl-brand__subtitle', text: '把现场观察，一条条留下。' }));
  }
  return brand;
}

export function createCapsuleField({ id, name, label, placeholder, enterKeyHint = 'next', onInput }) {
  const group = element('div', { className: 'kdl-field', testId: `${name}-field` });
  const labelNode = element('label', { className: 'visually-hidden', text: label, for: id });
  const input = element('input', {
    className: 'kdl-field__input', id, name, type: 'text', placeholder,
    testId: `${name}-input`, autocomplete: 'off', autocapitalize: 'off',
    spellcheck: 'false', inputmode: 'text', enterkeyhint: enterKeyHint,
    'aria-describedby': `home-help ${id}-error`,
  });
  input.required = true;
  const error = element('p', {
    className: 'kdl-field__error', id: `${id}-error`, testId: `${name}-error`,
  });
  error.hidden = true;
  input.addEventListener('input', () => onInput?.(input.value));
  group.append(labelNode, input, error);
  return {
    element: group,
    input,
    setValue(value) { input.value = value; },
    setError(message = '') {
      error.textContent = message;
      error.hidden = !message;
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    },
  };
}

export function createStartButton() {
  const group = element('div', { className: 'kdl-start', testId: 'start-control' });
  const ring = element('div', { className: 'kdl-start__ring' });
  const button = element('button', {
    className: 'kdl-start__button', text: 'GO!', type: 'submit', testId: 'start-button',
    'aria-label': '开始本次观察', 'aria-describedby': 'home-help home-feedback',
  });
  const caption = element('p', { className: 'kdl-start__caption', text: '开始本次观察' });
  ring.append(button);
  group.append(ring, caption);
  return {
    element: group,
    button,
    setState({ disabled, busy = false, preserveAppearance = false }) {
      button.disabled = disabled && !preserveAppearance;
      button.setAttribute('aria-disabled', String(disabled));
      button.setAttribute('aria-busy', String(busy));
      group.dataset.state = preserveAppearance ? 'ready' : busy ? 'busy' : disabled ? 'disabled' : 'ready';
    },
  };
}

export function createFeedback({ id, testId }) {
  const node = element('p', {
    className: 'kdl-feedback', id, testId,
    role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true',
  });
  node.hidden = true;
  return {
    element: node,
    show(message, tone = 'info') {
      node.textContent = message;
      node.dataset.tone = tone;
      node.hidden = !message;
    },
  };
}

export function createTextButton({ text, testId, onClick }) {
  const button = element('button', { className: 'kdl-text-button', text, type: 'button', testId });
  button.addEventListener('click', onClick);
  return button;
}
