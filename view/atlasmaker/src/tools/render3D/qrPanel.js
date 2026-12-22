// The VR button: it enters augmented reality where the device offers it, and elsewhere
// shows a QR code of the address of this rendering, to open it on a device that does
// (a headset, a phone). Plain DOM, as the list of the parts.
import { element, iconButton } from './toolbar.js';
import qrcode from 'qrcode-generator';
import { vrIcon } from './icons.js';

// The longest address vrqr, the QR reader of the Quest headset, can read: it stops
// at version 10, which holds 271 bytes with the lowest error correction.
const MAX_BYTES = 271;
const MARGIN = 4; // the quiet zone around the code, in modules
const CELL = 8; // the pixels of a module in the image


const qrImage = (url) => {
  const qr = qrcode(0, 'L'); // the smallest version that holds it
  qr.addData(url);
  qr.make();

  return element('img', { id: 'qr-code', alt: 'QR code of the address below', src: qr.createDataURL(CELL, MARGIN * CELL) });
};

/**
 * @param {object} o What the button needs
 * @param {object} o.menus The menus of the toolbar, closed when it is used
 * @param {function} o.getURL Gives the address of this rendering, when the code is asked for
 * @param {object} o.ar The augmented reality, from createAR
 * @returns {HTMLElement} The button, with the dialog it opens
 */
export const createVrTool = ({ menus, getURL, ar }) => {
  const button = iconButton('vr-button', 'View in VR/AR', vrIcon());
  const error = element('span', { id: 'ar-error', className: 'menu', hidden: true });
  error.setAttribute('role', 'alert');
  const close = element('button', { type: 'button', textContent: 'Close' });
  const content = element('div', {});
  const dialog = element('dialog', { id: 'qr-dialog' }, [
    element('p', { textContent: 'Scan to open this mesh. It follows the edits and the section of the viewer, while it is open. Private data cannot be opened this way.' }),
    content,
    close
  ]);
  const showQR = () => {
    const url = getURL();
    const tooLong = new TextEncoder().encode(url).length > MAX_BYTES;
    content.replaceChildren(
      tooLong ? element('p', { id: 'qr-too-long', textContent: 'This address is too long for a QR code the headset can read.' }) : qrImage(url),
      element('p', { id: 'qr-url', textContent: url })
    );
    button.setAttribute('aria-pressed', 'true');
    dialog.showModal();
  };
  button.addEventListener('click', () => {
    menus.close();
    error.hidden = true;
    if (!ar.supported()) {
      showQR();

      return;
    }
    ar.enter().catch((err) => {
      console.log('render3D: AR did not start', err.message);
      error.textContent = 'AR did not start';
      error.hidden = false;
    });
  });
  close.addEventListener('click', () => { dialog.close(); });
  dialog.addEventListener('close', () => { button.removeAttribute('aria-pressed'); });

  return element('div', { id: 'vr', className: 'tool' }, [button, error, dialog]);
};
