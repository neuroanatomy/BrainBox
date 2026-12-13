/* global AtlasMakerWidget */
'use strict';

/*
  Browser tests for the Adjust tool (view/atlasmaker/src/tools/adjust/index.js), loaded
  on demand when the user picks Adjust in the toolbar. It adds a panel over the image
  with the histogram and levels of the MRI, and three sliders - transparency of the
  annotation, brightness and contrast of the MRI, which set the same black and white
  points as the levels - and removes the panel when the user picks another tool. Driven with the real mouse, as a user would.
*/

const chai = require('chai');
const { assert } = chai;
const chaiHttp = require('chai-http');
chai.use(chaiHttp);
const U = require('../utils.js');

const ADJUST = '#paintTool [title="Adjust"]';
const SHOW = '#paintTool [title="Show"]';
// The thumb position is read back from style.left, which the browser keeps to ~6 significant digits
const TOLERANCE = 1e-4;
// A slider set back from the levels, which are kept to 3 decimals
const LEVEL_TOLERANCE = 1e-2;

/**
 * Drag a slider's thumb to a fraction of its track: press on the slider, move, release.
 * @param {Object} page A puppeteer page
 * @param {string} id The slider's id: alphaLevel, minLevel or maxLevel
 * @param {number} fraction Where to release, from 0 (left) to 1 (right)
 * @returns {Promise<number>} The slider's new value, as shown by its thumb (0-100)
 */
const dragSlider = async (page, id, fraction) => {
  const track = await page.$eval(`#${id} .track`, (el) => {
    const r = el.getBoundingClientRect();

    return { x: r.x, y: r.y, w: r.width };
  });
  await page.mouse.move(track.x + (track.w / 2), track.y);
  await page.mouse.down();
  await page.mouse.move(track.x + (track.w * fraction), track.y, { steps: 5 });
  await page.mouse.up();

  return page.$eval(`#${id} .thumb`, (el) => parseFloat(el.style.left));
};

const thumbs = (page) => page.evaluate(() => ['alphaLevel', 'minLevel', 'maxLevel']
  .map((id) => parseFloat(document.querySelector(`#${id} .thumb`).style.left)));

const openAdjust = async (page) => {
  await page.click(ADJUST);
  await page.waitForSelector('#resizable > #adjust #maxLevel .thumb', { timeout: U.mediumTimeout });
};

/**
 * @param {Object} page A puppeteer page
 * @returns {Promise<Object>} The levels, and where their handles are, from 0 to 255
 */
const shownLevels = (page) => page.evaluate(() => ({
  kept: AtlasMakerWidget.levels,
  handles: ['black', 'white'].map((name) => Math.round(parseFloat(document.querySelector(`#levelsTrack [data-level="${name}"]`).style.left) * 255) / 100)
}));

/**
 * Drag a handle of the levels to a grey value
 * @param {Object} page A puppeteer page
 * @param {string} name black, gamma or white
 * @param {number} value From 0 to 255
 * @returns {Promise<void>} When released
 */
const dragHandle = async (page, name, value) => {
  const { x, y, track } = await page.evaluate((n) => {
    const h = document.querySelector(`#levelsTrack [data-level="${n}"]`).getBoundingClientRect();
    const t = document.getElementById('levelsTrack').getBoundingClientRect();

    return { x: h.x + (h.width / 2), y: h.y + (h.height / 2), track: { x: t.x, w: t.width } };
  }, name);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(track.x + (track.w * value / 255), y, { steps: 5 });
  await page.mouse.up();
};

/**
 * The mean grey of the MRI canvas after the next frame
 * @param {Object} page A puppeteer page
 * @returns {Promise<number>} From 0 to 255
 */
const meanGrey = (page) => page.evaluate(() => new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const { canvas, context } = AtlasMakerWidget;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) { sum += data[i]; }
    resolve(sum * 4 / data.length);
  }));
}));

