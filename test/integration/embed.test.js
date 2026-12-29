/* eslint-disable max-lines, max-statements */
'use strict';

const chai = require('chai');
const { assert } = chai;
const chaiHttp = require('chai-http');
chai.use(chaiHttp);
const WebSocket = require('ws');
const zlib = require('zlib');
const U = require('../utils.js');

const wshost = U.wsURL;
const embedURL = (query) => U.serverURL + '/mri/embed?url=' + encodeURIComponent(U.localBertURL) + (query || '');
const hostURL = (query) => U.serverURL + '/test_data/embed-host.html?url=' + encodeURIComponent(U.localBertURL) + (query || '');

const PRIVATE_SOURCE = 'https://example.com/embed-integration-private.nii.gz';
const PRIVATE_PROJECT = 'embedintegrationprivate';

const PLANES = [
  { label: 'Sag', view: 'sag' },
  { label: 'Cor', view: 'cor' },
  { label: 'Axi', view: 'axi' }
];
// Every ordered pair: the failure this guards against was direction-dependent,
// so "cor -> sag" passing tells you nothing about "sag -> cor".
const PLANE_PAIRS = PLANES.flatMap((from) => PLANES.filter((to) => to.view !== from.view).map((to) => [from, to]));
// Two boxes: one roughly the shape a host would pick, one deliberately too
// short for the image, which is where the old layout put the toolbar off-screen.
const HOST_BOX_SIZES = [{ width: 512, height: 670 }, { width: 512, height: 300 }];

const { blockExternalRequests } = U;

/**
 * Read geometry and viewer state from inside a frame.
 *
 * getBoundingClientRect() returns a DOMRect, which has no own enumerable
 * properties and therefore serialises to {} on its way back from the browser -
 * every measurement silently becomes undefined. Copy the fields by hand.
 * @param {Object} ctx A puppeteer page or frame
 * @returns {Promise<Object>} The viewer's current geometry and state
 */
const readViewer = (ctx) => ctx.evaluate(() => {
  const rect = (selector) => {
    const el = document.querySelector(selector);
    if (!el) { return null; }
    const box = el.getBoundingClientRect();

    return { width: box.width, height: box.height, top: box.top, bottom: box.bottom };
  };
  const widget = window.AtlasMakerWidget;
  const container = document.querySelector('#atlasmaker');
  const indicator = document.querySelector('#loadingIndicator');
  const pressed = document.querySelector('#plane .pressed');

  return {
    canvas: rect('#canvas'),
    tools: rect('#tools-side'),
    viewerArea: rect('#viewer-area'),
    innerHeight: window.innerHeight,
    state: container ? container.getAttribute('data-state') : null,
    mode: container ? container.getAttribute('data-mode') : null,
    loadingVisible: indicator ? window.getComputedStyle(indicator).display !== 'none' : null,
    pressedPlane: pressed ? pressed.getAttribute('title') : null,
    view: widget && widget.User ? widget.User.view : null,
    imageView: widget && widget.brainImg ? widget.brainImg.view : null,
    slice: widget && widget.User ? widget.User.slice : null,
    editMode: widget ? widget.editMode : null,
    hasRender3DFrame: Boolean(document.querySelector('#render3d-frame')),
    paintControls: document.querySelectorAll('#paintTool, #link, #save, #undo').length
  };
});

const clickPlane = (ctx, label) => ctx.evaluate((name) => {
  const button = [...document.querySelectorAll('#plane .nwl-tool-button')].find((el) => el.textContent.trim() === name);
  if (!button) { return false; }
  button.click();

  return true;
}, label);

const waitForSlice = (ctx) => ctx.waitForFunction(
  () => window.AtlasMakerWidget && window.AtlasMakerWidget.brainImg && window.AtlasMakerWidget.brainImg.img &&
    window.AtlasMakerWidget.isViewerReady(),
  { timeout: U.longTimeout }
);

const waitForPlane = (ctx, view) => ctx.waitForFunction(
  (v) => window.AtlasMakerWidget.brainImg.view === v,
  { timeout: U.mediumTimeout },
  view
);

/**
 * Wait until the page settles into a state, polling instead of sleeping a fixed time.
 * Gives up quietly after a while: the assertions that follow then say what is wrong.
 * @param {Object} ctx A puppeteer page or frame
 * @param {Function} condition Evaluated in the page, with ...args
 * @param {...*} args Arguments for condition
 * @returns {Promise<void>} Resolves once condition holds, or after U.shortTimeout
 */
const settle = (ctx, condition, ...args) => ctx.waitForFunction(condition, { timeout: U.shortTimeout, polling: 100 }, ...args)
  .then(() => null, () => null);

