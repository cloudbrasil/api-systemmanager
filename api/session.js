import _ from 'lodash';
import Joi from 'joi';
import Boom from '@hapi/boom';

/**
 * @class Session manager of the API
 */
class Session {

  constructor(options) {
    Joi.assert(options, Joi.object().required());
    Joi.assert(options.parent, Joi.object().required());

    const self = this;
    self._session;
    self._userData;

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
      return Boom.badRequest(_.get(retData, 'message', 'No error message reported!'))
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
   * @description Show information for session, thus validating the session (Valid token JWT)
   * @param {string} sessionId The user session (JWT Token)
   * @param {string} suSessionId=sessionId Given a JWT Token of a SU (SuperAdmin), allow to check session for another user.
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const sessionId = 'eyJhbFVBBiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const suSessionId = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.session.information(sessionId, suSessionId);
   *
   */
  async information(sessionId, suSessionId = null) {
    const self = this;

    try {
      Joi.assert(sessionId, Joi.string().required());

      // if not provided, just use the same sessionId
      suSessionId = suSessionId || sessionId;

      const apiCall = self._client.get(`session?token=${sessionId}`, self._setHeader(suSessionId));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Renew a session: the Site takes the current JWT (even an expired one, while its session still
   *  lives on the server), answers a new JWT and drops the old one (the old token stops working at once).
   *  Use it before the token expires; when it answers 401 the session is gone and the caller logs in again.
   * @param {string} session The current session (JWT token)
   * @return {Promise<object>} data
   * @return {string} data.sessionId The NEW session (JWT token): use it in every later call
   * @return {object} data.sessionOptions The cookie options of the new session (ttl in milliseconds)
   * @return {object} data.user The session's user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { sessionId } = await api.session.refresh(session);
   */
  async refresh(session) {
    const self = this;

    try {
      Joi.assert(session, Joi.string().required(), 'The current session (JWT token)');

      const apiCall = self._client.post('/session/refresh', {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Validate a session the way the platform's gateway does (the check NGiNX runs before Akamai):
   *  who the session is, in which organization.
   * @param {string} session The session (JWT token)
   * @return {Promise<object>} data
   * @return {string} data.userId The user id
   * @return {string} data.orgId The organization id of the session
   * @return {string} data.country The user's language
   * @return {array<number>} data.role The user's roles
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { userId, orgId } = await api.session.validate(session);
   */
  async validate(session) {
    const self = this;

    try {
      Joi.assert(session, Joi.string().required(), 'The session (JWT token)');

      const retData = await self._client.get('/session/validate', self._setHeader(session));
      const headers = _.get(retData, 'headers', {});
      const role = String(headers['x-user-role'] || '').split(',').filter(Boolean).map(Number);
      return {
        userId: headers['x-user-id'] || '',
        orgId: headers['x-organization-id'] || '',
        country: headers['x-country'] || '',
        role
      };
    } catch (ex) {
      throw ex;
    }
  }
}

export default Session;
