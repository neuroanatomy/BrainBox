// The panel of the AR session: shading, what to move, reset, and the parts. It is
// plain DOM, out of the window, drawn in the scene by three's HTMLMesh, which passes
// it the clicks of the controllers. Sizes are doubled, for a sharp texture.

const WIDTH = 720; // pixels: 25 cm in the headset, with the panel's scale in ar.js

const element = (tag, css, text, onClick) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text) { el.textContent = text; }
  if (onClick) { el.addEventListener('click', onClick); }

  return el;
};

const BUTTON = 'height:52px; margin:4px; padding:0; border:2px solid #666; border-radius:10px; font:24px Helvetica,Arial,sans-serif; text-align:center; color:#fff; ';
const button = (text, width, active, onClick) => element(
  'button',
  `${BUTTON}width:${width}px; background:${active ? '#4a9eff' : '#333'};`,
  text,
  onClick
);

/**
 * @param {object} view What the panel shows and changes: state() gives {shading, parts, hidden}
 * @returns {{element: HTMLElement, render: function, movingParts: function}} The panel, how to draw it again, and whether single parts are moved
 */
export const createARPanel = ({ state, setShading, toggleSection, togglePart, showAll, reset }) => {
  const root = element('div', `position:absolute; left:0; top:100%; width:${WIDTH}px; padding:8px; background:#1e1e1e; color:#fff; font:22px Helvetica,Arial,sans-serif;`);
  let single = false;

  // eslint-disable-next-line max-statements
  const render = () => {
    const { shading, parts, hidden, sectionVisible } = state();
    const row = (children) => {
      const el = element('div', 'display:flex;');
      children.forEach((child) => el.appendChild(child));

      return el;
    };
    const shadings = [['labels', 'Labels'], ['normal', 'Normal'], ['flat', 'Flat']]
      .map(([mode, text]) => button(text, 232, mode === shading, () => { setShading(mode); render(); }));
    const actions = [
      button('Move all', 136, !single, () => { single = false; render(); }),
      button('Move parts', 136, single, () => { single = true; render(); }),
      button('Show all', 136, false, () => { showAll(); render(); }),
      button('Reset', 136, false, reset),
      button('Section', 136, sectionVisible, () => { toggleSection(); render(); })
    ];
    const list = element('div', 'display:flex; flex-wrap:wrap;');
    parts.forEach(({ value, name, color }) => {
      const shown = !hidden.has(value);
      const item = button('', 352, false, () => { togglePart(value); render(); });
      item.style.textAlign = 'left';
      item.style.background = shown ? '#333' : '#1e1e1e';
      item.appendChild(element('span', `display:inline-block; width:26px; height:26px; margin:0 12px; vertical-align:middle; background:${shown ? color : '#1e1e1e'};`));
      item.appendChild(element('span', `vertical-align:middle; color:${shown ? '#fff' : '#777'};`, name.slice(0, 22)));
      list.appendChild(item);
    });
    root.replaceChildren(row(shadings), row(actions), list);
  };

  return { element: root, render, movingParts: () => single };
};
