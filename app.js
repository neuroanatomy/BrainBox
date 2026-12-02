'use strict';

/*
    Atlas Maker Server
    Roberto Toro, 25 July 2014
*/
const nwl = require('neuroweblab');
const fs = require('fs');
const express = require('express');
const compression = require('compression');
const path = require('path');
const favicon = require('serve-favicon');
const logger = require('morgan');
const cookieParser = require('cookie-parser');
const bodyParser = require('body-parser');
const mustacheExpress = require('mustache-express');
const Config = JSON.parse(fs.readFileSync('./cfg.json'));
const https = require('https');
const http = require('http');

global.authTokenMiddleware = nwl.authTokenMiddleware;

const AtlasmakerServer = require('./controller/atlasmakerServer/atlasmakerServer');
const routes = require('./controller/routes/routes');
const { notFound, errorHandler } = require('neuroweblab');
const downloadLimit = require('./controller/mri/download-limit');
const { dataAccessMiddleware } = require('./controller/mri/data-access');
const { serveEmbedJs } = require('./controller/embedLoader');

const MONGO_DB = process.env.MONGODB || 'localhost:27017/brainbox';

/* jslint nomen: true */
const dirname = __dirname; // Local directory
/* jslint nomen: false */

/**
 * The ports of the web server and of the WebSocket server: `app_port` and `ws_port` in
 * cfg.json, or 3001 and 8080 if they are not set
 * @param {Object} config The configuration (cfg.json)
 * @returns {Object} appPort and wsPort
 */
const serverPorts = (config) => ({
  appPort: config.app_port ?? 3001,
  wsPort: config.ws_port ?? 8080
});

/**
 * Start the web and WebSocket servers
 * @param {Object} [options] Options
 * @param {Function} [options.extraRoutes] Called with the app after the routes and before
 * NeuroWebLab's not-found and error handlers; the tests add their test-only routes with it
 * @returns {Promise<Object>} app, server and atlasmakerServer
 */
