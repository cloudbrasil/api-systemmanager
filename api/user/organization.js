import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';
import Axios from 'axios';

/**
 * Class for organizations, permission user
 * @class
 */
class Organization {

  constructor(options) {
    Joi.assert(options, Joi.object().required());
    Joi.assert(options.parent, Joi.object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();
  }

  /**
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description Get the return data and check for errors
   * @param {object} retData Response HTTP
   * @return {*}
   * @private
   */
  _returnData(retData, def = {}) {
    if (retData.status !== 200) {
      throw Boom.badRequest(_.get(retData, 'message', 'No error message reported!'))
    } else {
      return _.get(retData, 'data', def);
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
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description Find organization by id
   * @param {string} orgId ID of the organization to find (_id database)
   * @param {string} session Is token JWT
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const orgId = '80443245000122';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.organization.findById(idCard, session);
   */
  async findById(orgId, session) {
    const self = this;

    try {
      Joi.assert(orgId, Joi.string().required(), 'orgId ID of the organization to find (_id database_');
      Joi.assert(session, Joi.string().required(), 'SM session (JWT) to call API');

      const apiCall = self._client.get(`/organizations/${orgId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One list of the organization (its items), as any user of the organization reads it
   * @param {string} orgId Organization id (_id database)
   * @param {string} id List id
   * @param {string} session Session, token JWT
   * @public
   * @async
   * @example
   *
   * const list = await api.user.organization.getList(orgId, listId, session);
   */
  async getList(orgId, id, session) {
    const self = this;

    try {
      Joi.assert(orgId, Joi.string().required(), 'Organization id');
      Joi.assert(id, Joi.string().required(), 'List id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const apiCall = self._client.get(`/organizations/${orgId}/lists/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description Check if id card exist
   * @param {string} idcard Check if id card exist
   * @param {string} session Is token JWT
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const idCard = '80443245000122';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.organization.idCardExist(idCard, session);
   */
  async idCardExist(idCard, session) {
    const self = this;

    try {
      Joi.assert(idCard, Joi.string().required(), 'Check if id card exist');
      Joi.assert(session, Joi.string().required(), 'SM session (JWT) to call API');

      const apiCall = self._client.get(`/organizations/exist/idcard/${idCard}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update avatar of organization by session of user not allow session user SU
   * @param {object} params Params to update avatar
   * @param {string} params.avatar Image in base64 to update
   * @param {string} params.type mimeType (image/png)
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  avatar: 'iVBORw0KGgoAAAANSUhEUgAAAasAAAHnCAYAAAAGi3J6AAA9BElEQVR...He3/kk/m7kl35S8AAAAASUVORK5CYII=',
   *  type: 'image/png',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.updateAvatar(params, session);
   */
  async upsertAvatar(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.avatar, Joi.string().required());
      Joi.assert(params.type, Joi.string().required());
      Joi.assert(session, Joi.string().required());

      const {avatar, type} = params;
      const payload = {avatar, type};

      const apiCall = self._client.put('/organizations/1234567890/logo', payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove avatar of user by session of user not allow session user SU
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.removeAvatar(session);
   */
  async removeAvatar(session) {
    const self = this;

    try {
      Joi.assert(session, Joi.string().required());

      const apiCall = self._client.delete('/organizations/1234567890/logo', self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Call URL internal, need auth JWT (session)
   * @param {!object} params Params to call fectch (URL internal)
   * @param {!string} params.url URL to call
   * @param {!string} [params.method=POST] Fetch Method
   * @param {string} params.payload Payload to send system manager
   * @returns {promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   *
   * const params = {
   *   url: 'http://localhost:8080/organizations/..../process/..../task/candidateAccepted/end/....',
   *   method: 'POST'
   * }
   * await api.user.organization.callFetchs(params, session);
   */
  async callFetch(params, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required(), 'Params to call fectch (URL internal)');
      Joi.assert(params.url, Joi.string().required(), 'URL to call');
      Joi.assert(params.method, Joi.string(), 'Fetch Method');
      Joi.assert(params.payload, Joi.object(), 'Payload to send system manager');
      Joi.assert(session, Joi.string().required(), 'Session to call');

      const {url, payload = {}} = params;
      let {method} = params;

      method = method.toLowerCase();
      const methodWithPayload = ['post', 'put'];

      const options = {
        method,
        headers: { Authorization: session },
        url,
      };

      if (methodWithPayload.indexOf(method) !== -1)
        options.data = payload;

      return await self._returnData(await Axios(options));

    } catch (ex) {
      throw ex;
    }
  }
}

export default Organization;
