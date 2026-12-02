/* eslint-disable mocha/no-top-level-hooks */
const U = require('./utils.js');

// many tests download scans anonymously from this one address: no limit on
// new downloads unless a test sets one (controller/mri/download-limit.js)
if (typeof process.env.DOWNLOADS_PER_HOUR_ANONYMOUS === 'undefined') {
  process.env.DOWNLOADS_PER_HOUR_ANONYMOUS = '0';
}

before(async function () {
  // eslint-disable-next-line no-invalid-this
  this.timeout(U.longTimeout);
  await U.initResources();
  await U.insertUser(U.userFoo);
  await U.insertTestTokenForUser('foo');
  await U.insertProject(U.privateProjectTest);
  await U.insertProject(U.projectTest);
  // await browser.init();
});

after(async function () {
  // eslint-disable-next-line no-invalid-this
  this.timeout(U.longTimeout);
  await U.removeProject(U.projectTest.shortname);
  await U.removeProject(U.privateProjectTest.shortname);
  await U.removeTestTokenForUser('foo');
  await U.removeUser(U.userFoo.nickname);
  // await browser.close();
  await U.closeResources();
});