describe('TESTING THE EMBEDDABLE VIEWER', function () {
  let browser;
  let nativeDb;

  before(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout);
    nativeDb = U.getNativeDB();
    browser = await U.launchBrowser({
      headless: true,
      acceptInsecureCerts: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    // Make the test brain available. It is listed in U.projectTest, which
    // grants 'anyone' file view access, so the embed is publicly viewable.
    await U.waitForTestBrain();

    // A brain nobody may see, for the access-control cases.
    await nativeDb.collection('project').insertOne({
      name: 'Embed Integration Private Project',
      shortname: PRIVATE_PROJECT,
      owner: 'foo',
      collaborators: {
        list: [
          {
            userID: 'anyone',
            username: 'anyone',
            nickname: 'anyone',
            access: { collaborators: 'none', annotations: 'none', files: 'none' }
          }
        ]
      },
      files: { list: [] },
      annotations: { list: [] }
    });
    await nativeDb.collection('mri').insertOne({
      source: PRIVATE_SOURCE,
      name: 'Private Integration Brain',
      url: '/data/embedintegrationprivate/',
      mri: { atlas: [{ name: 'Default', project: PRIVATE_PROJECT, filename: 'Atlas.nii.gz', labels: 'foreground.json' }] }
    });
  });

  after(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout);
    if (browser) { await browser.close(); }
    await nativeDb.collection('project').deleteMany({ shortname: PRIVATE_PROJECT });
    await nativeDb.collection('mri').deleteMany({ source: PRIVATE_SOURCE });
    await nativeDb.collection('embedWsTicket').deleteMany({ mriSource: { $in: [PRIVATE_SOURCE, U.localBertURL] } });

    const res = await chai.request(U.serverURL).get('/mri/json')
      .query({ url: U.localBertURL });
    if (res.body && res.body.url) {
      await U.removeMRI({ dirPath: './public' + res.body.url, srcURL: U.localBertURL });
    }
  });

  describe('E1: the embed renders a brain', function () {
    let page;
    const errors = [];

    before(async function () {
      // eslint-disable-next-line no-invalid-this
      this.timeout(U.longTimeout);
      page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      page.on('pageerror', (err) => errors.push(err.message.split('\n')[0]));
      await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
      await waitForSlice(page);
    });

    after(async function () {
      if (page) { await page.close(); }
    });

    it('draws a slice, with no page errors', async function () {
      const viewer = await readViewer(page);
      assert.isAbove(viewer.canvas.width, 0);
      assert.isAbove(viewer.canvas.height, 0);
      assert.strictEqual(viewer.state, 'ready');
      assert.deepStrictEqual(errors, []);
    }).timeout(U.mediumTimeout);
  });

  describe('E1b: annotation=none shows the bare MRI', function () {
    let page;
    let withAtlas;
    const errors = [];
    const sentTypes = [];

    before(async function () {
      // eslint-disable-next-line no-invalid-this
      this.timeout(U.longTimeout);
      page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      page.on('pageerror', (err) => errors.push(err.message.split('\n')[0]));
      // blockExternalRequests aborts requests to other hosts, which Chrome logs
      // as a failed resource load: that is the test harness, not the viewer
      page.on('console', (msg) => {
        if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) { errors.push(msg.text()); }
      });
      // record what the page asks of the WebSocket server
      const cdp = await page.createCDPSession();
      await cdp.send('Network.enable');
      cdp.on('Network.webSocketFrameSent', ({ response }) => {
        try {
          const msg = JSON.parse(response.payloadData);
          sentTypes.push(msg.type === 'userData' ? 'userData:' + (msg.description === 'sendAtlas' ? 'sendAtlas' : 'other') : msg.type);
        } catch (err) { /* binary or non-JSON frame */ }
      });
      await page.goto(embedURL('&annotation=none&view=cor'), { waitUntil: 'domcontentloaded' });
      await waitForSlice(page);

      withAtlas = await browser.newPage();
      await blockExternalRequests(withAtlas);
      await withAtlas.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
      await waitForSlice(withAtlas);
    });

    after(async function () {
      if (page) { await page.close(); }
      if (withAtlas) { await withAtlas.close(); }
    });

    it('draws a slice with no atlas, no atlas request and no errors', async function () {
      const viewer = await readViewer(page);
      assert.strictEqual(viewer.state, 'ready');
      assert.isAbove(viewer.canvas.width, 0);
      assert.deepStrictEqual(errors, []);
      assert.notInclude(sentTypes, 'userData:sendAtlas');
      assert.include(sentTypes, 'requestSlice');
      const state = await page.evaluate(() => ({
        atlas: window.AtlasMakerWidget.atlas || null,
        atlasFilename: window.AtlasMakerWidget.User.atlasFilename,
        editMode: window.AtlasMakerWidget.editMode
      }));
      assert.isNull(state.atlas);
      assert.isNotOk(state.atlasFilename);
      assert.strictEqual(state.editMode, 0);
    }).timeout(U.mediumTimeout);

    it('still loads when the WebSocket opens late (the user data must wait for it)', async function () {
      const slow = await browser.newPage();
      try {
        await slow.setViewport({ width: 512, height: 670 });
        await blockExternalRequests(slow);
        // hand the page's onopen handler its event 1.5 s after the real one,
        // as on a slow network: a send made before that is dropped
        await slow.evaluateOnNewDocument(() => {
          const NativeWebSocket = window.WebSocket;
          window.WebSocket = class extends NativeWebSocket {
            set onopen(fn) { super.onopen = (ev) => setTimeout(() => fn.call(this, ev), 1500); }
            get onopen() { return super.onopen; }
          };
        });
        await slow.goto(embedURL('&annotation=none&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(slow);
        assert.strictEqual((await readViewer(slow)).state, 'ready');
      } finally {
        await slow.close();
      }
    }).timeout(U.mediumTimeout);

    it('removes the 3D button, which needs an atlas', async function () {
      assert.isNull(await page.$('#plane [title="3d"]'));
      assert.isNotNull(await page.$('#plane [title="cor"]'));
    });

    it('leaves the default (no annotation parameter) unchanged: it still has the 3D button', async function () {
      assert.isNotNull(await withAtlas.$('#plane [title="3d"]'));
    });
  });

  describe('E2: loading and error states', function () {
    it('shows a loading overlay, then hides it once a slice is drawn', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL(), { waitUntil: 'domcontentloaded' });
        const loading = await readViewer(page);
        assert.strictEqual(loading.state, 'loading');
        assert.isTrue(loading.loadingVisible, 'the viewer should say it is loading');

        await waitForSlice(page);
        const ready = await readViewer(page);
        assert.strictEqual(ready.state, 'ready');
        assert.isFalse(ready.loadingVisible, 'the overlay should go away once there is something to see');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('shows a chromeless message when the brain does not exist', async function () {
      const res = await chai.request(U.serverURL).get('/mri/embed')
        .query({ url: 'https://example.com/no-such-brain-at-all.nii.gz' });
      assert.strictEqual(res.statusCode, 404);
      // The full `error` template pulls in the whole site header, menu and
      // login - unusable inside a 512px iframe on someone else's page.
      assert.notInclude(res.text, 'id="menu"');
      assert.include(res.text, 'could not be found');
    }).timeout(U.mediumTimeout);

    it('honours the requested plane from the first paint, before loading finishes', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=axi'), { waitUntil: 'domcontentloaded' });
        const loading = await readViewer(page);
        assert.strictEqual(loading.pressedPlane, 'axi', 'the toolbar must not claim a plane the viewer is not showing');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);
  });

  describe('E3: plane switching', function () {
    let page;

    before(async function () {
      // eslint-disable-next-line no-invalid-this
      this.timeout(U.longTimeout);
      page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
      await waitForSlice(page);
    });

    after(async function () {
      if (page) { await page.close(); }
    });

    // Parameterised cases: one test per combination, so a failure names the
    // exact transition or box size that broke.
    // eslint-disable-next-line mocha/no-setup-in-describe
    PLANE_PAIRS.forEach(([from, to]) => {
      it(`updates the image and the toolbar going ${from.view} -> ${to.view}`, async function () {
        assert.isTrue(await clickPlane(page, from.label));
        await waitForPlane(page, from.view);
        assert.isTrue(await clickPlane(page, to.label));
        await waitForPlane(page, to.view);

        const viewer = await readViewer(page);
        assert.strictEqual(viewer.view, to.view);
        assert.strictEqual(viewer.imageView, to.view);
        assert.strictEqual(viewer.pressedPlane, to.view);
      }).timeout(U.longTimeout);
    });
  });

  describe('E4: interacting before the brain has loaded', function () {
    it('ignores a plane click during loading, and works normally afterwards', async function () {
      const page = await browser.newPage();
      const errors = [];
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      page.on('pageerror', (err) => errors.push(err.message.split('\n')[0]));
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await clickPlane(page, 'Axi');
        await U.delay(500);

        const during = await readViewer(page);
        assert.deepStrictEqual(errors, [], 'clicking while loading must not throw');
        assert.strictEqual(during.view, 'cor', 'the click should be inert, not half-applied');

        await waitForSlice(page);
        assert.isTrue(await clickPlane(page, 'Sag'));
        await page.waitForFunction(() => window.AtlasMakerWidget.brainImg.view === 'sag', { timeout: U.mediumTimeout });
        assert.deepStrictEqual(errors, []);
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);
  });

  describe('E5/E7: the viewer fits whatever box the host gives it', function () {
    // E7 is the same assertion with no host listener at all: embed-host.html
    // resizes the iframe, but here we load the embed directly, so nothing is
    // adjusting anything. The layout has to stand on its own.
    // Parameterised cases: one test per combination, so a failure names the
    // exact transition or box size that broke.
    // eslint-disable-next-line mocha/no-setup-in-describe
    HOST_BOX_SIZES.forEach((size) => {
      it(`keeps the toolbar reachable and the image inside the box at ${size.width}x${size.height}`, async function () {
        const page = await browser.newPage();
        await page.setViewport(size);
        await blockExternalRequests(page);
        try {
          await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
          await waitForSlice(page);

          for (const label of ['Sag', 'Cor', 'Axi']) {
            // eslint-disable-next-line no-await-in-loop
            await clickPlane(page, label);
            // eslint-disable-next-line no-await-in-loop
            await waitForPlane(page, label.toLowerCase());
            // eslint-disable-next-line no-await-in-loop
            await settle(page, () => {
              const tools = document.querySelector('#tools-side').getBoundingClientRect();
              const canvas = document.querySelector('#canvas').getBoundingClientRect();
              const area = document.querySelector('#viewer-area').getBoundingClientRect();

              return Math.round(tools.bottom) <= window.innerHeight + 1 && canvas.height > 0 &&
                Math.round(canvas.height) <= Math.round(area.height) + 1;
            });
            // eslint-disable-next-line no-await-in-loop
            const viewer = await readViewer(page);
            assert.isAtMost(Math.round(viewer.tools.bottom), viewer.innerHeight + 1,
              `the ${label} toolbar must be inside the visible box`);
            assert.isAbove(viewer.canvas.height, 0, `the ${label} image must still be visible`);
            assert.isAtMost(Math.round(viewer.canvas.height), Math.round(viewer.viewerArea.height) + 1,
              `the ${label} image must not overflow its area`);
          }
        } finally {
          await page.close();
        }
      }).timeout(U.longTimeout);
    });
  });

  describe('E6: the host page is told what height to use', function () {
    // Note the test brain (bert) is 256^3 isotropic, so all three planes have
    // the same aspect ratio and therefore the same ideal height. Asserting
    // "sagittal is shorter than coronal" would only pass by accident of the
    // fixture; what matters, and what is checked here, is that the height the
    // host applies is the one the geometry implies, and that it can come *down*
    // as well as up - the original bug being that it could only ever grow.
    it('applies the height the current plane actually needs, and can shrink back to it', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 900, height: 900 });
      await blockExternalRequests(page);
      try {
        await page.goto(hostURL(), { waitUntil: 'domcontentloaded' });

        const frame = await page.waitForFrame((f) => f.url().includes('/mri/embed'), { timeout: U.mediumTimeout })
          .catch(() => { throw new Error('the host page never embedded the viewer'); });
        await waitForSlice(frame);

        const iframeHeight = () => page.evaluate(() => Math.round(document.getElementById('brainbox-embed').getBoundingClientRect().height));
        const expectedHeight = () => frame.evaluate(() => {
          const widget = window.AtlasMakerWidget;
          const toolbar = document.getElementById('tools-side');
          const aspect = (widget.brainW * widget.brainWdim) / (widget.brainH * widget.brainHdim);

          return Math.round(document.documentElement.clientWidth / aspect) + toolbar.offsetHeight;
        });

        const heights = {};
        for (const label of ['Cor', 'Sag', 'Axi']) {
          // eslint-disable-next-line no-await-in-loop
          await clickPlane(frame, label);
          // eslint-disable-next-line no-await-in-loop
          await waitForPlane(frame, label.toLowerCase());
          // eslint-disable-next-line no-await-in-loop
          const expected = await expectedHeight();
          // eslint-disable-next-line no-await-in-loop
          await settle(page, (h) => Math.abs(document.getElementById('brainbox-embed').getBoundingClientRect().height - h) <= 2, expected);
          // eslint-disable-next-line no-await-in-loop
          heights[label] = { applied: await iframeHeight(), expected };
        }
        for (const label of Object.keys(heights)) {
          assert.closeTo(heights[label].applied, heights[label].expected, 2,
            `the ${label} plane should be given the height its aspect ratio implies`);
        }

        // Force the box far too tall from the host side: the embed must pull it
        // back down. This is the direction the old implementation could never
        // manage, since it reported document.body.scrollHeight - a number
        // clamped by the very box it was trying to change.
        const settled = await iframeHeight();
        await page.evaluate(() => { document.getElementById('brainbox-embed').style.height = '1400px'; });

        let corrected = null;
        for (let i = 0; i < 20; i += 1) {
          // eslint-disable-next-line no-await-in-loop
          await U.delay(250);
          // eslint-disable-next-line no-await-in-loop
          corrected = await iframeHeight();
          if (Math.abs(corrected - settled) <= 2) { break; }
        }
        assert.closeTo(corrected, settled, 2, 'the embed must be able to shrink the box, not only grow it');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);
  });

  describe('E8: the embed is read-only', function () {
    it('leaves the visitor\'s pointer alone over the image', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL(), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        // AtlasMaker hides the pointer over the canvas and draws a brush-sized
        // square instead. With nothing to paint, that just makes the pointer
        // disappear whenever it crosses the brain.
        const pointer = await page.evaluate(() => {
          const canvas = document.querySelector('#canvas');
          const brush = document.querySelector('#cursor');

          return {
            canvasCursor: window.getComputedStyle(canvas).cursor,
            brushVisible: brush ? window.getComputedStyle(brush).display !== 'none' : false
          };
        });

        assert.notStrictEqual(pointer.canvasCursor, 'none', 'the pointer must stay visible over the image');
        assert.isFalse(pointer.brushVisible, 'there is no brush to show in a read-only viewer');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('offers no editing controls and never claims edit rights', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 512, height: 670 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL(), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        const viewer = await readViewer(page);
        assert.strictEqual(viewer.paintControls, 0, 'the embed toolbar must expose no way to modify anything');
        assert.strictEqual(viewer.editMode, 0);
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('mints a ticket the WebSocket server treats as an embed connection', function (done) {
      // Proves the whole chain over the real stack: the rendered page carries a
      // real ticket, and the socket opened with it is scoped to this one brain.
      // Asking for a different brain's atlas over that socket must be refused -
      // something the server only does for embed-tagged connections.
      // eslint-disable-next-line no-invalid-this
      this.timeout(U.longTimeout);

      chai.request(U.serverURL).get('/mri/embed')
        .query({ url: U.localBertURL })
        .then((res) => {
          const match = res.text.match(/var embedWsTicket = "([^"]+)"/);
          assert.isNotNull(match, 'the embed page must carry a WebSocket ticket');
          const [, ticket] = match;

          const socket = new WebSocket(wshost + '?embedTicket=' + ticket);
          let settled = false;
          const finish = (err) => {
            if (settled) { return; }
            settled = true;
            socket.close();
            done(err);
          };

          socket.on('open', () => {
            socket.send(JSON.stringify({
              type: 'userData',
              description: 'allUserData',
              user: {
                username: 'foo',
                editMode: 1, // a lie the server must not believe
                dirname: '/data/somewhere-else/',
                atlasFilename: 'Atlas.nii.gz',
                source: 'https://example.com/another-brain.nii.gz'
              }
            }));
            socket.send(JSON.stringify({ type: 'userData', description: 'sendAtlas' }));
            // No atlas should come back for a brain outside this ticket's scope. The server
            // rejects the request as soon as it reads it, so a short wait is enough.
            setTimeout(() => { finish(); }, 2000);
          });

          socket.on('message', (data) => {
            if (Buffer.isBuffer(data)) {
              finish(new Error('an embed connection received atlas data for a brain outside its scope'));
            }
          });

          socket.on('error', (err) => { finish(err); });
        })
        .catch(done);
    });
  });

  // app.js creates them at start-up (NeuroWebLab's ensureTicketIndex, 1.12.0):
  // tickets are looked up by token, and MongoDB removes them past their expiryDate
  describe('E8b: the tickets\' indexes', function () {
    it('has token_1, and expiryDate_1 with expireAfterSeconds 0', async function () {
      const indexes = await nativeDb.collection('embedWsTicket').indexes();
      const byName = Object.fromEntries(indexes.map((index) => [index.name, index]));
      assert.deepEqual(byName.token_1 && byName.token_1.key, { token: 1 });
      assert.deepEqual(byName.expiryDate_1 && byName.expiryDate_1.key, { expiryDate: 1 });
      assert.strictEqual(byName.expiryDate_1.expireAfterSeconds, 0);
    });
  });

  describe('E9: access control', function () {
    it('refuses to embed a private brain', async function () {
      const res = await chai.request(U.serverURL).get('/mri/embed')
        .query({ url: PRIVATE_SOURCE });
      assert.strictEqual(res.statusCode, 403);
      assert.notInclude(res.text, 'id="menu"');
    }).timeout(U.mediumTimeout);

    it('refuses to render a private brain in 3D', async function () {
      const res = await chai.request(U.serverURL).get('/mri/render3d')
        .query({ url: PRIVATE_SOURCE });
      assert.strictEqual(res.statusCode, 403);
    }).timeout(U.mediumTimeout);

    it('declares itself framable', async function () {
      const res = await chai.request(U.serverURL).get('/mri/embed')
        .query({ url: U.localBertURL });
      assert.strictEqual(res.headers['content-security-policy'], 'frame-ancestors *');
    }).timeout(U.mediumTimeout);

    it('reflects only the parameters the viewer understands, escaped', async function () {
      const res = await chai.request(U.serverURL).get('/mri/embed')
        .query({
          url: U.localBertURL,
          view: 'cor',
          evil: '</script><img src=x onerror=alert(1)>'
        });
      const match = res.text.match(/var params = (.*);/);
      assert.isNotNull(match);
      const params = JSON.parse(match[1]);
      assert.notProperty(params, 'evil');
      assert.notInclude(res.text.toLowerCase(), '</script><img');
    }).timeout(U.mediumTimeout);
  });

  describe('E10: 3D rendering happens in place', function () {
    it('mounts the renderer in the viewer area instead of opening a tab', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      await blockExternalRequests(page);

      // The nested render iframe and the mesher's blob-URL worker are targets
      // too, so only count real tabs/windows.
      const openedPages = [];
      const onTarget = (target) => { if (target.type() === 'page') { openedPages.push(target.url()); } };
      browser.on('targetcreated', onTarget);

      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        const before = await readViewer(page);

        assert.isTrue(await clickPlane(page, '3D'));
        await page.waitForFunction(() => Boolean(document.querySelector('#render3d-frame')), { timeout: U.mediumTimeout });

        const during = await readViewer(page);
        assert.isTrue(during.hasRender3DFrame);
        assert.strictEqual(during.mode, '3d');
        assert.deepStrictEqual(openedPages, [], 'a 3D render must not send the visitor to another tab');
        assert.isAtMost(Math.round(during.tools.bottom), during.innerHeight + 1, 'the toolbar must stay usable in 3D');

        // Back to the plane it came from.
        assert.isTrue(await clickPlane(page, 'Cor'));
        await page.waitForFunction(() => !document.querySelector('#render3d-frame'), { timeout: U.mediumTimeout })
          .catch(() => { throw new Error('the 3D view could not be dismissed'); });
        const after = await readViewer(page);
        assert.isFalse(after.hasRender3DFrame);
        assert.strictEqual(after.view, before.view, 'the plane must survive the round trip');
        assert.strictEqual(after.slice, before.slice, 'the slice must survive the round trip');
      } finally {
        browser.off('targetcreated', onTarget);
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('draws the displayed section as a transparent slab in the 3D view, and moves it with the slice', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      // The test brain has no saved annotation: the renderer is given a small
      // synthetic one, with the dimensions of the brain.
      let atlas = null;
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        if (!U.isLocalURL(req.url())) { req.abort(); } else if (atlas && req.url().includes('/Atlas.nii.gz')) {
          req.respond({ status: 200, contentType: 'application/gzip', headers: { 'Access-Control-Allow-Origin': '*' }, body: atlas });
        } else { req.continue(); }
      });
      const frameState = () => page.evaluate(() => {
        const frame = document.querySelector('#render3d-frame');

        return frame && frame.contentWindow.render3DSectionState ? frame.contentWindow.render3DSectionState() : null;
      });
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        const { dim, pixdim } = await page.evaluate(() => ({ dim: window.AtlasMakerWidget.User.dim, pixdim: window.AtlasMakerWidget.User.pixdim }));
        const nii = Buffer.alloc(352 + dim[0] * dim[1] * dim[2]);
        dim.forEach((d, n) => { nii.writeInt16LE(d, 42 + 2 * n); nii.writeFloatLE(pixdim[n], 80 + 4 * n); });
        nii.writeInt16LE(2, 72); // uint8
        nii.writeFloatLE(352, 108); // vox_offset
        // a block of 5 voxels around the middle of the volume
        for (let z = -2; z <= 2; z += 1) {
          for (let y = -2; y <= 2; y += 1) {
            for (let x = -2; x <= 2; x += 1) {
              nii[352 + Math.floor(dim[0] / 2) + x + dim[0] * (Math.floor(dim[1] / 2) + y + dim[1] * (Math.floor(dim[2] / 2) + z))] = 1;
            }
          }
        }
        atlas = await new Promise((resolve, reject) => { zlib.gzip(nii, (err, out) => (err ? reject(err) : resolve(out))); });
        assert.isTrue(await clickPlane(page, '3D'));
        await page.waitForFunction(() => {
          const frame = document.querySelector('#render3d-frame');
          const state = frame && frame.contentWindow.render3DSectionState && frame.contentWindow.render3DSectionState();

          return Boolean(state && state.chunks > 0);
        }, { timeout: U.longTimeout });
        const off = await frameState();
        assert.isFalse(off.visible, 'the section is off until asked for');
        assert.strictEqual(off.contourSegments, 0);
        await page.evaluate(() => document.querySelector('#render3d-frame').contentDocument.getElementById('section-toggle').click());

        const first = await frameState();
        const expected = await page.evaluate(() => window.AtlasMakerWidget.getSectionPlane());
        assert.strictEqual(first.section.view, 'cor');
        assert.strictEqual(first.color, 0x999999, 'the slab is grey');
        assert.isAbove(first.contourSegments, 0, 'the plane cuts the mask: its contour is drawn');
        assert.deepStrictEqual(first.section, expected);
        // one voxel thick along the axis the plane is perpendicular to, the volume's extent otherwise
        const thin = first.scale.indexOf(Math.min(...first.scale));
        assert.strictEqual(thin, expected.axis);

        // a scene that does not change is not drawn again and again
        await U.delay(400);
        const idleA = (await frameState()).renders;
        await U.delay(400);
        assert.strictEqual((await frameState()).renders, idleA, 'nothing changed: nothing is drawn');

        // another slice moves the slab, by that many voxels
        await page.evaluate(() => window.AtlasMakerWidget.changeSlice(window.AtlasMakerWidget.User.slice + 10));
        await page.waitForFunction((voxel) => {
          const state = document.querySelector('#render3d-frame').contentWindow.render3DSectionState();

          return Math.abs(state.section.voxel - voxel) === 10;
        }, { timeout: U.mediumTimeout }, first.section.voxel);
        const moved = await frameState();
        assert.strictEqual(Math.abs(moved.section.voxel - first.section.voxel), 10);
        assert.isAbove(moved.renders, idleA, 'a new section is drawn');
        assert.strictEqual(moved.contourSegments, 0, 'ten slices away the plane no longer meets the mask');
        assert.isAbove(Math.abs(moved.position[expected.axis] - first.position[expected.axis]), 0);
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('makes one mesh per label, in the colour of the label', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      let atlas = null;
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        if (!U.isLocalURL(req.url())) { req.abort(); } else if (atlas && req.url().includes('/Atlas.nii.gz')) {
          req.respond({ status: 200, contentType: 'application/gzip', headers: { 'Access-Control-Allow-Origin': '*' }, body: atlas });
        } else { req.continue(); }
      });
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        const { dim, pixdim } = await page.evaluate(() => ({ dim: window.AtlasMakerWidget.User.dim, pixdim: window.AtlasMakerWidget.User.pixdim }));
        const nii = Buffer.alloc(352 + dim[0] * dim[1] * dim[2]);
        dim.forEach((d, n) => { nii.writeInt16LE(d, 42 + 2 * n); nii.writeFloatLE(pixdim[n], 80 + 4 * n); });
        nii.writeInt16LE(2, 72);
        nii.writeFloatLE(352, 108);
        // two labels side by side in the middle of the volume, and a third far away (not in the labelset)
        const put = (x0, y0, z0, n, value) => {
          for (let i = 0; i < n ** 3; i += 1) {
            nii[352 + x0 + (i % n) + dim[0] * (y0 + (Math.floor(i / n) % n) + dim[1] * (z0 + Math.floor(i / n ** 2)))] = value;
          }
        };
        put(100, 100, 100, 4, 1);
        put(104, 100, 100, 4, 2);
        put(20, 20, 20, 3, 200);
        atlas = await new Promise((resolve, reject) => { zlib.gzip(nii, (err, out) => (err ? reject(err) : resolve(out))); });
        assert.isTrue(await clickPlane(page, '3D'));
        await page.waitForFunction(() => {
          const frame = document.querySelector('#render3d-frame');
          const s = frame && frame.contentWindow.render3DSectionState && frame.contentWindow.render3DSectionState();

          return Boolean(s && s.chunks >= 3);
        }, { timeout: U.longTimeout });
        const hex = ([r, g, b]) => (r << 16) + (g << 8) + b;
        const frameState = () => page.evaluate(() => document.querySelector('#render3d-frame').contentWindow.render3DSectionState());
        assert.strictEqual((await frameState()).shading, 'normal');
        await page.evaluate(() => {
          const doc = document.querySelector('#render3d-frame').contentDocument;
          doc.getElementById('shading-toggle').click();
          doc.querySelector('#shading-menu [data-shading="labels"]').click();
        });
        const first = await frameState();
        assert.strictEqual(first.shading, 'labels');
        assert.deepStrictEqual(Object.keys(first.labels).sort(), ['1', '2', '200']);
        const colors = await page.evaluate(() => window.AtlasMakerWidget.getLabelColors());
        assert.strictEqual(first.labels[1], hex(colors[1] || [255, 0, 0]), 'label 1 has its colour in the labelset');
        assert.strictEqual(first.labels[200], hex(colors[200]), 'a label the labelset does not have has the colour of the viewer');

        // a labelset of the viewer with colours for the labels reaches the rendering
        await page.evaluate(() => window.AtlasMakerWidget.configureOntology({
          name: 'test',
          labels: [{ name: 'one', value: 1, color: [10, 20, 30] }, { name: 'two', value: 2, color: [200, 100, 50] }]
        }));
        await page.waitForFunction(() => document.querySelector('#render3d-frame').contentWindow.render3DSectionState().labels[2] === (200 << 16) + (100 << 8) + 50, { timeout: U.mediumTimeout });
        const after = await frameState();
        assert.strictEqual(after.labels[1], hex([10, 20, 30]));
        assert.strictEqual(after.labels[2], hex([200, 100, 50]));
        assert.strictEqual(after.labels[200], hex(await page.evaluate(() => window.AtlasMakerWidget.ontologyValueToColor(200))));

        // the list of the parts: closed until its button is clicked, one row per label, with its name
        const inFrame = (fn, ...args) => page.evaluate((src, rest) => {
          const doc = document.querySelector('#render3d-frame').contentDocument;

          // eslint-disable-next-line no-new-func
          return new Function('doc', 'args', `return (${src})(doc, ...args)`)(doc, rest);
        }, fn.toString(), args);
        assert.strictEqual(await inFrame((doc) => doc.querySelector('#parts-list').hidden), true);
        await inFrame((doc) => doc.querySelector('#parts-toggle').click());
        assert.strictEqual(await inFrame((doc) => doc.querySelector('#parts-list').hidden), false);
        assert.deepStrictEqual(await inFrame((doc) => [...doc.querySelectorAll('.part')].map((row) => row.dataset.label + ':' + row.querySelector('.part-name').textContent)),
          ['1:one', '2:two', '200:Label 200']);
        const visible = async () => (await frameState()).visibleLabels;
        assert.deepStrictEqual(await visible(), [1, 2, 200]);

        // hide one part
        await inFrame((doc) => doc.querySelector('.part input[data-label="2"]').click());
        assert.deepStrictEqual(await visible(), [1, 200]);
        assert.deepStrictEqual((await frameState()).hidden, [2]);
        // show only one
        await inFrame((doc) => doc.querySelector('.part button[data-label="200"]').click());
        assert.deepStrictEqual(await visible(), [200]);
        assert.deepStrictEqual(await inFrame((doc) => [...doc.querySelectorAll('.part input')].map((box) => box.checked)), [false, false, true]);
        // show them all
        await inFrame((doc) => doc.querySelector('#parts-all').click());
        assert.deepStrictEqual(await visible(), [1, 2, 200]);
        // hide them all
        await inFrame((doc) => doc.querySelector('#parts-none').click());
        assert.deepStrictEqual(await visible(), []);
        await inFrame((doc) => doc.querySelector('#parts-all').click());
        // one menu at a time, and Escape closes it
        await inFrame((doc) => doc.querySelector('#shading-toggle').click());
        assert.deepStrictEqual(await inFrame((doc) => ['#parts-list', '#shading-menu'].map((id) => doc.querySelector(id).getClientRects().length > 0)), [false, true]);
        await inFrame((doc) => doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
        assert.strictEqual(await inFrame((doc) => doc.querySelector('#shading-menu').getClientRects().length), 0, 'the menu is gone from view');
        // a part hidden stays hidden when its mesh changes: paint in the viewer
        await inFrame((doc) => doc.querySelector('.part input[data-label="1"]').click());
        await page.evaluate((dims) => {
          window.AtlasMakerWidget.paintvol([[(100 + 1) + dims[0] * (100 + 1) + dims[0] * dims[1] * (100 + 1), 0]]);
        }, dim);
        await page.waitForFunction(() => document.querySelector('#render3d-frame').contentWindow.render3DSectionState().hidden.length === 1, { timeout: U.mediumTimeout });
        assert.deepStrictEqual(await visible(), [2, 200]);
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('follows the voxels painted in the viewer, meshing only what changed', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      let atlas = null;
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        if (!U.isLocalURL(req.url())) { req.abort(); } else if (atlas && req.url().includes('/Atlas.nii.gz')) {
          req.respond({ status: 200, contentType: 'application/gzip', headers: { 'Access-Control-Allow-Origin': '*' }, body: atlas });
        } else { req.continue(); }
      });
      const state = () => page.evaluate(() => {
        const frame = document.querySelector('#render3d-frame');

        return frame && frame.contentWindow.render3DSectionState ? frame.contentWindow.render3DSectionState() : null;
      });
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        const { dim, pixdim } = await page.evaluate(() => ({ dim: window.AtlasMakerWidget.User.dim, pixdim: window.AtlasMakerWidget.User.pixdim }));
        const nii = Buffer.alloc(352 + dim[0] * dim[1] * dim[2]);
        dim.forEach((d, n) => { nii.writeInt16LE(d, 42 + 2 * n); nii.writeFloatLE(pixdim[n], 80 + 4 * n); });
        nii.writeInt16LE(2, 72);
        nii.writeFloatLE(352, 108);
        const at = (x, y, z) => 352 + x + dim[0] * (y + dim[1] * z);
        for (let n = 0; n < 125; n += 1) { nii[at(100 + (n % 5), 100 + (Math.floor(n / 5) % 5), 100 + Math.floor(n / 25))] = 1; }
        atlas = await new Promise((resolve, reject) => { zlib.gzip(nii, (err, out) => (err ? reject(err) : resolve(out))); });
        assert.isTrue(await clickPlane(page, '3D'));
        await page.waitForFunction(() => {
          const frame = document.querySelector('#render3d-frame');
          const s = frame && frame.contentWindow.render3DSectionState && frame.contentWindow.render3DSectionState();

          return Boolean(s && s.chunks > 0);
        }, { timeout: U.longTimeout });
        const before = await state();
        assert.strictEqual(before.chunks, 1);

        // the QR code is of the page that renders this annotation in 3D
        const qr = await page.evaluate(() => {
          const doc = document.querySelector('#render3d-frame').contentDocument;
          doc.getElementById('vr-button').click();
          const out = {
            open: doc.getElementById('qr-dialog').open,
            url: doc.getElementById('qr-url').textContent,
            image: doc.getElementById('qr-code').src,
            frame: document.querySelector('#render3d-frame').src
          };
          doc.getElementById('qr-dialog').close();

          return out;
        });
        // no headset here: the VR button shows the QR code
        assert.isTrue(qr.open);
        // the same page, at another host name if cfg.json has a shareHostname
        // and it says which viewer to follow
        const pageOf = (url) => new URL(url).pathname + new URL(url).search;
        assert.strictEqual(pageOf(qr.url).replace(/&follow=[a-f0-9]{16}$/, ''), pageOf(qr.frame));
        assert.match(qr.url, /&follow=[a-f0-9]{16}$/);
        assert.include(qr.url, '/mri/render3d?url=');
        assert.match(qr.image, /^data:image\/gif;base64,/);

        // paint a block elsewhere, in the viewer: the surface gets a second piece, not meshed from scratch
        const painted = await page.evaluate((dims) => {
          const me = window.AtlasMakerWidget;
          if (!me.atlas || !me.atlas.data) { return false; }
          const voxels = [];
          for (let n = 0; n < 27; n += 1) {
            voxels.push([(10 + (n % 3)) + dims[0] * ((10 + (Math.floor(n / 3) % 3)) + dims[1] * (10 + Math.floor(n / 9))), 1]);
          }
          me.paintvol(voxels);

          return true;
        }, dim);
        assert.isTrue(painted, 'the viewer has an annotation to paint on');
        await page.waitForFunction(() => {
          const frame = document.querySelector('#render3d-frame');

          return frame.contentWindow.render3DSectionState().chunks === 2;
        }, { timeout: U.mediumTimeout });
        const after = await state();
        assert.isAbove(after.triangles, before.triangles);

        // and erasing it takes the piece away again
        await page.evaluate((dims) => {
          const me = window.AtlasMakerWidget;
          const voxels = [];
          for (let n = 0; n < 27; n += 1) {
            voxels.push([(10 + (n % 3)) + dims[0] * ((10 + (Math.floor(n / 3) % 3)) + dims[1] * (10 + Math.floor(n / 9))), 0]);
          }
          me.paintvol(voxels);
        }, dim);
        await page.waitForFunction(() => document.querySelector('#render3d-frame').contentWindow.render3DSectionState().chunks === 1, { timeout: U.mediumTimeout });
        assert.strictEqual((await state()).triangles, before.triangles);
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('is one choice in the plane button set, so leaving is just picking a plane', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        // Sag/Cor/Axi/3D are mutually exclusive: exactly one is ever pressed.
        const pressedCount = await page.evaluate(() => document.querySelectorAll('#plane .pressed').length);
        assert.strictEqual(pressedCount, 1);

        assert.isTrue(await clickPlane(page, '3D'));
        await page.waitForFunction(() => Boolean(document.querySelector('#render3d-frame')), { timeout: U.mediumTimeout });
        let viewer = await readViewer(page);
        assert.strictEqual(viewer.pressedPlane, '3d', 'the set must show 3D as the current choice');

        assert.isTrue(await clickPlane(page, 'Sag'));
        await page.waitForFunction(() => !document.querySelector('#render3d-frame'), { timeout: U.mediumTimeout });
        viewer = await readViewer(page);
        assert.strictEqual(viewer.pressedPlane, 'sag');
        assert.strictEqual(viewer.view, 'sag', 'the chosen plane should also be applied');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('ignores a repeated click on the choice already showing', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        await clickPlane(page, '3D');
        await page.waitForFunction(() => Boolean(document.querySelector('#render3d-frame')), { timeout: U.mediumTimeout });
        const firstFrame = await page.evaluate(() => document.querySelector('#render3d-frame').src);

        // A radio choice, not a toggle: clicking 3D again must not tear the
        // view down and rebuild it.
        await clickPlane(page, '3D');
        await U.delay(500);
        const viewer = await readViewer(page);
        assert.isTrue(viewer.hasRender3DFrame, 're-choosing 3D must not dismiss it');
        assert.strictEqual(await page.evaluate(() => document.querySelector('#render3d-frame').src), firstFrame,
          're-choosing 3D must not reload the renderer');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);
  });

  describe('E12: the toolbar keeps its proportions however wide the box is', function () {
    it('caps and centres the controls in a very wide box', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 1600, height: 900 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        const toolbar = await page.evaluate(() => {
          const row = document.getElementById('tools-maximized');
          const box = row.getBoundingClientRect();

          return {
            width: Math.round(box.width),
            left: Math.round(box.left),
            viewport: window.innerWidth,
            buttons: [...document.querySelectorAll('#plane .nwl-tool-button')].map((el) => Math.round(el.getBoundingClientRect().width))
          };
        });

        // Left to fill the width, each of the four plane buttons would be ~210px.
        assert.isAtMost(toolbar.width, 560, 'the toolbar must not stretch across a wide box');
        assert.closeTo(toolbar.left, (toolbar.viewport - toolbar.width) / 2, 2, 'the toolbar should be centred');
        toolbar.buttons.forEach((width) => {
          assert.isAtMost(width, 150, 'a plane button should stay button-sized');
        });
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('fills the screen in fullscreen, with the controls still a strip at the bottom', async function () {
      // This test has its own browser because it once needed Chrome's new
      // headless mode (the old one had no Fullscreen API). Since puppeteer 22
      // that is the only headless mode, so the shared browser would do too.
      const fullscreenBrowser = await U.launchBrowser({
        headless: true,
        acceptInsecureCerts: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
      });
      const page = await fullscreenBrowser.newPage();
      await page.setViewport({ width: 1440, height: 900 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        // A real click, not element.click(): requestFullscreen needs a genuine
        // user gesture, and this is also the path a visitor takes.
        await page.click('#fullscreen');
        await page.waitForFunction(() => document.fullscreenElement !== null, { timeout: U.mediumTimeout })
          .catch(() => { throw new Error('the viewer never entered fullscreen'); });
        await settle(page, () => window.AtlasMakerWidget.fullscreen === true &&
          Math.abs(document.getElementById('tools-maximized').getBoundingClientRect().bottom - window.innerHeight) <= 2 &&
          document.querySelector('#canvas').getBoundingClientRect().height > 600);

        const state = await page.evaluate(() => {
          const row = document.getElementById('tools-maximized').getBoundingClientRect();
          const canvas = document.querySelector('#canvas').getBoundingClientRect();

          return {
            fullscreenId: document.fullscreenElement.id,
            flag: window.AtlasMakerWidget.fullscreen,
            toolbarWidth: Math.round(row.width),
            toolbarBottom: Math.round(row.bottom),
            canvasHeight: Math.round(canvas.height),
            innerHeight: window.innerHeight
          };
        });

        assert.strictEqual(state.fullscreenId, 'atlasmaker', 'the viewer itself should be the fullscreen element');
        assert.isTrue(state.flag, 'the widget should know it is fullscreen');
        assert.isAtMost(state.toolbarWidth, 560, 'the controls must not stretch across the screen');
        assert.closeTo(state.toolbarBottom, state.innerHeight, 2, 'the controls belong at the bottom of the screen');
        assert.isAbove(state.canvasHeight, 600, 'the image should take the space the controls do not');
      } finally {
        await fullscreenBrowser.close();
      }
    }).timeout(U.longTimeout);

    it('stays fullscreen when the visitor clicks the button as soon as the brain shows', async function () {
      // atlasmaker.js used to re-apply the fullscreen setting 500 ms after
      // configuring the brain, from the live flag, which a click before then had
      // already set: the viewer went fullscreen and straight back out.
      const fullscreenBrowser = await U.launchBrowser({
        headless: true,
        acceptInsecureCerts: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
      });
      const page = await fullscreenBrowser.newPage();
      await page.setViewport({ width: 1440, height: 900 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        await page.click('#fullscreen');
        await page.waitForFunction(() => document.fullscreenElement !== null, { timeout: U.mediumTimeout })
          .catch(() => { throw new Error('the viewer never entered fullscreen'); });
        // longer than the 500 ms the old timer waited
        await U.delay(1000);

        const state = await page.evaluate(() => ({
          fullscreen: document.fullscreenElement !== null,
          flag: window.AtlasMakerWidget.fullscreen
        }));
        assert.isTrue(state.fullscreen, 'the viewer should still be fullscreen');
        assert.isTrue(state.flag, 'the widget should still know it is fullscreen');
      } finally {
        await fullscreenBrowser.close();
      }
    }).timeout(U.longTimeout);
  });

  describe('E13: the one-line script embed', function () {
    let page;

    before(async function () {
      // eslint-disable-next-line no-invalid-this
      this.timeout(U.longTimeout);
      page = await browser.newPage();
      await page.setViewport({ width: 900, height: 900 });
      await blockExternalRequests(page);
      await page.goto(U.serverURL + '/test_data/embed-script-host.html', { waitUntil: 'domcontentloaded' });
      // Two <script src="/embed.js"> tags, nothing else. Wait for the viewers.
      await page.waitForFunction(() => document.querySelectorAll('iframe.brainbox-embed').length === 2, { timeout: U.mediumTimeout })
        .catch(() => { throw new Error('the script tags did not produce two viewers'); });
    });

    after(async function () {
      if (page) { await page.close(); }
    });

    it('turns a script tag into a viewer, where the tag was', async function () {
      const frames = await page.evaluate(() => [...document.querySelectorAll('iframe.brainbox-embed')].map((el) => ({
        src: el.getAttribute('src'),
        allow: el.getAttribute('allow'),
        // The viewer should sit where its script tag was, not at the end of the page
        precededBy: el.previousElementSibling ? el.previousElementSibling.textContent.trim() : null
      })));

      assert.strictEqual(frames.length, 2);
      assert.include(frames[0].src, '/mri/embed?');
      assert.include(frames[0].src, encodeURIComponent(U.localBertURL));
      assert.include(frames[0].src, 'view=cor');
      assert.include(frames[1].src, 'view=axi');
      assert.strictEqual(frames[0].allow, 'fullscreen', 'fullscreen has to be allowed for the button to work');
      assert.strictEqual(frames[0].precededBy, 'First:');
      assert.strictEqual(frames[1].precededBy, 'Second:');
    }).timeout(U.mediumTimeout);

    it('passes its data-* options through to the viewer', async function () {
      // The <iframe> elements exist as soon as embed.js runs, but each frame
      // starts at about:blank; wait for it to navigate rather than looking once.
      const second = await page.waitForFrame((f) => f.url().includes('view=axi'), { timeout: U.mediumTimeout })
        .catch(() => { throw new Error('the second viewer never loaded'); });
      await waitForSlice(second);

      const viewer = await readViewer(second);
      assert.strictEqual(viewer.view, 'axi', 'data-view should reach the viewer');
      const hasLink = await second.evaluate(() => Boolean(document.getElementById('brainboxLink')));
      assert.isFalse(hasLink, 'data-brainbox-link="0" should reach the viewer');
    }).timeout(U.longTimeout);

    it('sizes each viewer from its own messages', async function () {
      const first = await page.waitForFrame((f) => f.url().includes('view=cor'), { timeout: U.mediumTimeout })
        .catch(() => { throw new Error('the first viewer never loaded'); });
      await waitForSlice(first);
      await settle(page, () => [...document.querySelectorAll('iframe.brainbox-embed')]
        .every((el) => Math.round(el.getBoundingClientRect().height) !== 420));

      const heights = await page.evaluate(() => [...document.querySelectorAll('iframe.brainbox-embed')]
        .map((el) => Math.round(el.getBoundingClientRect().height)));

      // Both must have moved off the loader's 420px starting guess, and the
      // second is capped by data-max-height, so they cannot be equal.
      assert.notStrictEqual(heights[0], 420, 'the first viewer should have been resized');
      assert.isAtMost(heights[1], 380, 'data-max-height should cap the second viewer');
      assert.notStrictEqual(heights[0], heights[1], 'each viewer sizes itself, independently of the other');
    }).timeout(U.longTimeout);
  });

  describe('E11: the BrainBox attribution link', function () {
    it('deep-links to this brain\'s own page, in a new tab', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);

        const link = await page.evaluate(() => {
          const el = document.getElementById('brainboxLink');
          if (!el) { return null; }

          return { href: el.href, target: el.target, rel: el.rel };
        });
        assert.isNotNull(link, 'the attribution link should be shown by default');
        assert.strictEqual(link.target, '_blank');
        assert.include(link.rel, 'noopener');
        assert.include(link.href, '/mri?');
        assert.include(link.href, encodeURIComponent(U.localBertURL));
        assert.include(link.href, 'view=cor', 'the link should open where the visitor is looking');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('follows the plane the visitor switched to', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&view=cor'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        await clickPlane(page, 'Axi');
        await page.waitForFunction(() => window.AtlasMakerWidget.brainImg.view === 'axi', { timeout: U.mediumTimeout });

        const href = await page.evaluate(() => document.getElementById('brainboxLink').href);
        assert.include(href, 'view=axi');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);

    it('can be switched off by the embedding page', async function () {
      const page = await browser.newPage();
      await page.setViewport({ width: 700, height: 700 });
      await blockExternalRequests(page);
      try {
        await page.goto(embedURL('&brainboxLink=0'), { waitUntil: 'domcontentloaded' });
        await waitForSlice(page);
        const present = await page.evaluate(() => Boolean(document.getElementById('brainboxLink')));
        assert.isFalse(present, 'brainboxLink=0 should remove the link');
      } finally {
        await page.close();
      }
    }).timeout(U.longTimeout);
  });

  // nwl-components' "Embed Project" button frames /project/<shortname>/embed,
  // which had no route (a 404 in the iframe). It now answers with the embed of
  // the project's first brain, after mriEmbed's access check (2026-11-15).
  describe('E14: the Embed Project button\'s URL, /project/:p/embed', function () {
    const FILES_PROJECT = 'embedintegrationprivatefiles';
    const EMPTY_PROJECT = 'embedintegrationempty';
    const projectEmbed = (shortname) => chai.request(U.serverURL).get(`/project/${shortname}/embed`)
      .redirects(0);
    const anyoneNone = { userID: 'anyone', username: 'anyone', access: { collaborators: 'none', annotations: 'none', files: 'none' } };
    const anyoneView = { userID: 'anyone', username: 'anyone', access: { collaborators: 'view', annotations: 'view', files: 'view' } };

    before(async function () {
      await nativeDb.collection('project').insertMany([
        { name: 'Embed private files', shortname: FILES_PROJECT, owner: 'foo', collaborators: { list: [anyoneNone] }, files: { list: [PRIVATE_SOURCE] }, annotations: { list: [] } },
        { name: 'Embed empty', shortname: EMPTY_PROJECT, owner: 'foo', collaborators: { list: [anyoneView] }, files: { list: [] }, annotations: { list: [] } }
      ]);
    });

    after(async function () {
      await nativeDb.collection('project').deleteMany({ shortname: { $in: [FILES_PROJECT, EMPTY_PROJECT] } });
    });

    it('a public project: redirects to the embed of its first brain, and may be framed', async function () {
      const res = await projectEmbed(U.projectTest.shortname);
      assert.strictEqual(res.statusCode, 302);
      const location = new URL(res.headers.location, U.serverURL);
      assert.strictEqual(location.pathname, '/mri/embed');
      assert.strictEqual(location.searchParams.get('url'), U.localBertURL);
      assert.strictEqual(location.searchParams.get('project'), U.projectTest.shortname);
      assert.include(res.headers['content-security-policy'], 'frame-ancestors *');
    }).timeout(U.mediumTimeout);

    it('a private project: the embed error page, without its file\'s URL', async function () {
      const res = await projectEmbed(FILES_PROJECT);
      assert.strictEqual(res.statusCode, 403);
      assert.isUndefined(res.headers.location);
      assert.include(res.text, 'This content is private');
      assert.notInclude(res.text, PRIVATE_SOURCE);
      assert.notInclude(res.text, 'id="menu"');
    }).timeout(U.mediumTimeout);

    it('an unknown project, or one without a brain: 404 on the embed error page', async function () {
      const unknown = await projectEmbed('nosuchembedproject');
      assert.strictEqual(unknown.statusCode, 404);
      assert.include(unknown.text, 'could not be found');
      const empty = await projectEmbed(EMPTY_PROJECT);
      assert.strictEqual(empty.statusCode, 404);
      assert.include(empty.text, 'no brain');
    }).timeout(U.mediumTimeout);
  });
});
