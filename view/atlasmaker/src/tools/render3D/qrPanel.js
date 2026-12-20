// A button that shows a QR code of the address of this rendering, to open it on
// another device (a headset, a phone). Plain DOM, as the list of the parts.
import qrcode from 'qrcode-generator';

// The longest address vrqr, the QR reader of the Quest headset, can read: it stops
// at version 10, which holds 271 bytes with the lowest error correction.
const MAX_BYTES = 271;
const MARGIN = 4; // the quiet zone around the code, in modules
const CELL = 8; // the pixels of a module in the image

const element = (tag, props = {}, children = []) => {
  const el = document.createElement(tag);
  Object.assign(el, props);
  children.forEach((child) => el.appendChild(child));

  return el;
};

const qrImage = (url) => {
  const qr = qrcode(0, 'L'); // the smallest version that holds it
  qr.addData(url);
  qr.make();

  return element('img', { id: 'qr-code', alt: 'QR code of the address below', src: qr.createDataURL(CELL, MARGIN * CELL) });
};

/**
 * @param {function} getURL Gives the address of this rendering, when the code is asked for
 * @returns {HTMLElement} The button, with the dialog it opens
 */
export const createQrPanel = (getURL) => {
  const button = element('button', { id: 'qr-button', type: 'button', textContent: 'QR code', title: 'Open this mesh on another device' });
  const close = element('button', { type: 'button', textContent: 'Close' });
  const content = element('div', {});
  const dialog = element('dialog', { id: 'qr-dialog' }, [
    element('p', { textContent: 'Scan to open this mesh. It follows the edits and the section of the viewer, while it is open. Private data cannot be opened this way.' }),
    content,
    close
  ]);
  button.addEventListener('click', () => {
    const url = getURL();
    const tooLong = new TextEncoder().encode(url).length > MAX_BYTES;
    content.replaceChildren(
      tooLong ? element('p', { id: 'qr-too-long', textContent: 'This address is too long for a QR code the headset can read.' }) : qrImage(url),
      element('p', { id: 'qr-url', textContent: url })
    );
    dialog.showModal();
  });
  close.addEventListener('click', () => { dialog.close(); });

  return element('div', { id: 'qr' }, [button, dialog]);
};
