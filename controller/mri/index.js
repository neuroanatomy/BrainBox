/*global authTokenMiddleware */

const express = require('express');
const Controller = require('./mri.controller');
const uploadController = require('./upload.controller');

const multer = require('multer');
const { requireRoomForUpload } = require('./disk-space');
const follow = require('./render3d-follow');

const MriRouter = function() {

  const router = new express.Router();
  const controller = new Controller();

  router.get('', controller.validator, controller.mri);
  router.get('/embed', controller.validator, controller.mriEmbed);
  router.get('/layers', controller.validator, controller.apiMriLayers);
  router.get('/render3d', controller.validator, controller.mriRender3D);
  router.get('/render3d/follow/:id', follow.listen);
  router.post('/render3d/follow/:id', follow.publish);
  router.get('/json', controller.validator, authTokenMiddleware, controller.apiMriGet);
  router.post('/json', controller.validatorPost, authTokenMiddleware, controller.apiMriPost);

  router.get('/upload', uploadController.token);

  router.post('/upload',
    multer({ dest: './tmp/'}).array('atlas'),
    uploadController.validator,
    uploadController.otherValidations,
    uploadController.upload);

  router.post('/upload-from-url',
    requireRoomForUpload,
    multer({ dest: './tmp/'}).single('mriFile'),
    controller.apiMriUploadFromURL);

  router.get('/reset', controller.reset);

  return router;
};

module.exports = MriRouter;
