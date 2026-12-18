import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

// The Site's own objectId rule: ids go into the URL, so only 24 hex characters pass
const OBJECT_ID = Joi.string().regex(/^[0-9a-f]{24}$/i).required();

// The OAuth providers the Site starts a flow for
const PROVIDERS = ['google', 'microsoft'];

// The kinds the test step tests (gdrive and sharepoint get their draft from the OAuth step)
const TEST_KINDS = ['ftp', 'url'];

// The secret a client sends (the Site's secretSchema): FTP {password}, or (sftp) {privateKey, passphrase?};
// never a plain string. '', null or absent keeps the stored one.
const SECRET = Joi.object({
  password: Joi.string().min(1),
  privateKey: Joi.string().min(1),
  passphrase: Joi.string().min(1),
}).xor('password', 'privateKey').with('passphrase', 'privateKey').allow(null, '');

// Boom needs a 4xx/5xx status; anything else falls back to 400 (the bad request the non-200 branch always threw)
const errorStatus = (status) => (Number.isInteger(status) && status >= 400 && status <= 599 ? status : 400);

/**
 * @class Document connections of an organization (Google Drive, SharePoint, FTP and open URLs that bring files
 *  into a document area + document type)
 */
class UserDocumentConnections {
  constructor(options) {
    Joi.assert(options, Joi.object().required());
    Joi.assert(options.parent, Joi.object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the return data and check for errors
   * @param {object} retData Response HTTP
   * @return {*}
   * @private
   */
  _returnData(retData, def = {}) {
    if (retData.status !== 200) {
      throw new Boom.Boom(_.get(retData, 'message', 'No error message reported!'), { statusCode: errorStatus(retData.status) });
    } else {
      return _.get(retData, 'data', def);
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Await the HTTP call and turn a rejection into a Boom error that keeps the Site's message and
   *  status but never carries the client's error or its config (where the session token travels)
   * @param {Promise<object>} apiCall The client's call
   * @return {Promise<object>} the answer
   * @private
   */
  _call(apiCall) {
    // a promise chain, not try { return await } catch: a minifier may drop the await and with it the mapping
    return Promise.resolve(apiCall).catch((ex) => {
      if (ex && ex.response) {
        const message = _.get(ex, 'response.data.message') || ex.message || 'No error message reported!';
        throw new Boom.Boom(message, { statusCode: errorStatus(ex.response.status) });
      }
      throw Boom.badGateway('The Site could not be reached');
    });
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set header with new session
   * @param {string} session Session, token JWT
   * @return {object} header with new session
   * @private
   */
  _setHeader(session) {
    return {
      headers: {
        Authorization: session,
      }
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The kinds of a document connection (the Site's KINDS)
   * @return {object} { GDRIVE: 'gdrive', SHAREPOINT: 'sharepoint', FTP: 'ftp', URL: 'url' }
   * @public
   */
  get kinds() {
    return { GDRIVE: 'gdrive', SHAREPOINT: 'sharepoint', FTP: 'ftp', URL: 'url' };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The modes of a document connection: bring everything, or only what changed (the Site's MODES)
   * @return {object} { FULL: 'full', UPDATES: 'updates' }
   * @public
   */
  get modes() {
    return { FULL: 'full', UPDATES: 'updates' };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The periodicity presets of a document connection
   * @return {object} { HOURLY: 'hourly', DAILY: 'daily', WEEKDAYS: 'weekdays', WEEKLY: 'weekly', MONTHLY: 'monthly', ADVANCED: 'advanced', MANUAL: 'manual' }
   * @public
   */
  get presets() {
    return { HOURLY: 'hourly', DAILY: 'daily', WEEKDAYS: 'weekdays', WEEKLY: 'weekly', MONTHLY: 'monthly', ADVANCED: 'advanced', MANUAL: 'manual' };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The document connections of an organization, filtered and paged
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} [params.docAreaName] Only the connections of this document area
   * @param {string} [params.docTypeName] Only the connections of this document type
   * @param {string} [params.kind] Only the connections of this kind (e.g. 'gdrive', 'sharepoint', 'ftp', 'url')
   * @param {string} [params.userId] Only the connections of this user
   * @param {number} [params.page=1] Page
   * @param {number} [params.perPage=50] Items per page (max 50)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's list answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const list = await api.user.documentconnections.find({ orgId: '5edd11c46b6ce9729c2c297c', kind: 'gdrive' }, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.docAreaName, Joi.string(), 'Document area name');
      Joi.assert(params.docTypeName, Joi.string(), 'Document type name');
      Joi.assert(params.kind, Joi.string(), 'Connection kind');
      Joi.assert(params.userId, Joi.string(), 'User id');
      Joi.assert(params.page, Joi.number().integer().min(1), 'Page');
      Joi.assert(params.perPage, Joi.number().integer().min(1).max(50), 'Items per page');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, docAreaName, docTypeName, kind, userId, page = 1, perPage = 50 } = params;
      const payload = _.omitBy({ docAreaName, docTypeName, kind, userId, page, perPage }, _.isUndefined);

      const apiCall = self._client.post(`/organizations/${orgId}/documentconnections/list`, payload, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One document connection by id
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the connection
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const connection = await api.user.documentconnections.findById({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678' }, session);
   */
  async findById(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.get(`/organizations/${orgId}/documentconnections/${id}`, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a document connection
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {object} params.data The connection (required), sent as the body
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the created connection
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { draftId } = await api.user.documentconnections.oauthStart({ orgId: '5edd11c46b6ce9729c2c297c', provider: 'google' }, session);
   * // ... after the user authorized Google in the page the Site answered:
   * const data = {
   *   name: 'Contratos',
   *   kind: 'gdrive',
   *   target: { docAreaName: 'Jurídico', docTypeName: 'Contrato' },
   *   source: { gdrive: { folderId: '1AbCdEfGhIjKlMnOpQrStUvWxYz', folderPath: '/Contratos', includeSubfolders: true } },
   *   mode: 'full',
   *   periodicity: { preset: 'daily', time: '02:00' },
   *   fileTypes: 'pdf',
   *   draftId
   * };
   * const connection = await api.user.documentconnections.create({ orgId: '5edd11c46b6ce9729c2c297c', data }, session);
   */
  async create(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.data, Joi.object().required(), 'Connection data');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, data } = params;
      const apiCall = self._client.put(`/organizations/${orgId}/documentconnections`, data, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a document connection
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {object} params.data The fields to change (required), sent as the body
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the updated connection
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.documentconnections.update({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678', data: { name: 'Contratos 2026' } }, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(params.data, Joi.object().required(), 'Connection data');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, id, data } = params;
      const apiCall = self._client.put(`/organizations/${orgId}/documentconnections/${id}`, data, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a document connection, and optionally the documents it brought in
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {boolean} [params.removeDocuments=false] Also remove the documents the connection brought in
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.documentconnections.remove({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678', removeDocuments: true }, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(params.removeDocuments, Joi.boolean(), 'Remove the documents too');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, id, removeDocuments = false } = params;
      const apiCall = self._client.delete(`/organizations/${orgId}/documentconnections/${id}?removeDocuments=${removeDocuments}`, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Post an action on one connection (run, pause, resume, runs)
   * @param {object} params Parameters
   * @param {string} action The action path segment
   * @param {object} body The body to send
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @private
   * @async
   */
  async _action(params, action, body, session) {
    const self = this;
    const { orgId, id } = params;
    const apiCall = self._client.post(`/organizations/${orgId}/documentconnections/${id}/${action}`, body, self._setHeader(session));
    return self._returnData(await self._call(apiCall));
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Run a document connection now
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.documentconnections.run({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678' }, session);
   */
  async run(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      return await self._action(params, 'run', {}, session);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Pause a document connection (its schedule stops until resumed)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.documentconnections.pause({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678' }, session);
   */
  async pause(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      return await self._action(params, 'pause', {}, session);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Resume a paused document connection
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.documentconnections.resume({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678' }, session);
   */
  async resume(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      return await self._action(params, 'resume', {}, session);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The runs (history) of a document connection, paged
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Connection id (required)
   * @param {number} [params.page=1] Page
   * @param {number} [params.perPage=20] Items per page (max 20)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's list answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const runs = await api.user.documentconnections.runs({ orgId: '5edd11c46b6ce9729c2c297c', id: '6b1f0e2a9c1d4e0012345678', page: 2 }, session);
   */
  async runs(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.id, OBJECT_ID, 'Connection id');
      Joi.assert(params.page, Joi.number().integer().min(1), 'Page');
      Joi.assert(params.perPage, Joi.number().integer().min(1).max(20), 'Items per page');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { page = 1, perPage = 20 } = params;
      return await self._action(params, 'runs', { page, perPage }, session);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Start the OAuth flow of a provider: the Site answers the page to open. Without draftId nor
   *  connectionId the Site starts a new draft; with draftId it continues that draft; with connectionId it
   *  reconnects that connection (the owner only)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.provider The provider, 'google' or 'microsoft' (required)
   * @param {string} [params.draftId] The caller's draft to continue (not with connectionId)
   * @param {string} [params.connectionId] The connection to reconnect (not with draftId)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { authorizeUrl, draftId }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { authorizeUrl } = await api.user.documentconnections.oauthStart({ orgId: '5edd11c46b6ce9729c2c297c', provider: 'google' }, session);
   */
  async oauthStart(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.provider, Joi.string().valid(...PROVIDERS).required(), 'Provider');
      Joi.assert(params.draftId, OBJECT_ID.optional(), 'Draft id');
      Joi.assert(params.connectionId, OBJECT_ID.optional(), 'Connection id');
      Joi.assert(_.pick(params, ['draftId', 'connectionId']), Joi.object().oxor('draftId', 'connectionId'), 'Draft id or connection id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, provider, draftId, connectionId } = params;
      const payload = _.omitBy({ draftId, connectionId }, _.isUndefined);

      const apiCall = self._client.post(`/organizations/${orgId}/documentconnections/oauth/${provider}/start`, payload, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Test an FTP or URL source: the Site saves the caller's draft (the secret sealed) and lists
   *  what the source holds. A source that fails is a test result ({ ok: false, code, message }), not an error.
   *  The secret is sent only in the body and never appears in an error
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.kind The kind, 'ftp' or 'url' (required; sftp and ftps are source.protocol of an 'ftp')
   * @param {object} params.source The source (required)
   * @param {object|string|null} [params.secret] { password } or { privateKey, passphrase? }; '' or null keeps the draft's
   * @param {string} [params.draftId] The caller's draft to update
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { ok: true, draftId, listing } or { ok: false, draftId, code, message }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const source = { ftp: { protocol: 'sftp', host: 'ftp.example.com', port: 22, username: 'docs', folderPath: '/contratos' } };
   * const result = await api.user.documentconnections.test({ orgId: '5edd11c46b6ce9729c2c297c', kind: 'ftp', source, secret: { password: '...' } }, session);
   */
  async test(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.kind, Joi.string().valid(...TEST_KINDS).required(), 'Connection kind');
      Joi.assert(params.source, Joi.object().required(), 'Connection source');
      // never Joi.assert the secret: its error would print the value
      if (SECRET.validate(params.secret).error) {
        throw Boom.badRequest('Secret must be { password } or { privateKey, passphrase? }');
      }
      Joi.assert(params.draftId, OBJECT_ID.optional(), 'Draft id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, kind, source, secret, draftId } = params;
      const payload = _.omitBy({ kind, source, secret, draftId }, _.isUndefined);

      const apiCall = self._client.post(`/organizations/${orgId}/documentconnections/test`, payload, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The folders under parentId (default: the source's folder) of the caller's draft or of a connection
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} [params.draftId] The caller's draft (exactly one of draftId and connectionId)
   * @param {string} [params.connectionId] The connection (exactly one of draftId and connectionId)
   * @param {string} [params.parentId] The folder to list; absent, '' or null lists the source's folder
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { folders }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { folders } = await api.user.documentconnections.browse({ orgId: '5edd11c46b6ce9729c2c297c', draftId: '6b1f0e2a9c1d4e0012345678' }, session);
   */
  async browse(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi.assert(params.draftId, OBJECT_ID.optional(), 'Draft id');
      Joi.assert(params.connectionId, OBJECT_ID.optional(), 'Connection id');
      Joi.assert(_.pick(params, ['draftId', 'connectionId']), Joi.object().xor('draftId', 'connectionId'), 'Draft id or connection id');
      Joi.assert(params.parentId, Joi.string().allow('', null), 'Parent folder id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, draftId, connectionId, parentId } = params;
      const payload = _.omitBy({ draftId, connectionId, parentId }, _.isUndefined);

      const apiCall = self._client.post(`/organizations/${orgId}/documentconnections/browse`, payload, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }
}

export default UserDocumentConnections;