// eslint-disable-next-line max-statements
describe('TESTING THE ADJUST TOOL', function () {
  let browser;
  let page;

  before(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout);
    browser = await U.launchBrowser({ headless: true, acceptInsecureCerts: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  });

  beforeEach(async function () {
    // eslint-disable-next-line no-invalid-this
    this.timeout(U.longTimeout * 2);
    page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 900 });
    await U.blockExternalRequests(page);
    await page.goto(`${U.serverURL}/mri?url=${U.localBertURL}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => window.AtlasMakerWidget && AtlasMakerWidget.brainImg && AtlasMakerWidget.brainImg.img && document.querySelector('#paintTool [title="Adjust"]'),
      { timeout: U.longTimeout }
    );
  });

  afterEach(async function () {
    if (page) { await page.close(); }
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

  it('opens a panel over the image, with its sliders at their starting values', async function () {
    assert.isNull(await page.$('#adjust'), 'no panel before the tool is picked');
    await openAdjust(page);
    const alpha = await page.evaluate(() => AtlasMakerWidget.alphaLevel);
    assert.deepEqual(await thumbs(page), [alpha * 100, 50, 50], 'transparency at the current level, brightness and contrast centred');
    assert.isTrue(await page.evaluate(() => AtlasMakerWidget.levels.black === 0 && AtlasMakerWidget.levels.white === 255));
  }).timeout(U.longTimeout);

  it('sets the annotation\'s transparency', async function () {
    await openAdjust(page);
    const x = await dragSlider(page, 'alphaLevel', 0.8);
    assert.closeTo(x, 80, 2);
    assert.closeTo(await page.evaluate(() => AtlasMakerWidget.alphaLevel), x / 100, TOLERANCE);
  }).timeout(U.longTimeout);

  // eslint-disable-next-line max-statements
  it('moves the levels with brightness, then contrast, each keeping the other', async function () {
    await openAdjust(page);
    const before = await meanGrey(page);
    const b = await dragSlider(page, 'minLevel', 0.7);
    assert.closeTo(b, 70, 2);
    const bright = await shownLevels(page);
    assert.isBelow(bright.kept.black, 0);
    assert.closeTo(bright.kept.white - bright.kept.black, 255, LEVEL_TOLERANCE, 'brightness keeps the width');
    assert.closeTo(bright.handles[0], 0, LEVEL_TOLERANCE, 'a black point off the histogram: its handle stays at the end');
    assert.closeTo(bright.handles[1], bright.kept.white, LEVEL_TOLERANCE);
    assert.isAbove(await meanGrey(page), before);

    const c = await dragSlider(page, 'maxLevel', 0.75);
    assert.closeTo(c, 75, 2);
    const { kept } = await shownLevels(page);
    assert.closeTo(kept.black + kept.white, bright.kept.black + bright.kept.white, LEVEL_TOLERANCE, 'contrast keeps the centre');
    assert.isBelow(kept.white - kept.black, 255);
    assert.closeTo((await thumbs(page))[1], b, LEVEL_TOLERANCE, 'the brightness slider does not move');
  }).timeout(U.longTimeout);

  it('moves brightness and contrast with the levels', async function () {
    await openAdjust(page);
    await dragHandle(page, 'white', 128);
    const [, b, c] = await thumbs(page);
    assert.isAbove(b, 70, 'a lower white point is brighter');
    assert.isAbove(c, 60, 'and has more contrast');
  }).timeout(U.longTimeout);

  it('closes the panel when another tool is picked, keeping the image as adjusted', async function () {
    await openAdjust(page);
    await dragSlider(page, 'minLevel', 0.7);
    const adjusted = await meanGrey(page);
    await page.click(SHOW);
    await page.waitForFunction(() => !document.getElementById('adjust'), { timeout: U.shortTimeout });
    assert.strictEqual(await page.evaluate(() => AtlasMakerWidget.User.tool), 'show');
    assert.strictEqual(await meanGrey(page), adjusted);
  }).timeout(U.longTimeout);

  it('opens a fresh panel when picked again, and closes it again', async function () {
    await openAdjust(page);
    await page.click(SHOW);
    await page.waitForFunction(() => !document.getElementById('adjust'), { timeout: U.shortTimeout });
    await openAdjust(page);
    assert.strictEqual(await page.$$eval('#adjust', (els) => els.length), 1, 'one panel, not two');
    const x = await dragSlider(page, 'alphaLevel', 0.2);
    assert.closeTo(await page.evaluate(() => AtlasMakerWidget.alphaLevel), x / 100, TOLERANCE, 'the new panel\'s sliders work');
    await page.click(SHOW);
    await page.waitForFunction(() => !document.getElementById('adjust'), { timeout: U.shortTimeout });
  }).timeout(U.longTimeout);

  it('shows the histogram of the slice, with the levels at their starting values', async function () {
    const before = await meanGrey(page);
    await openAdjust(page);
    await page.waitForFunction(() => document.getElementById('histogram').dataset.slice, { timeout: U.shortTimeout });
    const filled = await page.$eval('#histogram', (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      .filter((v, i) => i % 4 === 3 && v > 0).length);
    assert.isAbove(filled, 100);
    assert.deepEqual(await shownLevels(page), { kept: { black: 0, gamma: 1, white: 255 }, handles: [0, 255] });
    const heights = await page.evaluate(() => {
      const levels = document.getElementById('levelsTrack').parentElement.getBoundingClientRect();
      const sliders = document.getElementById('alphaLevel').parentElement.parentElement.getBoundingClientRect();

      return [levels.height, sliders.height];
    });
    assert.closeTo(heights[0], heights[1], 1, 'levels and sliders have the same height');
    assert.strictEqual(await meanGrey(page), before, 'opening the panel does not change the image');

    await page.evaluate(() => AtlasMakerWidget.nextSlice());
    const slice = await page.evaluate(() => String(AtlasMakerWidget.User.slice));
    await page.waitForFunction((n) => document.getElementById('histogram').dataset.slice === n, { timeout: U.mediumTimeout }, slice);
  }).timeout(U.longTimeout);

  // eslint-disable-next-line max-statements
  it('changes the image with the handles of the levels', async function () {
    await openAdjust(page);
    const before = await meanGrey(page);

    await dragHandle(page, 'white', 128);
    let { kept } = await shownLevels(page);
    assert.closeTo(kept.white, 128, 2);
    const bright = await meanGrey(page);
    assert.isAbove(bright, before + 5);

    await dragHandle(page, 'black', 40);
    ({ kept } = await shownLevels(page));
    assert.closeTo(kept.black, 40, 2);
    const dark = await meanGrey(page);
    assert.isBelow(dark, bright);

    // to the left of the middle: brighter mid tones
    await dragHandle(page, 'gamma', kept.black + ((kept.white - kept.black) / 4));
    ({ kept } = await shownLevels(page));
    assert.closeTo(kept.gamma, 2, 0.2);
    assert.isAbove(await meanGrey(page), dark);
  }).timeout(U.longTimeout);

  it('keeps the levels when picked again, and resets them with a double click on the histogram', async function () {
    await openAdjust(page);
    const before = await meanGrey(page);
    await dragHandle(page, 'white', 128);
    const expected = await shownLevels(page);
    const adjusted = await meanGrey(page);

    await page.click(SHOW);
    await page.waitForFunction(() => !document.getElementById('adjust'), { timeout: U.shortTimeout });
    assert.strictEqual(await meanGrey(page), adjusted, 'the image stays as adjusted');
    await openAdjust(page);
    assert.deepEqual(await shownLevels(page), expected);

    await page.click('#histogram', { count: 2 });
    assert.deepEqual((await shownLevels(page)).kept, { black: 0, gamma: 1, white: 255 });
    assert.strictEqual(await meanGrey(page), before, 'back to the slice as received');
  }).timeout(U.longTimeout);

  // from PR #342, 28356b4, Nicolas Traut
  it('shows the image\'s brightness and contrast when picked again, and keeps one when the other is moved', async function () {
    await openAdjust(page);
    const a = await dragSlider(page, 'alphaLevel', 0.2);
    const b = await dragSlider(page, 'minLevel', 0.3);
    const c = await dragSlider(page, 'maxLevel', 0.75);
    await page.click(SHOW);
    await page.waitForFunction(() => !document.getElementById('adjust'), { timeout: U.shortTimeout });

    await openAdjust(page);
    const [a2, b2, c2] = await thumbs(page);
    assert.closeTo(a2, a, TOLERANCE, 'transparency as set');
    assert.closeTo(b2, b, LEVEL_TOLERANCE, 'brightness as set');
    assert.closeTo(c2, c, LEVEL_TOLERANCE, 'contrast as set');

    const c3 = await dragSlider(page, 'maxLevel', 0.6);
    const [, b3, c4] = await thumbs(page);
    assert.closeTo(b3, b, LEVEL_TOLERANCE, 'brightness is kept');
    assert.closeTo(c4, c3, LEVEL_TOLERANCE);
  }).timeout(U.longTimeout);
});
