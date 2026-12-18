/* eslint-disable max-lines */
/* global AtlasMakerWidget */
/*! BrainBox */

/**
 * @library BrainBox
 * @version 0.0.1
 * @brief Real-time collaboration in neuroimaging
 */

import * as tw from './twoWayBinding.js';
import Config from './../../../cfg.json';

// var hashOld;

/**
 * @function fetchOK
 * @description fetch() that rejects on HTTP errors
 * @param {string} url Request URL
 * @returns {Promise<Response>} The response, if its status is 2xx
 */
const fetchOK = async (url) => {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  }

  return res;
};

/**
 * @function getJSON
 * @description GET as JSON: the body must be JSON, or the promise rejects
 * @param {string} url Request URL
 * @returns {Promise<object>} The parsed body
 */
const getJSON = async (url) => (await fetchOK(url)).json();

/**
 * @function get
 * @description GET with query parameters. The body is parsed only if the server
 * says it is JSON, and returned as text
 * otherwise (e.g. /mri/json answers 'Invalid Url!' as text/html).
 * @param {string} url Request URL
 * @param {object} data Query parameters
 * @returns {Promise<object|string>} The parsed body, or its text
 */
const get = async (url, data) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(data)) {
    // null and undefined are sent as empty strings
    query.append(key, (value === null || typeof value === 'undefined') ? '' : value);
  }
  const res = await fetchOK(`${url}?${query}`);
  const type = res.headers.get('Content-Type') || '';

  return type.includes('json') ? res.json() : res.text();
};

/**
 * @page BrainBox
 */