// eslint-disable-next-line max-statements
const start = async function ({ extraRoutes } = {}) {
  const app = express();

  app.use(bodyParser.json({ limit: '50mb' }));
  app.use(bodyParser.urlencoded({ limit: '50mb', extended: true }));

  /*
  Use the NeuroWebLab (NWL) module for authentication.
  NWL will also create the DB. In the future, a series
  of functions common to BrainBox and MicroDraw will be
  moved to NWL.
  */
  await nwl.init({
    app,
    MONGO_DB,
    dirname,
    usernameField: 'nickname',
    usersCollection: 'user',
    projectsCollection: 'project',
    annotationsCollection: 'mri'
  });
  const nativeDb = app.db.nativeMongoDB();

  // Files and projects are looked up by source and shortname, and the files
  // under /data by their folder (url): without these indexes each lookup scans
  // the whole collection, backups included.
  // createIndex does nothing if the index exists; building it does not block
  // the server's start
  Promise.all([
    nativeDb.collection('mri').createIndex({ source: 1 }),
    nativeDb.collection('mri').createIndex({ url: 1 }),
    nativeDb.collection('project').createIndex({ shortname: 1 })
  ]).catch((err) => console.error('ERROR: could not create the database indexes', err.message));
  // The embed pages' WebSocket tickets: looked up by token, and removed by
  // MongoDB once past their expiryDate (TTL). It never rejects: an index that
  // cannot be created is logged with console.warn
  nwl.ensureTicketIndex(nativeDb);

  // the limits on new downloads set in the admin page (the defaults apply if they cannot be read)
  downloadLimit.load(nativeDb).catch((err) => { console.warn('WARNING: cannot read the download limits:', err.message); });

  //========================================================================================
  // Allow CORS
  //========================================================================================
  app.use(function (req, res, next) {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
    next();
  });

  //========================================================================================
  // Enable compression
  //========================================================================================
  app.use(compression());

  app.engine('mustache', mustacheExpress());
  app.set('views', path.join(dirname, 'templates'));
  app.set('view engine', 'mustache');
  // mustache-express caches template files by default even outside production
  // (its own cache check only skips caching when 'view cache' is explicitly
  // false, unlike Express's own dev/prod-aware default) - set it explicitly
  // so template edits take effect without a server restart in development.
  app.set('view cache', app.get('env') === 'production');
  app.use(favicon(dirname + '/public/favicon.png'));
  app.set('trust proxy', 'loopback');
  let loggerOptions = {};
  if (app.get('env') === 'production') {
    loggerOptions = {
      skip: function (req, res) { return res.statusCode < 400; }
    };
  }
  app.use(logger(':remote-addr :method :url :status :response-time ms - :res[content-length]', loggerOptions));//app.use(logger('dev'));
  app.use(cookieParser());
  // the one-line embed's loader, made by nwl-components' embedScript() (controller/embedLoader.js),
  // ahead of the public files, where it used to be a file
  app.get('/embed.js', serveEmbedJs);
  // only those who may see them get the files of an MRI (/data/<md5>/<file>). Both in a
  // router of their own: a refused file leaves it (next('router')) and gets the app's 404,
  // as a file that does not exist
  // eslint-disable-next-line new-cap
  const publicFiles = express.Router();
  publicFiles.use(dataAccessMiddleware({ nativeDb }));
  // the files of /data come from other servers (downloaded) or from users (uploaded): opened
  // as a page, one runs no script and does not have BrainBox's origin (as microdraw's D42)
  const dataDir = path.join(dirname, 'public', 'data') + path.sep;
  publicFiles.use(express.static(path.join(dirname, 'public'), {
    setHeaders: (res, filePath) => {
      if (filePath.startsWith(dataDir)) {
        res.set({ 'Content-Security-Policy': 'sandbox; default-src \'none\'', 'X-Content-Type-Options': 'nosniff' });
      }
    }
  }));
  app.use(publicFiles);
  // nwl-components' built files, among them the shared icons (/lib/nwl-components/icons/<name>.svg)
  app.use('/lib/nwl-components', express.static(path.dirname(require.resolve('nwl-components/tokens.css'))));

  //========================================================================================
  // App-wide variables
  //========================================================================================
  app.use((req, res, next) => {
    req.dirname = dirname;
    req.nativeDb = nativeDb; // native mongodb driver

    next();
  });

  //========================================================================================
  // Configure server and web socket
  //========================================================================================

  const { appPort, wsPort } = serverPorts(Config);
  const server = http.createServer(app).listen(appPort, () => { console.log(`Listening http on port ${appPort}`); });
  const atlasmakerServer = new AtlasmakerServer(nativeDb);
  atlasmakerServer.dataDirectory = dirname + '/public';
  // NeuroWebLab's session middleware (express-session), so that the WebSocket
  // server knows who opened a connection from its session cookie
  const sessionLayer = app._router.stack.find((layer) => layer.name === 'session');
  if (sessionLayer) {
    atlasmakerServer.sessionParser = sessionLayer.handle;
  } else {
    console.error('ERROR: no session middleware: the WebSocket server will treat every user as anonymous');
  }

  if (Config.secure) {
    const options = {
      key: await fs.promises.readFile(Config.ssl_key),
      cert: await fs.promises.readFile(Config.ssl_cert)
    };
    if (Config.ssl_chain) {
      options.ca = await fs.promises.readFile(Config.ssl_chain);
    }
    atlasmakerServer.server = https.createServer(options, app);
  } else {
    atlasmakerServer.server = http.createServer(app);
  }

  atlasmakerServer.server.listen(wsPort, () => {
    if (Config.secure) {
      console.log(`Listening wss on port ${wsPort}`);
    } else {
      console.log(`Listening ws on port ${wsPort}`);
    }
    atlasmakerServer.initSocketConnection();
  });

  //========================================================================================
  // Setup routes
  //========================================================================================
  routes(app);

  // Test-only routes (test/utils.js), before the catch-all
  if (typeof extraRoutes === 'function') {
    extraRoutes(app);
  }

  //========================================================================================
  // Not found and error handlers
  //========================================================================================
  // an unknown URL: a 404 page, JSON or plain text, depending on the request
  app.use(notFound());
  // an error passed to next(err) or thrown by a route: its status (500 by default)
  app.use(errorHandler());

  return { app, server, atlasmakerServer };
};

module.exports = { start, serverPorts };
