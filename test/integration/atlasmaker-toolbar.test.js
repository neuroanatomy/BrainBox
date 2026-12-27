/* eslint-disable max-lines */
/* global AtlasMakerWidget */
'use strict';

/*
  Browser tests for the toolbar and page-state side of view/atlasmaker/src/atlasmaker-interaction.js:
  loading the command tools, the toolbar's position and minimised state, the pen colour
  button, the chat panel, CSS fullscreen (overlay, moving the viewer to <body> and back),
  the keyboard (Enter in an editable cell, Enter to report a measured length), and
  uploading a volume into the annotation, replacing it or adding to it.
*/

const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const chai = require('chai');
const { assert } = chai;
const chaiHttp = require('chai-http');
chai.use(chaiHttp);
const U = require('../utils.js');

const BERT_FILE = path.join(__dirname, '../../public/test_data/bert_brain.nii.gz');

const openViewer = async (browser) => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await U.blockExternalRequests(page);
  await page.goto(`${U.serverURL}/mri?url=${U.localBertURL}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.AtlasMakerWidget && AtlasMakerWidget.brainImg && AtlasMakerWidget.brainImg.img &&
      AtlasMakerWidget.flagConnected === 1 && AtlasMakerWidget.ontology && AtlasMakerWidget.atlas,
    { timeout: U.longTimeout }
  );

  return { page, pageErrors };
};

const assertArrowKeyChangesSlice = async (page) => {
  const slice = await page.evaluate(() => AtlasMakerWidget.User.slice);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((s) => AtlasMakerWidget.User.slice === s + 1, { timeout: U.shortTimeout }, slice);
};

const inlineDisplay = (page, id) => page.$eval(`#${id}`, (el) => el.style.display);
const computedDisplay = (page, id) => page.$eval(`#${id}`, (el) => getComputedStyle(el).display);

// eslint-disable-next-line max-statements
describe('TESTING THE VIEWER\'S TOOLBAR AND PAGE STATE', function () {
  let browser;
  let viewer;

  before(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout);
    browser = await U.launchBrowser({ headless: true, acceptInsecureCerts: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  });

  beforeEach(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout * 2);
    viewer = await openViewer(browser);
  });

  afterEach(async function () {
    if (viewer && viewer.page) { await viewer.page.close(); }
    viewer = null;
  });

  after(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout);
    if (browser) { await browser.close(); }
    const res = await chai.request(U.serverURL).get('/mri/json')
      .query({ url: U.localBertURL });
    if (res.body && res.body.url) {
      await U.removeMRI({ dirPath: './public' + res.body.url, srcURL: U.localBertURL });
    }
  });

  it('loads every command tool listed in tools.json, and no other', async function () {
    const res = await chai.request(U.serverURL).get('/lib/atlasmaker-tools/tools.json');
    const commands = res.body.filter((t) => t.type === 'cmd').map((t) => `/lib/atlasmaker-tools/${t.name}.js`);
    assert.isAbove(commands.length, 0);
    const { page } = viewer;
    await page.waitForFunction((n) => [...document.scripts].filter((s) => s.src.includes('/lib/atlasmaker-tools/')).length >= n, { timeout: U.shortTimeout }, commands.length);
    const loaded = await page.evaluate(() => [...document.scripts].map((s) => new URL(s.src || 'about:blank').pathname)
      .filter((p) => p.startsWith('/lib/atlasmaker-tools/')));
    assert.sameMembers(loaded, commands);
  }).timeout(U.longTimeout);

  it('minimises and restores the toolbar, giving back its flex layout', async function () {
    const { page } = viewer;
    assert.strictEqual(await inlineDisplay(page, 'tools-maximized'), 'flex');
    await page.evaluate(() => AtlasMakerWidget.changeToolbarDisplay('minimize'));
    assert.strictEqual(await inlineDisplay(page, 'tools-maximized'), 'none');
    assert.strictEqual(await computedDisplay(page, 'tools-minimized'), 'block');
    await page.evaluate(() => AtlasMakerWidget.changeToolbarDisplay('maximize'));
    assert.strictEqual(await inlineDisplay(page, 'tools-maximized'), 'flex', 'the inline flex it had');
    assert.strictEqual(await computedDisplay(page, 'tools-minimized'), 'none');
  }).timeout(U.longTimeout);

  it('minimises and restores the toolbar through its buttons', async function () {
    const { page } = viewer;
    // Outside fullscreen these buttons have no size, so they are clicked from the page rather than with the mouse
    await page.evaluate(() => document.getElementById('display-minimize').click());
    assert.strictEqual(await inlineDisplay(page, 'tools-maximized'), 'none');
    await page.evaluate(() => document.getElementById('tools-minimized').click());
    assert.strictEqual(await inlineDisplay(page, 'tools-maximized'), 'flex');
  }).timeout(U.longTimeout);

  it('docks the toolbar left or right, clearing any position it was dragged to', async function () {
    const { page } = viewer;
    for (const side of ['left', 'right']) {
      // eslint-disable-next-line no-await-in-loop
      const state = await page.evaluate((where) => {
        const panel = document.getElementById('tools-side');
        Object.assign(panel.style, { left: '10px', top: '20px', right: '30px', height: '400px' });
        document.getElementById('tools-maximized').style.height = '300px';
        AtlasMakerWidget.changeToolbarDisplay(where);

        return {
          attr: document.body.getAttribute('data-toolbarDisplay'),
          side: [panel.style.left, panel.style.top, panel.style.right, panel.style.height],
          maximizedHeight: document.getElementById('tools-maximized').style.height
        };
      }, side);
      assert.deepEqual(state, { attr: side, side: ['', '', '', ''], maximizedHeight: '' });
    }
  }).timeout(U.longTimeout);

  it('paints the colour button with the chosen label\'s colour', async function () {
    const { page } = viewer;
    const result = await page.evaluate(() => {
      const index = AtlasMakerWidget.ontology.labels.length > 1 ? 1 : 0;
      AtlasMakerWidget.changePenColor(index);

      return {
        color: AtlasMakerWidget.ontology.labels[index].color,
        value: AtlasMakerWidget.ontology.labels[index].value,
        penValue: AtlasMakerWidget.User.penValue,
        background: getComputedStyle(document.getElementById('color')).backgroundColor
      };
    });
    assert.strictEqual(result.background, `rgb(${result.color[0]}, ${result.color[1]}, ${result.color[2]})`);
    assert.strictEqual(result.penValue, result.value);
  }).timeout(U.longTimeout);

  it('shows the chat panel, focused on its input, and hides it again', async function () {
    const { page } = viewer;
    const state = () => page.evaluate(() => ({
      block: document.getElementById('textInputBlock').style.display,
      chatHidden: document.getElementById('logChat').classList.contains('hidden'),
      scriptHidden: document.getElementById('logScript').classList.contains('hidden'),
      focused: document.activeElement && document.activeElement.id
    }));
    await page.evaluate(() => AtlasMakerWidget.toggleTextInput('none'));
    assert.strictEqual((await state()).block, 'none');
    await page.evaluate(() => AtlasMakerWidget.toggleTextInput('Chat'));
    assert.deepEqual(await state(), { block: 'flex', chatHidden: false, scriptHidden: true, focused: 'msg' });
    await page.evaluate(() => AtlasMakerWidget.toggleTextInput('none'));
    assert.strictEqual((await state()).block, 'none');
  }).timeout(U.longTimeout);

  it('enters CSS fullscreen over a dark overlay, and leaves it back where it was', async function () {
    const { page } = viewer;
    const snapshot = () => page.evaluate(() => {
      const overlay = document.getElementById('blackOverlay');
      const atlasmaker = document.getElementById('atlasmaker');

      return {
        fullscreen: AtlasMakerWidget.fullscreen,
        bodyClass: document.body.classList.contains('atlasmaker-fullscreen'),
        toolbarDisplay: document.body.getAttribute('data-toolbarDisplay'),
        parent: atlasmaker.parentNode.id || atlasmaker.parentNode.tagName,
        sameContainer: atlasmaker === AtlasMakerWidget.container,
        overlays: document.querySelectorAll('#blackOverlay').length,
        overlay: overlay
          ? {
            inBody: overlay.parentNode === document.body,
            position: overlay.style.position,
            inset: [overlay.style.top, overlay.style.left, overlay.style.width, overlay.style.height],
            zIndex: overlay.style.zIndex,
            // the page's background, --nwl-bg (#1a1a1a since nwl-components 3.0.0)
            background: getComputedStyle(overlay).backgroundColor
          }
          : null
      };
    });
    const before = await snapshot();
    assert.include(before, { fullscreen: false, bodyClass: false, parent: 'stereotaxic', overlays: 0 });

    await page.evaluate(() => AtlasMakerWidget.toggleFullscreen());
    const inside = await snapshot();
    assert.include(inside, { fullscreen: true, bodyClass: true, parent: 'BODY', sameContainer: true, overlays: 1 });
    assert.deepEqual(inside.overlay, {
      inBody: true, position: 'fixed', inset: ['0px', '0px', '100%', '100%'], zIndex: '5', background: 'rgb(26, 26, 26)'
    });

    await page.evaluate(() => AtlasMakerWidget.toggleFullscreen());
    const after = await snapshot();
    assert.include(after, { fullscreen: false, bodyClass: false, toolbarDisplay: 'right', parent: 'stereotaxic', sameContainer: true, overlays: 0 });

    // The viewer still responds after being moved around
    await assertArrowKeyChangesSlice(page);
    assert.deepEqual(viewer.pageErrors, []);
  }).timeout(U.longTimeout);

  it('keeps Enter from adding a line in an editable cell', async function () {
    const { page } = viewer;
    await page.evaluate(() => {
      const cell = document.createElement('div');
      cell.id = 'editable-cell';
      cell.setAttribute('contenteditable', 'true');
      cell.textContent = 'Cerebrum';
      document.body.appendChild(cell);
    });
    await page.focus('#editable-cell');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x');
    assert.strictEqual(await page.$eval('#editable-cell', (el) => el.innerHTML), 'Cerebrumx', 'no line break was inserted');
  }).timeout(U.longTimeout);

  it('reports a measured length in the chat when Enter is pressed', async function () {
    const { page } = viewer;
    const result = await page.evaluate(() => {
      const me = AtlasMakerWidget;
      me.User.measureLength = [{ x: 0, y: 0 }, { x: 3, y: 4 }];
      document.activeElement.blur();

      return { wdim: me.brainWdim, hdim: me.brainHdim, before: document.querySelector('#logChat .text').innerHTML };
    });
    await page.keyboard.press('Enter');
    const after = await page.evaluate(() => ({
      text: document.querySelector('#logChat .text').innerHTML,
      measure: AtlasMakerWidget.User.measureLength
    }));
    const length = Math.sqrt(((3 * result.wdim) ** 2) + ((4 * result.hdim) ** 2));
    assert.strictEqual(after.text, `${result.before}Length: ${length}<br>`);
    assert.isNull(after.measure, 'the measurement is finished');
  }).timeout(U.longTimeout);

  it('uploads a volume of the right size into the annotation, through a hidden file input', async function () {
    const { page } = viewer;
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: U.shortTimeout }),
      page.evaluate(() => AtlasMakerWidget.upload())
    ]);
    const input = await page.evaluate(() => {
      const inputs = [...document.querySelectorAll('body > input[type=file]')];

      return inputs.map((el) => ({ display: el.style.display }));
    });
    assert.deepEqual(input, [{ display: 'none' }], 'one hidden file input, in the body');

    const before = await page.evaluate(() => AtlasMakerWidget.atlas.data.reduce((n, v) => n + (v ? 1 : 0), 0));
    await chooser.accept([BERT_FILE]);
    await page.waitForFunction(() => !document.querySelector('body > input[type=file]'), { timeout: U.mediumTimeout });
    await page.waitForFunction((n) => AtlasMakerWidget.atlas.data.reduce((m, v) => m + (v ? 1 : 0), 0) !== n, { timeout: U.mediumTimeout }, before);
    const sample = await page.evaluate(() => {
      const { data } = AtlasMakerWidget.atlas;
      const i = data.findIndex((v) => v > 0);

      return { found: i >= 0 };
    });
    assert.isTrue(sample.found, 'the annotation now holds the uploaded volume');
  }).timeout(U.longTimeout);

  it('adds the non-zero voxels of an uploaded volume to the annotation, keeping the others', async function () {
    const { page } = viewer;
    // a volume with a single labelled voxel, and an annotation with another one
    const bytes = await page.evaluate(() => {
      const me = AtlasMakerWidget;
      const { data } = me.atlas;
      data.fill(0);
      data[20] = 7;
      const volume = Array.from(me.encodeNifti());
      data.fill(0);
      data[10] = 3;
      window.sent = [];
      me.sendAtlasDataMessage = (d) => window.sent.push([d.length, d[10], d[20], d.reduce((n, v) => n + (v ? 1 : 0), 0)]);

      return volume;
    });
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'brainbox-upload-add-'));
    const file = path.join(dir, 'one-voxel.nii.gz');
    await fs.writeFile(file, Buffer.from(bytes));
    try {
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: U.shortTimeout }),
        page.click('#upload-add')
      ]);
      await chooser.accept([file]);
      await page.waitForFunction(() => window.sent.length === 1, { timeout: U.mediumTimeout });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
    const { sent, length } = await page.evaluate(() => ({ sent: window.sent, length: AtlasMakerWidget.atlas.data.length }));
    assert.deepEqual(sent, [[length, 3, 7, 2]], 'both voxels, sent to the server');
  }).timeout(U.longTimeout);

  // Tool buttons are native <button class="nwl-tool-button"> with aria-pressed (UI kit step 9b)

  it('reaches a tool with Tab and selects it with Enter or Space, once', async function () {
    const { page } = viewer;
    const state = () => page.evaluate(() => ({
      focused: document.activeElement.getAttribute('title'),
      outline: getComputedStyle(document.activeElement).outlineStyle,
      pressed: [...document.querySelectorAll('#paintTool .nwl-tool-button')]
        .filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('title')),
      tool: AtlasMakerWidget.User.tool,
      clicks: window.toolClicks
    }));
    await page.evaluate(() => {
      window.toolClicks = 0;
      document.querySelectorAll('#paintTool .nwl-tool-button').forEach((b) => b.addEventListener('click', () => { window.toolClicks += 1; }));
    });
    await page.focus('#paintTool [title="Show"]');
    await page.keyboard.press('Tab');
    assert.deepEqual(await state(), { focused: 'Paint', outline: 'solid', pressed: ['Show'], tool: 'show', clicks: 0 });
    await page.keyboard.press('Enter');
    assert.deepEqual(await state(), { focused: 'Paint', outline: 'solid', pressed: ['Paint'], tool: 'paint', clicks: 1 });
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    assert.deepEqual(await state(), { focused: 'Erase', outline: 'solid', pressed: ['Erase'], tool: 'erase', clicks: 2 });
  }).timeout(U.longTimeout);

  // eslint-disable-next-line max-statements
  it('presses a clicked tool, releases the others of its group, and leaves the keyboard to the viewer', async function () {
    const { page } = viewer;
    const pressed = (sel) => page.$$eval(sel, (bs) => bs.map((b) => `${b.id || b.getAttribute('title')}:${b.getAttribute('aria-pressed')}`));
    assert.deepEqual(await pressed('#penSize .nwl-tool-button'), ['1:true', '2:false', '3:false', '5:false', '10:false', '15:false']);
    await page.click('#penSize [title="5"]');
    assert.deepEqual(await pressed('#penSize .nwl-tool-button'), ['1:false', '2:false', '3:false', '5:true', '10:false', '15:false']);
    assert.strictEqual(await page.evaluate(() => AtlasMakerWidget.User.penSize), 5);
    await page.click('#precise');
    assert.deepEqual(await pressed('#precise'), ['precise:true']);
    await page.click('#precise');
    assert.deepEqual(await pressed('#precise'), ['precise:false']);
    // push buttons are not toggles; no button submits a form
    assert.deepEqual(await pressed('#undo, #save'), ['undo:null', 'save:null']);
    assert.deepEqual(await page.$$eval('#tools-side button', (bs) => bs.filter((b) => b.type !== 'button' || b.form).length), 0);
    // a mouse click leaves the focus on the page, so the viewer's keys still work
    assert.strictEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
    const slice = await page.evaluate(() => AtlasMakerWidget.User.slice);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((s) => AtlasMakerWidget.User.slice === s + 1, { timeout: U.shortTimeout }, slice);
  }).timeout(U.longTimeout);

  // T002 K2c: the full toolbar is nwl-components' toolsFrame (3.9.0) with BrainBox's own parts
  it('has the toolbar frame\'s outline and ids, with BrainBox\'s slider, buttons and pen size in their slots', async function () {
    const { page } = viewer;
    const frame = await page.evaluate(() => {
      const ids = (el) => [...el.children].map((child) => child.id);
      const has = (block, sel) => Boolean(document.querySelector(`#${block} ${sel}`));
      const hasId = (block, id) => has(block, `[id="${id}"]`);
      const loaded = (img) => img.complete && img.naturalWidth > 0;

      return {
        side: ids(document.getElementById('tools-side')),
        maximized: ids(document.getElementById('tools-maximized')),
        header: ['display-minimize', 'toolsDragHandle', 'display-left', 'display-right']
          .map((id) => document.querySelector(`#headerBlock #${id}`) !== null),
        dragHandleEmpty: document.getElementById('toolsDragHandle').children.length === 0,
        textInput: ['logChat', 'msg', 'logScript', 'textInputResize'].map((id) => has('textInputBlock', `#${id}`)),
        slider: has('sliderBlock', '#prev') && has('sliderBlock', '#slice.slider .track') &&
          has('sliderBlock', '#slice.slider .thumb') && has('sliderBlock', '#next'),
        labels: ['prev', 'next'].map((id) => document.getElementById(id).getAttribute('aria-label')),
        buttons: [
          'plane', 'fullscreen', '3drender', 'text', 'bubble', 'script', 'link', 'precise',
          'paintTool', 'color', 'fill', 'undo', 'upload', 'upload-add', 'download', 'save'
        ].filter((id) => !hasId('buttonsBlock', id)),
        penSize: document.querySelectorAll('#penSizeBlock #penSize button').length,
        // the frame's icons are the bundled nwl-components icons, as html-loader gave them
        icons: [...document.querySelectorAll('#bars-icon, #headerBlock img')]
          .map((img) => img.src.startsWith('data:image/svg+xml') && loaded(img)),
        panels: ['loadingIndicator', 'labelset', 'landmarksDialog'].map((id) => document.getElementById(id) !== null)
      };
    });
    assert.deepEqual(frame.side, ['tools-minimized', 'tools-maximized']);
    assert.deepEqual(frame.maximized, ['headerBlock', 'sliderBlock', 'buttonsBlock', 'penSizeBlock', 'notificationsBlock', 'textInputBlock']);
    assert.deepEqual(frame.header, [true, true, true, true]);
    assert.isTrue(frame.dragHandleEmpty, 'no slice number in BrainBox\'s drag handle');
    assert.deepEqual(frame.textInput, [true, true, true, true]);
    assert.isTrue(frame.slider, 'BrainBox\'s - and + buttons and slider are in #sliderBlock');
    assert.deepEqual(frame.labels, ['Previous slice', 'Next slice']);
    assert.deepEqual(frame.buttons, [], 'BrainBox\'s 16 tools are in #buttonsBlock');
    assert.strictEqual(frame.penSize, 6);
    assert.deepEqual(frame.icons, [true, true, true, true]);
    assert.deepEqual(frame.panels, [true, true, true]);
  }).timeout(U.longTimeout);

  it('gives a pressed tool the --nwl-bg-pressed background, and hovers as U7', async function () {
    const { page } = viewer;
    const look = (sel) => page.$eval(sel, (el) => {
      const cs = getComputedStyle(el);

      return `${cs.backgroundColor} ${cs.opacity}`;
    });
    const token = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--nwl-bg-pressed)';
      document.body.appendChild(probe);
      const bg = getComputedStyle(probe).backgroundColor;
      probe.remove();

      return bg;
    });
    // --nwl-bg-pressed, #404040 since nwl-components 3.0.0
    assert.strictEqual(token, 'rgb(64, 64, 64)');
    assert.strictEqual(await look('#plane [aria-pressed="true"]'), `${token} 1`);
    assert.strictEqual(await look('#plane [title="cor"]'), 'rgba(0, 0, 0, 0) 1');
    // hover: a lighter background on a text tool, half opacity on an icon tool and the pen colour
    await page.hover('#plane [title="cor"]');
    assert.strictEqual(await look('#plane [title="cor"]'), `${token} 1`);
    await page.hover('#paintTool [title="Erase"]');
    assert.strictEqual(await look('#paintTool [title="Erase"]'), 'rgba(0, 0, 0, 0) 0.5');
    await page.hover('#color');
    assert.match(await look('#color'), / 0\.5$/u);
  }).timeout(U.longTimeout);

  it('lets only the chat, the script console and editable fields be selected', async function () {
    const { page } = viewer;
    const userSelect = await page.evaluate(() => {
      const of = (el) => getComputedStyle(el).userSelect;
      const all = (sel) => [...new Set([...document.querySelectorAll(sel)].map(of))];
      const log = document.querySelector('#logChat .text');
      log.insertAdjacentHTML('beforeend', '<b>name</b>');

      return {
        page: of(document.body),
        viewer: of(document.getElementById('atlasmaker')),
        chat: all('#logChat, #logChat *'),
        console: all('#logScript, #logScript textarea, #logScript pre'),
        fields: all('input[type="text"], textarea, [contenteditable="true"]')
      };
    });
    assert.deepEqual(userSelect, { page: 'none', viewer: 'none', chat: ['text'], console: ['text'], fields: ['text'] });
  }).timeout(U.longTimeout);

});

