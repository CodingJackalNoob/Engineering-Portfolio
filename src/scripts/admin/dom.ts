type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>> & { dataset?: Record<string, string> };

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Array<Node | string>) {
  const node = document.createElement(tag);
  const { dataset, ...rest } = props;
  Object.assign(node, rest);
  if (dataset) Object.assign(node.dataset, dataset);
  node.append(...children);
  return node;
}

export function button(label: string, onClick: () => void, className = 'button small') {
  const node = el('button', { type: 'button', className, textContent: label });
  node.addEventListener('click', onClick);
  return node;
}

export function debounce(run: () => void, wait: number) {
  let timer = 0;
  return Object.assign(() => { window.clearTimeout(timer); timer = window.setTimeout(run, wait); }, { cancel: () => window.clearTimeout(timer) });
}

export function say(target: Element | null, text: string, isError = false) {
  if (!target) return;
  target.textContent = text;
  target.classList.toggle('is-error', isError);
}

/** A yes or no question in the dashboard's own style. Resolves false when dismissed. */
export function confirmAction(title: string, body: string, action: string) {
  return new Promise<boolean>((resolve) => {
    const dialog = el('dialog', { className: 'sheet sheet-small' });
    const heading = el('h2', { id: 'confirm-title', textContent: title });
    const cancel = button('Cancel', () => dialog.close());
    const go = button(action, () => dialog.close('yes'), 'button small danger');
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.append(heading, el('p', { textContent: body }), el('div', { className: 'button-row' }, go, cancel));
    dialog.addEventListener('close', () => { resolve(dialog.returnValue === 'yes'); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

/** Warns before leaving while any of these report unsaved work. */
const unsaved: Array<() => boolean> = [];
export const guardUnsaved = (check: () => boolean) => { unsaved.push(check); };
window.addEventListener('beforeunload', (event) => { if (unsaved.some((check) => check())) event.preventDefault(); });