export const BrainBox = {
  version: 1,
  debug: 1,
  hostname: Config.hostname,
  info: {},
  labelSets: null,
  annotationType: ['volume', 'text', 'multiple choices', 'hidden text'],

  /*
        JavaScript implementation of Java's hashCode method from
        http://werxltd.com/wp/2010/05/13/javascript-implementation-of-javas-string-hashcode-method/
    */
  /**
     * @function hash
     * @param {string} str String to hash
     * @returns {string} A hash
     */
  hash: function hash(str) {
    let i, res, v, v0, v1;
    const abc = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const sz = abc.length;

    v0 = 0;
    for (i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      v0 = ((v0 << 5) - v0) + ch;
      v0 &= v0;
    }

    res = '';
    for (i = 0; i < 8; i++) {
      v1 = parseInt(v0 / sz, 10);
      v = Math.abs(v0 - v1 * sz);
      res += abc[v];
      v0 = v1;
    }

    return res;
  },

  /**
     * @function loadScript
     * @desc Loads script from path if test is not fulfilled
     * @param {string} path Path to script, either a local path or a url
     * @param {function} testScriptPresent Function to test if the script is already present.
     *        If undefined, the script will be loaded.
     * @returns {object} A promise
     */
  loadScript: function loadScript(path, testScriptPresent) {
    return new Promise(function (resolve, reject) {
      if (testScriptPresent && testScriptPresent()) {
        console.log('[loadScript] Script', path, 'already present, not loading it again');

        return resolve();
      }
      const s = document.createElement('script');
      s.src = path;
      s.onload = function () {
        console.log('Loaded', path);
        resolve();
      };
      s.onerror = function (e) {
        reject(e);
      };
      document.body.appendChild(s);
    });
  },

  /**
     * @function initBrainBox
     * @returns {object} A promise
     */
  initBrainBox: function initBrainBox() {
    const pr = new Promise(function (resolve, reject) {
      // Add AtlasMaker and friends
      const stereotaxic = document.getElementById('stereotaxic');
      stereotaxic.innerHTML = '';
      const atlasmaker = document.createElement('div');
      atlasmaker.id = 'atlasmaker';
      atlasmaker.className = 'edit-mode';
      stereotaxic.appendChild(atlasmaker);

      AtlasMakerWidget.initAtlasMaker(atlasmaker)
        .then(function () {
          resolve();
        })
        .catch((err) => {
          console.error('ERROR:', err);
          reject(err);
        });

      // store state on exit
      window.addEventListener('unload', BrainBox.unload);
    });

    return pr;
  },

  /**
     * @function savedMRI
     * @desc What AtlasMakerWidget.rememberMRI kept for an MRI in localStorage
     * @param {string} url The MRI's url
     * @returns {object} { view, slice, atlas }, empty if nothing was kept
     */
  savedMRI: function savedMRI(url) {
    try {
      return JSON.parse(localStorage.getItem('AtlasMaker.mri') || '{}')[url] || {};
    } catch (e) {
      return {};
    }
  },

  /**
     * @function configureBrainBox
     * @param {object} param Configuration parameters
     * @returns {object} A promise
     */
  configureBrainBox: function configureBrainBox(param) {
    // eslint-disable-next-line max-statements
    const pr = new Promise(function (resolve, reject) {
      const index = param.annotationItemIndex || 0;
      const msgLog = document.getElementById('msgLog');

      // Copy MRI from source
      if (msgLog) { msgLog.innerHTML = '<p>Downloading from source to server...'; }

      // Configure MRI into atlasmaker
      if (param.info.success === false) {
        if (msgLog) {
          // as text: the message may hold the MRI's URL, which a link gives
          const p = document.createElement('p');
          p.textContent = 'ERROR: ' + param.info.message + '.';
          msgLog.appendChild(p);
        }
        console.log('<p>ERROR: ' + param.info.message + '.');
        reject(new Error(param.info.message));

        return;
      }
      BrainBox.info = param.info;

      if (msgLog) { msgLog.innerHTML += '<p>Downloading from server...</p>'; }

      /**
            * @todo Check it these two lines are of any use...
            */
      param.dim = BrainBox.info.dim; // this allows to keep dim and pixdim through annotation changes
      param.pixdim = BrainBox.info.pixdim;

      // re-instance the view and slice kept for this MRI (see AtlasMakerWidget.rememberMRI)
      const saved = BrainBox.savedMRI(BrainBox.info.url);
      if (saved.view) { AtlasMakerWidget.User.view = saved.view; }
      AtlasMakerWidget.User.slice = Number.isInteger(saved.slice) ? saved.slice : null;

      // enact configuration in param, eventually overriding the stored one
      if (param.view) {
        AtlasMakerWidget.User.view = param.view;
        AtlasMakerWidget.User.slice = null; // this will set the slider to the middle slice in case no slice were specified
      }
      if (param.slice) { AtlasMakerWidget.User.slice = param.slice; }

      if (param.fullscreen) {
        AtlasMakerWidget.fullscreen = param.fullscreen;
      } else {
        AtlasMakerWidget.fullscreen = false;
      }

      AtlasMakerWidget.configureAtlasMaker(BrainBox.info, index)
        .then(function (info2) {
          BrainBox.info = info2;
          // configureAtlasMaker has set AtlasMakerWidget.editMode from the atlas' access
          resolve({ success: true });


        })
        .catch((err) => {
          console.log('ERROR:', err);
          reject(err);


        });
    });

    return pr;
  },

  /**
     * @function convertImgObjectURLToDataURL
     * @desc Encodes the ObjectURL obtained from the server jpg images as DataURL,
     *       suitable to be stored as a string in localStorage
     * @param {string} objURL Object URL
     * @returns {object} A promise
     */
  convertImgObjectURLToDataURL: function convertImgObjectURLToDataURL(objURL) {
    const pr = new Promise(function (resolve, reject) {
      const x = new XMLHttpRequest();
      const f = new FileReader();
      x.open('GET', objURL, true);
      x.responseType = 'blob';
      x.onload = function () {
        f.onload = function (evt) {
          resolve(evt.target.result);
        };
        f.readAsDataURL(x.response);
      };
      x.onerror = function () {
        reject(new Error('Can\'t convert image to data URL'));
      };
      x.send();
    });

    return pr;
  },

  /**
     * @function addCurrentMRIToHistory
     * @returns {void}
     */
  addCurrentMRIToHistory: function addCurrentMRIToHistory() {
    BrainBox.convertImgObjectURLToDataURL(AtlasMakerWidget.brainImg.img.src)
      .then(function (data) {
        let foundStored = false;
        let stored = localStorage.AtlasMaker;
        if (stored) {
          stored = JSON.parse(stored);
          if (stored.version && stored.version === BrainBox.version) {
            foundStored = true;
            for (let i = 0; i < stored.history.length; i++) {
              if (stored.history[i].url === BrainBox.info.source) {
                stored.history.splice(i, 1);
                break;
              }
            }
          }
        }
        if (foundStored === false) {
          stored = { version: BrainBox.version, history: [] };
        }
        stored.history.push({
          url: BrainBox.info.source,
          view: AtlasMakerWidget.User.view ? AtlasMakerWidget.User.view.toLowerCase() : 'sag',
          slice: AtlasMakerWidget.User.slice ? AtlasMakerWidget.User.slice : 0,
          img: data,
          lastVisited: (new Date()).toJSON()
        });
        localStorage.AtlasMaker = JSON.stringify(stored);
      });
  },

  /**
     * @function unload
     * @returns {void}
     */
  unload: function unload() {

    /*
        var i, obj0, obj1, foundStored=false;
        var stored=localStorage.AtlasMaker;
        if(stored) {
            stored=JSON.parse(stored);
            if(stored.version && stored.version==BrainBox.version) {
                foundStored=true;
                for(i=0;i<stored.history.length;i++) {
                    if(stored.history[i].url==BrainBox.info.source) {
                        obj0 = stored.history.splice(i,1);
                        break;
                    }
                }
            }
        }
        if(foundStored==false) {
            stored={version:BrainBox.version,history:[]};
            obj0 = {};
        }

        obj1 = {
            url:BrainBox.info.source,
            view:AtlasMakerWidget.User.view?AtlasMakerWidget.User.view.toLowerCase():"sag",
            slice:AtlasMakerWidget.User.slice?AtlasMakerWidget.User.slice:0,
            lastVisited:(new Date()).toJSON()
        };
        Object.assign(obj0, obj1);

        stored.history.push(obj0);
        localStorage.AtlasMaker=JSON.stringify(stored);
        */
  },

  /*
        Annotation related functions
    */

  /**
    * @function annotationsArrayToObject
    * @param {array} arr Array of annotations
    * @returns {object} Object of annotations
    */
  annotationsArrayToObject: function annotationsArrayToObject(arr) {
    let i;
    const obj = {};
    for (i = 0; i < arr.length; i++) {
      const { project, name } = arr[i];
      if (!obj[project]) { obj[project] = {}; }
      obj[project][name] = JSON.parse(JSON.stringify(arr[i]));
      delete obj[project][name].project;
      delete obj[project][name].name;
    }

    return obj;
  },

  /**
    * @function annotationsArrayToObject
    * @param {object} obj Object of annotations
    * @returns {array} Array of annotations
    */
  annotationsObjectToArray: function annotationsObjectToArray(obj) {
    const arr = [];
    for (const i in obj) {
      if ({}.hasOwnProperty.call(obj, i)) {
        for (const j in obj[i]) {
          if ({}.hasOwnProperty.call(obj[i], j)) {
            const o = obj[i][j];
            o.project = i;
            o.name = j;
            arr.push(o);
          }
        }
      }
    }

    return arr;
  },

  /**
     * @function selectAnnotation
     * @param {string} annName Annotation name
     * @param {string} annProject Annotation project
     * @returns {void}
     */
  selectAnnotation: function selectAnnotation(annName, annProject) {
    let i;
    const { atlas } = BrainBox.info.mri;

    for (i = 0; i < atlas.length; i++) {
      if (atlas[i].name === annName && atlas[i].project === annProject) {
        AtlasMakerWidget.configureAtlasMaker(BrainBox.info, i);

        return;
      }
    }
  },

  /**
     * @function selectAnnotationTableRow
     * @desc Select the row of an annotation, wherever a sort shows it (each row carries
     *       its data index in data-index, see appendAnnotationTableRow)
     * @param {number} index The annotation's index in its data array
     * @param {object} param Binding param
     * @returns {void}
     */
  selectAnnotationTableRow: function selectAnnotationTableRow(index, param) {
    const { table } = param;
    const dataIndex = (row) => parseInt(row.dataset.index, 10);

    const selectedRow = table.querySelector('tr.selected');
    const currentIndex = selectedRow ? dataIndex(selectedRow) : -1;

    if (index >= 0 && currentIndex !== index) {
      console.log('bb>>  change selected annotation');

      table.querySelectorAll('tr.selected').forEach((row) => {
        row.classList.remove('selected');
        row.removeAttribute('aria-selected');
      });

      const row = [...table.querySelectorAll('tbody tr')].find((tr) => dataIndex(tr) === index);
      if (row) {
        row.classList.add('selected');
        row.setAttribute('aria-selected', 'true');
      }

      AtlasMakerWidget.configureAtlasMaker(BrainBox.info, index);
    }
  },

  /**
     * @function appendAnnotationTableRow
     * @desc Append a row bound to the data at index irow, marked with that index
     *       (data-index): a sorted table shows its rows in another order
     * @param {number} irow The row's index in the data array
     * @param {object} param Binding object
     * @returns {void}
     */
  appendAnnotationTableRow: function appendAnnotationTableRow(irow, param) {
    const tbody = param.table.querySelector('tbody') || param.table;
    tbody.insertAdjacentHTML('beforeend', param.trTemplate);
    // the row just appended: the table's last
    const rows = param.table.querySelectorAll('tr');
    const tr = rows[rows.length - 1];
    tr.dataset.index = irow;
    const cells = tr.querySelectorAll('td');

    for (let icol = 0; icol < param.objTemplate.length; icol++) {
      switch (param.objTemplate[icol].typeOfBinding) {
      case 1:
        tw.bind1(
          param.infoProxy,
          param.info,
          param.objTemplate[icol].path.replace('#', irow),
          cells[icol],
          param.objTemplate[icol].format
        );
        break;
      case 2:
        tw.bind2(
          param.infoProxy,
          param.info,
          param.objTemplate[icol].path.replace('#', irow),
          cells[icol],
          param.objTemplate[icol].format,
          param.objTemplate[icol].parse
        );
        break;
      }
    }
  },

  /**
     * @function appendAnnotationTableRow2
     * @param {number} irow Row index
     * @param {number} iarr Array index
     * @param {object} param Binding object
     * @returns {void}
     */
  appendAnnotationTableRow2: function appendAnnotationTableRow2(irow, iarr, param) {
    const tbody = param.table.querySelector('tbody') || param.table;
    tbody.insertAdjacentHTML('beforeend', param.trTemplate);

    for (let icol = 0; icol < param.objTemplate.length; icol++) {
      switch (param.objTemplate[icol].typeOfBinding) {
      case 1:
        tw.bind1(
          param.infoProxy,
          param.info,
          param.objTemplate[icol].path.replace('#', iarr),
          param.table.querySelectorAll('tr')[irow + 1].querySelectorAll('td')[icol],
          param.objTemplate[icol].format
        );
        break;
      case 2:
        tw.bind2(
          param.infoProxy,
          param.info,
          param.objTemplate[icol].path.replace('#', iarr),
          param.table.querySelectorAll('tr')[irow + 1].querySelectorAll('td')[icol],
          param.objTemplate[icol].format,
          param.objTemplate[icol].parse
        );
        break;
      }
    }
  },

  /**
     * @function loadLabelsets
     * @returns {object} A promise
     */
  loadLabelsets: function loadLabelsets() {
    return getJSON(BrainBox.hostname + '/api/getLabelsets').then(function (data) {
      BrainBox.labelSets = data;

      /*
                If we wanted to filter out the location, we would use:
                BrainBox.labelSets=data.map(function(o){return new URL(o.source).pathname});
            */

      return data;
    });
  },

  /**
     * @function widget
     * @param {object} param Widget configuration parameters
     * @returns {object} A promise
     */
  widget: function widget(param) {
    AtlasMakerWidget.useFullTools = false;

    const pr = BrainBox.initBrainBox()
      .then(function () { return BrainBox.loadLabelsets(); })
      .then(function () {
        return get(BrainBox.hostname + '/mri/json', {
          url: param.url,
          download: true
        });
      })
      .then(function (mriInfo) {
        param.info = mriInfo;
        const { mri } = mriInfo;
        let i;

        // if the brain has not been downloaded, mriInfo only contains a url
        // (this url is later used to trigger the file download)
        // if the brain has been downloaded, all the other fields are available,
        // in particular, the `mri` field. In this case, and if the widget aims
        // at loading a specific atlas, this choice can be enforced.

        if (mri && mri.atlas) {
          for (i = 0; i < mri.atlas.length; i++) {
            if (param.project
              && param.annotation
              && mri.atlas[i].project === param.project
              && mri.atlas[i].name === param.annotation) {
              param.annotationItemIndex = i;
              break;
            }
          }
        }

        document.getElementById('atlasmaker').innerHTML += [
          `<a href="${BrainBox.hostname}/mri?url=${param.url}">`,
          '<div style="',
          'position:absolute;',
          'top:5px;',
          'right:5px;',
          'width:48px;',
          'height:48px;',
          'background-color:#222;',
          'border:thin solid #555;',
          'border-radius:32px;',
          'box-shadow: 0px 0px 10px 1px #000;',
          'z-index:10">',
          `<img style="width:32px;position: absolute;left:50%;top:50%;transform:translate(-50%, -50%)" src="${BrainBox.hostname}/img/brainbox-logo-small_noFont.svg"/>`,
          '</div>',
          '</a>'
        ].join('');

        return BrainBox.configureBrainBox(param);
      })
      .catch((err) => {
        console.log('ERROR', err);
      });

    return pr;
  }
};
