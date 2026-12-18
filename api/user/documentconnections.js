import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

// The Site's own objectId rule: ids go into the URL, so only 24 hex characters pass
const OBJECT_ID = Joi.string().regex(/^[0-9a-f]{24}$/i).required();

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
   * @async
   */
  async _call(apiCall) {
    try {
      return await apiCall;
    } catch (ex) {
      if (ex && ex.response) {
        const message = _.get(ex, 'response.data.message') || ex.message || 'No error message reported!';
        throw new Boom.Boom(message, { statusCode: errorStatus(ex.response.status) });
      }
      throw Boom.badGateway('The Site could not be reached');
    }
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
   * const data = { name: 'Contratos', kind: 'gdrive', docAreaName: 'Jurídico', docTypeName: 'Contrato' };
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
}

export default UserDocumentConnections;
