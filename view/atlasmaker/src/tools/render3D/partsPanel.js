// The list of the parts of the mesh (one per label): a button that discloses it, a
// checkbox to hide or show each part, a button to show only one, ones to show and hide all.
// Plain DOM, not part of the HTMLMesh panel: the list is long, it scrolls, and a
// label's name is text from a labelset, always set as text, never as markup.


import { element, iconButton } from './toolbar.js';
import { partsIcon } from './icons.js';

/**
 * @param {object} menus The menus of the toolbar
 * @param {function} onChange Called when the parts shown change
 * @returns {{element: HTMLElement, hidden: Set<number>, setParts: function}} The panel, the labels hidden, and how to give it the parts there are
 */
export const createPartsPanel = (menus, onChange) => {
  const hidden = new Set();
  let parts = []; // [{value, name, color: 'rgb(r, g, b)'}]

  const toggle = iconButton('parts-toggle', 'Show or hide the parts of the mesh', partsIcon(), true);
  const list = element('div', { id: 'parts-list', className: 'menu', hidden: true });
  const root = element('div', { id: 'parts', className: 'tool' }, [toggle, list]);
  menus.add(toggle, list);

  const render = () => {
    const showAll = element('button', { type: 'button', id: 'parts-all', textContent: 'Show All', title: 'Show all the parts' });
    showAll.addEventListener('click', () => { hidden.clear(); render(); onChange(); });
    const hideAll = element('button', { type: 'button', id: 'parts-none', textContent: 'Hide All', title: 'Hide all the parts' });
    hideAll.addEventListener('click', () => { parts.forEach((part) => { hidden.add(part.value); }); render(); onChange(); });
    const shown = parts.filter((part) => !hidden.has(part.value)).length;
    const actions = element('div', { className: 'parts-actions' }, [
      element('span', { textContent: `${shown} of ${parts.length} shown` }),
      showAll,
      hideAll
    ]);
    const rows = parts.map((part) => {
      const checkbox = element('input', { type: 'checkbox', checked: !hidden.has(part.value) });
      checkbox.dataset.label = part.value;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) { hidden.delete(part.value); } else { hidden.add(part.value); }
        render();
        onChange();
      });
      const swatch = element('span', { className: 'part-swatch' });
      swatch.style.backgroundColor = part.color;
      const only = element('button', { type: 'button', textContent: 'Only', title: `Show only ${part.name}` });
      only.dataset.label = part.value;
      only.addEventListener('click', () => {
        hidden.clear();
        parts.forEach((other) => { if (other.value !== part.value) { hidden.add(other.value); } });
        render();
        onChange();
      });
      const row = element('div', { className: hidden.has(part.value) ? 'part is-hidden' : 'part' }, [
        element('label', {}, [checkbox, swatch, element('span', { className: 'part-name', textContent: part.name })]),
        only
      ]);
      row.dataset.label = part.value;

      return row;
    });
    list.replaceChildren(actions, ...rows);
  };

  return {
    element: root,
    hidden,

    // the same as its checkboxes and "Show all", for the AR panel
    toggle: (value) => {
      if (!hidden.delete(value)) { hidden.add(value); }
      render();
      onChange();
    },
    showAll: () => {
      hidden.clear();
      render();
      onChange();
    },

    /**
     * @param {object[]} newParts The parts there are, {value, name, color}, in order
     * @returns {void}
     */
    setParts: (newParts) => {
      const same = newParts.length === parts.length && newParts.every((part, i) => ['value', 'name', 'color'].every((k) => part[k] === parts[i][k]));
      if (same) { return; }
      parts = newParts;
      render();
    }
  };
};
