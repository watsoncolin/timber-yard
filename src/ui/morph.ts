/**
 * Minimal in-place DOM patch. Updates `el`'s children to match `html` while keeping existing nodes
 * where the tag matches, so buttons, focus, and open selects survive live updates.
 */
export function morph(el: HTMLElement, html: string) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  patchChildren(el, tpl.content);
}

function patchChildren(from: Node, to: Node) {
  const a = Array.from(from.childNodes);
  const b = Array.from(to.childNodes);
  for (let i = 0; i < b.length; i++) {
    const src = b[i];
    const cur = a[i];
    if (!cur) { from.appendChild(src.cloneNode(true)); continue; }
    if (!sameKind(cur, src)) { from.replaceChild(src.cloneNode(true), cur); continue; }
    if (src.nodeType === Node.TEXT_NODE || src.nodeType === Node.COMMENT_NODE) {
      if (cur.nodeValue !== src.nodeValue) cur.nodeValue = src.nodeValue;
      continue;
    }
    patchAttrs(cur as Element, src as Element);
    patchChildren(cur, src);
    syncFormState(cur as Element, src as Element);
  }
  for (let i = a.length - 1; i >= b.length; i--) from.removeChild(a[i]);
}

function sameKind(x: Node, y: Node) {
  return x.nodeType === y.nodeType && x.nodeName === y.nodeName;
}

function patchAttrs(cur: Element, src: Element) {
  for (const { name, value } of Array.from(src.attributes)) if (cur.getAttribute(name) !== value) cur.setAttribute(name, value);
  for (const { name } of Array.from(cur.attributes)) if (!src.hasAttribute(name)) cur.removeAttribute(name);
}

function syncFormState(cur: Element, src: Element) {
  if (cur === document.activeElement) return; // never fight the player mid-edit
  if (cur instanceof HTMLSelectElement && src instanceof HTMLSelectElement) {
    const sel = src.querySelector('option[selected]') as HTMLOptionElement | null;
    const v = sel ? sel.value : (src.options[0]?.value ?? '');
    if (cur.value !== v) cur.value = v;
  } else if (cur instanceof HTMLInputElement && src instanceof HTMLInputElement) {
    const v = src.getAttribute('value') ?? '';
    if (cur.type === 'checkbox') cur.checked = src.hasAttribute('checked');
    else if (cur.value !== v) cur.value = v;
  }
}
