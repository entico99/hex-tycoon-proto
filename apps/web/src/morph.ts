/** Changes what an element holds to new HTML, and keeps every element that stays. So a button can change while it is being clicked. */
export function setHtml(target: Element, html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  morph(target, template.content);
}

function morph(old: ParentNode, next: ParentNode) {
  const fresh = [...next.childNodes];
  fresh.forEach((node, i) => {
    const had = old.childNodes[i];
    if (!had) old.append(node);
    else if (had.nodeName !== node.nodeName) had.replaceWith(node);
    else if (had instanceof Element && node instanceof Element) {
      for (const { name } of [...had.attributes]) if (!node.hasAttribute(name)) had.removeAttribute(name);
      for (const { name, value } of [...node.attributes]) if (had.getAttribute(name) !== value) had.setAttribute(name, value);
      morph(had, node);
    } else if (had.nodeValue !== node.nodeValue) had.nodeValue = node.nodeValue;
  });
  while (old.childNodes.length > fresh.length) old.lastChild!.remove();
}
