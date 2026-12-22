// The icons of the toolbar, from docs/3d-ui/svg-icons. Inline SVG: currentColor
// takes the colour of the button. Static text only: safe to set as innerHTML.

const svg = (body, viewBox = '0 0 24 24', size = 18) => `<svg width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true">${body}</svg>`;

// each icon clipped to a disc needs its own id: the same one is in the button and the menu
let clips = 0;
const disc = (body) => {
  clips += 1;

  return svg(`<clipPath id="disc-${clips}"><circle cx="12" cy="12" r="9"/></clipPath><g clip-path="url(#disc-${clips})">${body}</g>`);
};

export const shadingIcons = {
  normal: () => disc('<path d="M16.5 12L24 12L18 1.6L14.25 8.1Z" fill="#CDACD9"/><path d="M14.25 8.1L18 1.6L6 1.6L9.75 8.1Z" fill="#80D9D9"/><path d="M9.75 8.1L6 1.6L0 12L7.5 12Z" fill="#32ACD9"/><path d="M7.5 12L0 12L6 22.4L9.75 15.9Z" fill="#3253D9"/><path d="M9.75 15.9L6 22.4L18 22.4L14.25 15.9Z" fill="#8026D9"/><path d="M14.25 15.9L18 22.4L24 12L16.5 12Z" fill="#CD53D9"/><path d="M16.5 12L14.25 8.1L9.75 8.1L7.5 12L9.75 15.9L14.25 15.9Z" fill="#8080FF"/>'),
  flat: () => disc('<rect width="24" height="24" fill="#878787"/><circle cx="9.5" cy="9.5" r="8.5" fill="#B3B3B3"/>'),
  labels: () => disc('<rect width="24" height="24" fill="#1D9E75"/><path d="M0 0H13C10 5 13 8 10 11C7 14 4 12 0 14Z" fill="#D85A30"/><path d="M13 0H24V13C19 14 17 10 10 11C13 8 10 5 13 0Z" fill="#EF9F27"/><path d="M20.94 13.02L24 24H13c-1-5 1.54-7.53 1.04-13.03 3.5.5 3.88 1.09 6.9 2.05z" fill="#7F77DD"/>')
};

export const chevronIcon = () => svg('<path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>', '0 0 24 24', 10);

export const partsIcon = () => svg('<path d="M10.5 5.5H20.5M10.5 12H20.5M10.5 18.5H20.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="5" cy="5.5" r="2.5" fill="currentColor"/><circle cx="5" cy="12" r="2.5" fill="currentColor"/><circle cx="5" cy="18.5" r="2.5" fill="currentColor"/>');

export const sectionIcon = () => svg('<path d="M12 2.5L20.2 7.25V16.75L12 21.5L3.8 16.75V7.25Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M3.8 12L12 7.25L20.2 12L12 16.75Z" fill="currentColor" fill-opacity=".5" stroke="currentColor" stroke-linejoin="round"/>', '0 0 24 24', 20);

export const vrIcon = () => svg('<path fill="currentColor" d="M102.68 130.03c-1.14 0-2.06.92-2.06 2.05v6.31c0 1.14.92 2.06 2.06 2.06h3.2c2.08 0 1.57-3.69 3.2-3.69s1.12 3.69 3.2 3.69h3.2c1.14 0 2.06-.92 2.06-2.06v-6.31c0-1.13-.92-2.05-2.06-2.05zm2.13 2.91a1.8 1.8 0 1 1 0 3.61 1.8 1.8 0 0 1 0-3.61zm8.55 0a1.8 1.8 0 1 1 0 3.61 1.8 1.8 0 0 1 0-3.61z"/>', '100.6 126.7 17 17', 20);
