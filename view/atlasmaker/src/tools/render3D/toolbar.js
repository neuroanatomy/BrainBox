// The column of buttons over the rendering, top left: shading, parts, section, and VR
// (augmented reality where the device offers it, else the QR code that opens the mesh
// on one that does). Plain DOM. One menu is open at a time; Escape closes it.
import { chevronIcon, sectionIcon, shadingIcons } from './icons.js';

export const element = (tag, props = {}, children = []) => {
  const el = document.createElement(tag);
  Object.assign(el, props);
  children.forEach((child) => el.appendChild(child));

  return el;
};

// for the static SVG of icons.js only
export const icon = (markup, className = 'icon') => element('span', { className, innerHTML: markup });

export const iconButton = (id, title, markup, menu) => {
  const button = element('button', { id, type: 'button', title, className: 'tool-button' }, [icon(markup)]);
  button.setAttribute('aria-label', title);
  if (menu) {
    button.setAttribute('aria-expanded', 'false');
    button.appendChild(icon(chevronIcon(), 'chevron'));
  }

  return button;
};

/**
 * The menus of the toolbar: opening one closes the others
 * @returns {{add: function, close: function}} add(button, menu) makes the button disclose the menu
 */
export const createMenus = () => {
  const menus = [];
  const set = ({ button, menu }, open) => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  const close = () => { menus.forEach((entry) => { set(entry, false); }); };
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { close(); } });

  return {
    close,
    add: (button, menu) => {
      const entry = { button, menu };
      menus.push(entry);
      button.addEventListener('click', () => {
        const open = menu.hidden;
        close();
        set(entry, open);
      });
    }
  };
};

const SHADINGS = [['normal', 'Normals'], ['flat', 'Flat'], ['labels', 'Labels']];

/**
 * @param {object} o What the button shows and changes
 * @param {object} o.menus The menus, from createMenus
 * @param {string} o.shading The shading at the start
 * @param {function} o.onChange Called with the shading chosen
 * @returns {{element: HTMLElement, set: function}} The button with its menu, and how to show another shading as chosen
 */
export const createShadingTool = ({ menus, shading, onChange }) => {
  const button = iconButton('shading-toggle', 'Coloring of the mesh', shadingIcons[shading](), true);
  const menu = element('div', { id: 'shading-menu', className: 'menu', hidden: true });
  const choices = SHADINGS.map(([mode, text]) => {
    const choice = element('button', { type: 'button' }, [icon(shadingIcons[mode]()), element('span', { textContent: text })]);
    choice.dataset.shading = mode;
    choice.addEventListener('click', () => {
      menus.close();
      onChange(mode);
    });
    menu.appendChild(choice);

    return choice;
  });
  const set = (mode) => {
    button.querySelector('.icon').innerHTML = shadingIcons[mode]();
    choices.forEach((choice) => { choice.setAttribute('aria-pressed', String(choice.dataset.shading === mode)); });
  };
  set(shading);
  menus.add(button, menu);

  return { element: element('div', { className: 'tool' }, [button, menu]), set };
};

/**
 * @param {boolean} pressed Whether the section is shown at the start
 * @param {function} onChange Called with whether to show it
 * @returns {{element: HTMLElement, click: function}} The button, and how to press it
 */
export const createSectionTool = (pressed, onChange) => {
  const button = iconButton('section-toggle', 'Show the section of the viewer', sectionIcon());
  button.setAttribute('aria-pressed', String(pressed));
  button.addEventListener('click', () => {
    const show = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(show));
    onChange(show);
  });

  return { element: element('div', { className: 'tool' }, [button]), click: () => { button.click(); } };
};
