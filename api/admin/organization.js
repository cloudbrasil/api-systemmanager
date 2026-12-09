import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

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
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update avatar of organization by session of user not allow session user SU
   * @param {object} params Params to update avatar
   * @param {string} params.orgId - Organization id
   * @param {string} params.avatar - Image in base64 to update
   * @param {string} params.type - MimeType (image/png)
   * @param {string} session - Is token JWT of user SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '5dadd01dc4af3941d42f8c5c',
   *  avatar: 'iVBORw0KGgoAAAANSUhEUgAAAasAAAHnCAYAAAAGi3J6AAA9BElEQVR...He3/kk/m7kl35S8AAAAASUVORK5CYII=',
   *  type: 'image/png',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.organizations.upsertAvatar(params, session);
   */
  async upsertAvatar(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.avatar, Joi.string().required(), 'Image in base64 to update');
      Joi.assert(params.type, Joi.string().required(), 'MimeType (image/png)');
      Joi.assert(session, Joi.string().required(), 'Is token JWT of user SU');

      const {orgId, avatar, type} = params;
      const payload = {avatar, type};

      const apiCall = self._client.put(`/admin/organizations/${orgId}/logo`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove avatar of user by session of user not allow session user SU
   * @param {string} params.orgId - Organization id
   * @param {string} session - Is token JWT of user SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const orgId = '5dadd01dc4af3941d42f8c5c';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.organizations.removeAvatar(orgId, session);
   */
  async removeAvatar(orgId, session) {
    const self = this;

    try {
      Joi.assert(orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Is token JWT of user SU');

      const apiCall = self._client.delete(`/admin/organizations/${orgId}/logo`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The secret key of the organization's integration (the "Secret Key" of the Integration panel):
   *  the organization's integration key, encrypted by the Site. It is the api-key header of the calls to the
   *  organization's plugins (see api.external.connector). The Site does not store it: every call encrypts again.
   * @param {string} orgId Organization id
   * @param {string} session Session, token JWT (a superuser of the platform)
   * @return {Promise<object>} data
   * @return {string} data.secretKey The secret key
   * @public
   * @async
   * @example
   *
   * const { secretKey } = await api.admin.organizations.secretKey(orgId, session);
   */
  async secretKey(orgId, session) {
    const self = this;

    try {
      Joi.assert(orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const apiCall = self._client.get(`/admin/organizations/${orgId}/secretkey`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a connector token (a "Token" of the Integration panel): the Site keeps { o: orgId,
   *  k: the integration key, p: the plugin, ...extra } and answers the id of that record, which a caller sends as
   *  ?d=<token> to /app/connectors instead of the headers.
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.apiKey The organization's integration key (required)
   * @param {string} params.plugin The plugin the token runs (required)
   * @param {object} [params.extra] Further fields kept with the token
   * @param {string} session Session, token JWT (a superuser of the platform)
   * @return {Promise<object>} data
   * @return {string} data.secretKey The token
   * @public
   * @async
   * @example
   *
   * const { secretKey: token } = await api.admin.organizations.createConnectorToken({ orgId, apiKey, plugin: '[CONNECTOR] Ingest' }, session);
   */
  async createConnectorToken(params = {}, session) {
    const self = this;

    try {
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.apiKey, Joi.string().required(), 'The organization integration key');
      Joi.assert(params.plugin, Joi.string().required(), 'The plugin');
      Joi.assert(params.extra, Joi.object(), 'Further fields');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, apiKey, plugin, extra = {} } = params;
      const data = { o: orgId, ...extra, p: plugin, k: apiKey };
      const queryString = Object.entries(data).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
      const apiCall = self._client.get(`/admin/organizations/query/secret?${queryString}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a connector token (it stops working at once)
   * @param {string} token The token (the id createConnectorToken answered)
   * @param {string} session Session, token JWT (a superuser of the platform)
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.organizations.removeConnectorToken(token, session);
   */
  async removeConnectorToken(token, session) {
    const self = this;

    try {
      Joi.assert(token, Joi.string().required(), 'The token');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const apiCall = self._client.delete(`/admin/organizations/query/token/${token}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

export default Organization;
