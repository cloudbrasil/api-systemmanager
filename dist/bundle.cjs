'use strict';

var _ = require('lodash');
var Joi = require('joi');
var Axios = require('axios');
var Boom$1 = require('@hapi/boom');
var Moment = require('moment');

function _interopDefaultLegacy (e) { return e && typeof e === 'object' && 'default' in e ? e : { 'default': e }; }

var ___default = /*#__PURE__*/_interopDefaultLegacy(_);
var Joi__default = /*#__PURE__*/_interopDefaultLegacy(Joi);
var Axios__default = /*#__PURE__*/_interopDefaultLegacy(Axios);
var Boom__default = /*#__PURE__*/_interopDefaultLegacy(Boom$1);
var Moment__default = /*#__PURE__*/_interopDefaultLegacy(Moment);

/**
 * @class Api dispatch manager
 */
class Dispatch {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self._cache = options.parent.options.cache;
    self._forceCache = options.parent.options.forceCache;
    self.parent = options.parent;
    self._client = Axios__default["default"].create({
      baseURL: self.parent.options.uri,
      withCredentials: true
    });

    // Add request interceptor for offline handling.
    self._client.interceptors.request.use(
        async (config) => {
          // If online or no cache is provided, proceed normally.
          if (self._isOnline() || !self._cache) {
            return config;
          }

          // We're offline and caching is enabled – try to retrieve cached data.
          const cachedData = await self._getCache(config.url, {
            method: config.method,
            data: config.data,
            params: config.params,
            headers: config.headers
          });

          if (cachedData) {
            // Instead of returning the modified config (which would trigger a network call),
            // return a rejected promise with a flag and a fake response.
            return Promise.reject({
              __fromCache: true,
              response: {
                data: cachedData,
                status: 200,
                statusText: 'OK',
                headers: config.headers,
                config: config,
                request: {} // empty placeholder
              }
            });
          }

          // No cached data found – signal an offline error.
          self.errorOffline();
          return Promise.reject(new Error('Network error: No internet connection and no cached data available'));
        },
        error => Promise.reject(error)
    );

    // Add response interceptor to handle caching and to return a cached response when available.
    self._client.interceptors.response.use(
        async response => {
          // If online, the response is OK, caching is enabled, and this wasn’t a cached response,
          // then cache the new response data.
          if (response.status === 200 && self._isOnline() && self._cache && !response.config.cached) {
            await self._setCache(
                response.config.url,
                {
                  method: response.config.method,
                  data: response.config.data,
                  params: response.config.params,
                  headers: response.config.headers
                },
                response.data
            );
          }
          return response;
        },
        error => {
          // If the error was generated because we had a cached response, then return that response.
          if (error.__fromCache && error.response) {
            return Promise.resolve(error.response);
          }
          return Promise.reject(error);
        }
    );
  }

  /**
   * @description Get the return data and check for errors.
   * @param {object} retData Response HTTP.
   * @param {*} [def={}] Default value to return if no data is found.
   * @return {*}
   * @private
   */
  _returnData(retData, def = {}) {
    if (retData.status !== 200) {
      throw new Error(___default["default"].get(retData, 'message', 'No error message reported!'));
    }
    return ___default["default"].get(retData, 'data', def);
  }

  /**
   * @description Set header with new session.
   * @param {string} session Session token (JWT).
   * @return {object} Header object with the new session.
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
   * @description Check if the browser/client is currently online.
   * @return {boolean} True if online, false if offline.
   * @private
   */
  _isOnline() {
    if (this._forceCache) return false;
    return typeof navigator !== 'undefined' && navigator.onLine;
  }

  /**
   * @description Get cached data for a specific request.
   * @param {string} url The request URL.
   * @param {object} options Request options including method, data, params, and headers.
   * @return {Promise<object|null>} Cached data or null if no cache exists.
   * @private
   */
  async _getCache(url, options) {
    try {
      return await this._cache.getCache(url, options);
    } catch (error) {
      console.warn('Cache retrieval failed:', error);
      return null;
    }
  }

  /**
   * @description Set data in cache for a specific request.
   * @param {string} url The request URL.
   * @param {object} options Request options including method, data, params, and headers.
   * @param {object} data The data to cache.
   * @return {Promise<void>}
   * @private
   */
  async _setCache(url, options, data) {
    try {
      await this._cache.setCache(url, options, data);
    } catch (error) {
      console.warn('Cache storage failed:', error);
    }
  }

  /**
   * Called when no cache is available and the client is offline.
   */
  errorOffline() {
    if (this._cache && typeof this._cache.errorOffline === 'function') {
      this._cache.errorOffline();
    }
  }

  /**
   * Get the URL context.
   * @param {string} url Full URL.
   * @param {string|null} [session=null] Session token (JWT).
   * @return {Promise<object>} The full data context of the URL.
   * @public
   * @async
   */
  async getContext(url, session = null) {
    Joi__default["default"].assert(url, Joi__default["default"].string().required());

    // Append the json flag to the URL.
    if (url.includes('?')) {
      url = `${url}&json=true`;
    } else {
      url = `${url}?json=true`;
    }

    const self = this;
    const header = session ? self._setHeader(session) : {};
    const apiCall = await self._client.get(url, header);
    return self._returnData(apiCall);
  }

  /**
   * @description Get the Axios client.
   * @return {AxiosInstance} The Axios client.
   * @public
   */
  getClient() {
    return this._client;
  }

  /**
   * @description Create a dedicated Axios client for Akamai routes.
   * In DEV there is no NGiNX to translate the Authorization JWT into the
   * x-api-key / x-user-id / x-organization-id headers that Akamai expects.
   * When a headerBuilder function is supplied, the client adds a request
   * interceptor that replaces the Authorization header with the x-* headers
   * returned by the function.
   * @param {string} url The Akamai base URL (e.g., http://localhost:9008 in DEV).
   * @param {object} [options] Optional configuration
   * @param {function} [options.headerBuilder] A function that returns an object
   *   with the Akamai headers (x-api-key, x-user-id, x-organization-id, x-country).
   *   Called at request time so it can read live application state (e.g., auth store).
   * @public
   */
  setAkamaiBaseUrl(url, options = {}) {
    Joi__default["default"].assert(url, Joi__default["default"].string().required());

    const self = this;

    self._akamaiClient = Axios__default["default"].create({
      baseURL: url,
      withCredentials: true
    });

    // When a headerBuilder is provided, add interceptor to replace Authorization with Akamai headers
    if (typeof options.headerBuilder === 'function') {
      self._akamaiClient.interceptors.request.use((config) => {
        const headers = options.headerBuilder();
        if (headers) {
          Object.assign(config.headers, headers);
          // Remove the Authorization header — Akamai doesn't use it
          delete config.headers.Authorization;
          delete config.headers.authorization;
        }
        return config;
      });
    }
  }

  /**
   * @description Get the Akamai Axios client. Falls back to the default client
   * for backward compatibility (e.g., PROD where NGiNX proxies all routes).
   * @return {AxiosInstance} The Akamai client or default client.
   * @public
   */
  getAkamaiClient() {
    return this._akamaiClient || this._client;
  }
}

/**
 * @class Session manager of the API
 */
class Session {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
      Joi__default["default"].assert(sessionId, Joi__default["default"].string().required());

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
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'The current session (JWT token)');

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
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'The session (JWT token)');

      const retData = await self._client.get('/session/validate', self._setHeader(session));
      const headers = ___default["default"].get(retData, 'headers', {});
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

/**
 * @class Login manager
 */
class Login {

  constructor(options) {

    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom.badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Login with social login Facebook
   * @param {object} params Params to login Facebook
   * @param {string} params.accessToken Access token of the system manager
   * @param {object} params.initialUserData Object with roles default if sigin
   * @param {array} params.initialUserData.externalRoles Array with permission of user
   * @return {promise<object>} data
   * @return {object} data.auth true or false if we have the user authenticaited correctly
   * @return {object} data.user the logged user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   *
   * // Params of the instance
   * const params = {...}
   * const api = new API(params);
   * const params = { accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cC...' };
   * const { auth, user } = await api.login.facebook(params);
   */
  async facebook(params) {
    const self = this;
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to login Facebook');
      Joi__default["default"].assert(params.accessToken, Joi__default["default"].string().required(), 'Access token of the system manager');

      if (___default["default"].hasIn(params, 'initialUserData')) {
        Joi__default["default"].assert(params.initialUserData, Joi__default["default"].object().required(), 'Object with roles default if sigin');
        Joi__default["default"].assert(params.initialUserData.externalRoles, Joi__default["default"].array().required(), 'Array with permission of user');
      }

      const apiCall = self._client.post('/login/facebook', params);
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Login with social login Google
   * @param {object} params Params to login Google
   * @param {string} params.accessToken Access token of the system manager
   * @param {object} params.initialUserData Object with roles default if sigin
   * @param {array} params.initialUserData.externalRoles Array with permission of user
   * @return {promise<object>} data
   * @return {object} data.auth true or false if we have the user authenticaited correctly
   * @return {object} data.user the logged user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   *
   * // Params of the instance
   * const params = {...}
   * const api = new API(params);
   * const accessToken = 'eyJhbGciOiJIUzI1NiIsInR5cC...';
   * const { auth, user } = await api.login.google(accessToken);
   */
  async google(params) {
    const self = this;
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to login Google');
      Joi__default["default"].assert(params.accessToken, Joi__default["default"].string().required(), 'Access token of the system manager');

      if (___default["default"].hasIn(params, 'initialUserData')) {
        Joi__default["default"].assert(params.initialUserData, Joi__default["default"].object().required(), 'Object with roles default if sigin');
        Joi__default["default"].assert(params.initialUserData.externalRoles, Joi__default["default"].array().required(), 'Array with permission of user');
      }

      const apiCall = self._client.post('/login/google', params);
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Login with apikey
   * @param {string} apikey Access key
   * @return {promise<object>} data
   * @return {object} data.auth true or false if we have the user authenticaited correctly
   * @return {object} data.user the logged user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   *
   * // Params of the instance
   * const params = {...}
   * const api = new API(params);
   * const apiKey = '043a0eb2-f5c3-4900-b781-7f229d00d092';
   * const { auth, user } = await api.login.apiKey(apiKey);
   */
  async apiKey(apiKey) {
    const self = this;
    try {
      Joi__default["default"].assert(apiKey, Joi__default["default"].string().required());

      const apiCall = self._client.post('/login/api', {apiKey});
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Login with user and password
   * @param {object} params Object with user and password
   * @param {string} params.username Username or email of the user
   * @param {string} params.password Password of the user
   * @param {string} params.orgname The organame of the user
   * @return {promise<object>} data
   * @return {object} data.auth true or false if we have the user authenticaited correctly
   * @return {object} data.user the logged user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   *
   * // Params of the instance
   * const params = {...}
   * const api = new API(params);
   * const params = {
   *   username: 'ana.silva@gmail.com',
   *   password: '123456'
   * };
   * const { auth, user } = await api.login.userPass(params);
   */
  async userPass(params) {
    const self = this;
    try {
      Joi__default["default"].assert(params.username, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.password, Joi__default["default"].string().required());
      const { orgname = '' } = params;
      let url;
      if(orgname !== '') {
        url = `/login/${orgname}`;
      } else {
        url = `/login`;
      }
      const apiCall = self._client.post(url, params);
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Logout user system manager
   * @param {string} session Session, token JWT
   * @return {promise<object>}} data
   * @return {boolean} data.success true|false
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   *
   * // Params of the instance
   * const params = {...}
   * const api = new API(params);
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { success } = await api.login.logout(session);
   */
  async logout(session) {
    const self = this;
    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.get('/logout', self._setHeader(session));
      const { response = 'NOT_OK' } = self._returnData(await apiCall);
      return response === 'OK';
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Logout the user from ALL its sessions (every token of the user stops working)
   * @param {string} session Session, token JWT
   * @return {promise<boolean>} true when the server dropped the sessions
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const success = await api.login.logoutAll(session);
   */
  async logoutAll(session) {
    const self = this;
    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.get('/logout/sessions', self._setHeader(session));
      const { response = 'NOT_OK' } = self._returnData(await apiCall);
      return response === 'OK';
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Recover the password
   * @param {string} username The username or email
   * @return {promise<object>}} data
   * @return {boolean} data.success true|false
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   *
   * // Params of the instance
   * const params = {...}
   * const api = new API(params);
   * const { success } = await api.login.recover('myusername');
   */
  async recover(username) {
    const self = this;

    try {
      Joi__default["default"].assert(username, Joi__default["default"].string().required());

      const url = `users/${username}/sendResetEmail`;
      const apiCall = self._client.get(url);
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * General Class for user, permission organization
 * @class
 */
class GeoLocation {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self._parent = options.parent;
    self._client = self._parent.dispatch.getClient();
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get geo location of the address
   * @param {!object} params - Params to get geo location
   * @param {!string} params.address - The address to get the location for
   * @param {!string} params.apiKey - The Organization API Key
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  address: 'Rua Sud Menucci, 615 - Vila Camilopolis, Santo André - SP',
   *  apiKey: '...',
   * };
   * await api.general.geo.location(params);
   */
  async location(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.address, Joi__default["default"].string().required(), 'The address to get the location for');
      Joi__default["default"].assert(params.apiKey, Joi__default["default"].string().required(), 'The Organization API Key');

      const {address, apiKey} = params;
      const query = `address=${address}&apiKey=${apiKey}`;

      const apiCall = self._client.get(`/location/geo?${query}`);
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class API request, user permission level
 */
class Users$1 {
  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @constructor
   * @param {object} options Params of the constructor
   * @param {object} options.parent This of the pararent
   */
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.geo = new GeoLocation(options);
  }
}

const Random = {
  S4: function () {
    return (((1 + Math.random()) * 0x10000) | 0).toString(16).substring(1);
  },
  guid: function (separator) {
    var separator = (___default["default"].isUndefined(separator) ? "" : separator);
    return (this.S4() + this.S4() + separator + this.S4() + separator + this.S4() + separator + this.S4() + separator + this.S4() + this.S4() + this.S4());
  },
  code: function () {
    return this.S4().toUpperCase() + '-' + this.S4().toUpperCase() + '-' + this.S4().toUpperCase();
  }
};

/** The S3 multipart method types of signedUrl (1.3.0). */
const MULTIPART_TYPES = ['multipart_init', 'multipart_part', 'multipart_complete', 'multipart_abort'];

/**
 * Class for documents, permission user
 * @class
 */

class Documents {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The query string of a search: the Site reads ix, is, dt, dd and bx as JSON strings, so an object or
   *   array value is sent as JSON; strings, numbers and booleans go as they are (an already-stringified value is unchanged)
   * @param {object} query The search query
   * @return {URLSearchParams}
   * @private
   */
  _searchQuery(query = {}) {
    const out = {};
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      out[key] = typeof value === 'object' ? JSON.stringify(value) : value;
    }
    return new URLSearchParams(out);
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
   * @description Create document with informed data
   * @param {object} params Object for add new document
   * @param {string} params.orgname Organization name
   * @param {string} params.areaId Doc area id (_id database)
   * @param {string} params.docId Document id (_id database)
   * @param {string} [params.documentDate=new\ Date()] Date of document
   * @param {string} params.filename File name
   * @param {string} params.type Mimetype of the document (image/png)
   * @param {string} params.name Doument name
   * @param {string} [params.content=''] Content of document
   * @param {string} [params.description=''] Description of document
   * @param {string} [params.category=''] Category of document
   * @param {array} [params.tags=[]] Tags of document
   * @param {string} params.docTypeId Document type id (_id database)
   * @param {boolean} [params.hasPhisicalStorage=false] Has Phisical Storage
   * @param {string} [params.boxId=''] Box ID
   * @param {string} [params.storageStatus=''] Storage status
   * @param {boolean} [params.ocrDocumentBackend=false] Ocr document backend
   * @param {number} params.bytes Size document in bytes
   * @param {object} [params.docAreaPermission={}] Permission to doc area
   * @param {object} [params.docTypeFieldsData={}] Fields data "extraField'
   * @param {string} params.signedUrl SIgned URL
   * @param {string} [params.urlType='S3'] URL type
   * @param {string} [params.addType='S3_SIGNED'] Add type
   * @return {{documentDate: *, docId: *, docAreaPermission: *, document: *, docTypeFieldsData: *, description: *, storageStatus: *, type: *, content: *, tags: *, addType: *, urlType: *, areaId: *, orgname: *, docTypeId: *, bytes: *, name: *, category: *, hasPhisicalStorage: *, signedUrl: *, ocrDocumentBackend: *, boxId: *}}
   * @private
   */
  _formatDocument(params) {
    try {
      const document = ___default["default"].get(params, 'document', '');
      const urlType = ___default["default"].isEmpty(document) ? '' : ___default["default"].get(params, 'urlType', 'S3');
      const addType = ___default["default"].isEmpty(document) ? '' : ___default["default"].get(params, 'addType', 'S3_SIGNED');
      return {
        orgname: ___default["default"].get(params, 'orgname'),
        areaId: ___default["default"].get(params, 'areaId'),
        docId: ___default["default"].get(params, 'docId', Random.code()),
        documentDate: ___default["default"].get(params, 'documentDate', Moment__default["default"]().format()),
        document,
        type: ___default["default"].get(params, 'type'),
        name: ___default["default"].get(params, 'name'),
        content: ___default["default"].get(params, 'content', ''),
        description: ___default["default"].get(params, 'description', ''),
        category: ___default["default"].get(params, 'category', ''),
        tags: ___default["default"].get(params, 'tags', []),
        docTypeId: ___default["default"].get(params, 'docTypeId'),
        hasPhisicalStorage: ___default["default"].get(params, 'hasPhisicalStorage', false),
        boxId: ___default["default"].get(params, 'boxId', ''),
        storageStatus: ___default["default"].get(params, 'storageStatus', ''),
        ocrDocumentBackend: ___default["default"].get(params, 'ocrDocumentBackend', false),
        bytes: ___default["default"].get(params, 'bytes'),
        docAreaPermission: ___default["default"].get(params, 'docAreaPermission', {}),
        docTypeFields: ___default["default"].get(params, 'docTypeFields', []), // {"extraId": userId},
        docTypeFieldsData: ___default["default"].get(params, 'docTypeFieldsData', {}), // {"extraId": userId},
        signedUrl: ___default["default"].get(params, 'signedUrl', ''),
        urlType,
        addType
      };
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Transform objtect query in query string
   * @param {object} searchQuery object wicth query
   * @return {string} Retutn string query
   * @private
   */
  _queryReducer(searchQuery) {
    return Object.keys(searchQuery).reduce((query, key, idx, sourceList) => {
      idx++;

      const data = key === 'ix'
        ? JSON.stringify(searchQuery[key])
        : searchQuery[key];

      const querySearch = sourceList.length === idx
        ? `${key}=${data}`
        : `${key}=${data}&`;

      query += querySearch;
      return query;
    }, '');
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create new document
   * @param {object} params Object for add new document
   * @param {string} params.orgname Organization name
   * @param {string} params.areaId Doc area id (_id database)
   * @param {string} params.docId Document id (_id database)
   * @param {string} [params.documentDate=new Date()] Date of document
   * @param {string} params.document The path to the file. If S3, the key to S3, gotten after getting a signed URL
   * @param {string} params.filename File name
   * @param {string} params.type Mimetype of the document (image/png)
   * @param {string} params.name Document name
   * @param {string} [params.content=''] Content of document
   * @param {string} [params.description=''] Description of document
   * @param {string} [params.category=''] Category of document
   * @param {array} [params.tags=[]] Tags of document
   * @param {string} params.docTypeId Document type id (_id database)
   * @param {boolean} [params.hasPhisicalStorage=false] Has Phisical Storage
   * @param {string} [params.boxId=''] Box ID
   * @param {string} [params.storageStatus=''] Storage status
   * @param {boolean} [params.ocrDocumentBackend=false] Ocr document backend
   * @param {number} params.bytes Size document in bytes
   * @param {object} [params.docAreaPermission={}] Permission to doc area
   * @param {object} [params.docTypeFieldsData={}] Fields data "extraField'
   * @param {string} params.signedUrl SIgned URL
   * @param {string} [params.urlType='S3'] URL type
   * @param {string} [params.addType='S3_SIGNED'] Add type
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgname: 'cloundbrasil',
   *  areaId: '5edf9f8ee896b817e45b8dac',
   *  docId: '5edf86fbe896b817e45b8da6',
   *  fileName: 'foto',
   *  type: 'image/png',
   *  name: 'Fotografia',
   *  docTypeId = '5edf9f8ee896b817e45b8dac',
   *  bytes: 12345,
   *  signedUrl: 'https://s3.amazonaws.com...'
   *  docTypeFieldsData: {extraUser: '12349f8ee896b817e45b8dac'},
   *  orgId: '5df7f19618430c89a41a19d2',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.add(params, session);
   */
  async add(params, session) {
    const self = this;
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required().error(new Error('orgId is required')));
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required().error(new Error('areaId is required')));
      Joi__default["default"].assert(params.orgname, Joi__default["default"].string().required().error(new Error('orgname is required')));
      Joi__default["default"].assert(params.docTypeId, Joi__default["default"].string().required().error(new Error('docTypeId is required')));
      Joi__default["default"].assert(session, Joi__default["default"].string().required().error(new Error('session is required')));

      // Get fields required, and set data default to create document
      const payloadToSend = self._formatDocument(params);

      Joi__default["default"].assert(payloadToSend.documentDate, Joi__default["default"].string().allow('').error(new Error('documentData is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.content, Joi__default["default"].string().allow('').error(new Error('content is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.description, Joi__default["default"].string().allow('').error(new Error('description is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.category, Joi__default["default"].string().allow('').error(new Error('catetory is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.tags, Joi__default["default"].array().error(new Error('tags is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.hasPhisicalStorage, Joi__default["default"].boolean().error(new Error('hasPhisicalStorage is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.boxId, Joi__default["default"].string().allow('').error(new Error('boxId is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.storageStatus, Joi__default["default"].string().allow('').error(new Error('storageStatus is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.ocrDocumentBackend, Joi__default["default"].boolean().error(new Error('ocrDocumentBackend is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.docAreaPermission, Joi__default["default"].object().allow({}).error(new Error('docAreaPermission is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.docTypeFieldsData, Joi__default["default"].object().allow({}).error(new Error('docTypeFieldsData is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.urlType, Joi__default["default"].string().allow('').error(new Error('urlType is required after formatting payload')));
      Joi__default["default"].assert(payloadToSend.addType, Joi__default["default"].string().allow('').error(new Error('addType is required after formatting payload')));

      const {areaId, orgId} = params;
      const apiCall = self._client
        .put(`/organizations/${orgId}/areas/${areaId}/documents`, payloadToSend, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Add multiple documents to a doc area under a doc type
   * @param {object} params Object for adding documents
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} params.userId User id (_id database)
   * @param {string} params.docAreaName The name of the doc area
   * @param {string} params.docTypeName The name of the doc type
   * @param {array<object>} params.docs Array of documents to add
   * @param {string} [params.docs.document=''] The url to the document on S3, an external URL or a base64 representation of the document
   * @param {string} [params.docs.type=''] The mime type of the document
   * @param {string} [params.docs.name=''] The name of the document
   * @param {string} [params.docs.content=''] The content of the document
   * @param {number} [params.docs.bytes=0] The bytes (in kb) of the document
   * @param {string} [params.docs.urlType=''] The urlType of the document
   * @param {string} [params.docs.description=''] The description of the document
   * @param {string} [params.docs.category=''] The category of the document
   * @param {array<string>} [params.docs.tags=[]] The tags of the document
   * @param {object} [params.docs.docTypeFieldsData={}] The data related to this document
   * @param {boolean} [params.docs.hasPhisicalStorage=false] The flag to define if the document has physical storage or not
   * @param {string} [params.docs.boxId=''] The boxId if we define the document has physical storage
   * @param {number} [params.docs.status] The document status
   * @param {string} [params.docs.storageStatus=''] The storageStatus if we define the document has physical storage
   * @param {string} session Session, token JWT
   * @return {Promise<object>} The result of the operation
   * @return {boolean} return.success True if the operation was successful
   * @return {array<object>} return.added Array of added documents
   * @return {array<object>} return.notAdded Array of documents that could not be added
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '5df7f19618430c89a41a19d2',
   *   userId: '5df7f19618430c89a41a19d3',
   *   docAreaName: 'My Doc Area',
   *   docTypeName: 'My Doc Type',
   *   docs: [
   *     {
   *       document: 'https://s3.amazonaws.com/...',
   *       type: 'application/pdf',
   *       name: 'Document 1',
   *       description: 'First document',
   *       category: 'Category 1',
   *       tags: ['tag1', 'tag2'],
   *       docTypeFieldsData: { extraField: 'value' },
   *       bytes: 12345
   *     }
   *   ]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.document.addDocuments(params, session);
   */
  async addDocuments(params, session) {
    const self = this;
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required().error(new Error('orgId is required')));
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required().error(new Error('userId is required')));
      Joi__default["default"].assert(params.docAreaName, Joi__default["default"].string().required().error(new Error('docAreaName is required')));
      Joi__default["default"].assert(params.docTypeName, Joi__default["default"].string().required().error(new Error('docTypeName is required')));
      Joi__default["default"].assert(params.docs, Joi__default["default"].array().required().error(new Error('docs is required')));
      Joi__default["default"].assert(session, Joi__default["default"].string().required().error(new Error('session is required')));

      const apiCall = self._client
        .put('/organizations/documents', params, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates a document
   * @param {string} id Document _id
   * @param {object} params Object for document payload to update. It has to be the FULL document data, that you can get with findById
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { ... };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.findByIdAndUpdate('5edf9f8ee896b817e45b8dad', params, session);
   */
  async findByIdAndUpdate(id, params, session) {
    const self = this;
    try {
      Joi__default["default"].assert(params._id, Joi__default["default"].string().required().error(new Error('_id is required')));
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(session, Joi__default["default"].string().required().error(new Error('session is required')));
      const {areaId, orgId} = params;
      const apiCall = self._client
          .put(`/organizations/${orgId}/areas/${areaId}/documents/${id}`, params, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates a document
   * @param {array<string>} ids array of document _id
   * @param {object} params Object for document payload to update. It has the orgId and areaId (required) and the fields to update.
   *  Partial updates accepted, such as docTypeFieldsData.extraFieldName
   * @param {string} params.orgId The orgId of the organization
   * @param {string} params.areaId The areaId to update in batch
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { orgId: '5edf9f8ee896b817e45b8da7', areaId: '5edf9f8ee896b817e45b8da8', 'docTypeFieldsData.extraName': 'New name' };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.findByIdsAndUpdate(['5edf9f8ee896b817e45b8dad'], params, session);
   */
  async findByIdsAndUpdate(ids, params, session) {
    const self = this;
    try {
      Joi__default["default"].assert(ids, Joi__default["default"].array().required().error(new Error('ids is required')));
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required().error(new Error('orgId is required')));
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required().error(new Error('areaId is required')));
      Joi__default["default"].assert(session, Joi__default["default"].string().required().error(new Error('session is required')));
      const { areaId, orgId } = params;
      delete params.areaId;
      delete params.orgId;
      const apiCall = self._client
          .put(`/organizations/${orgId}/areas/${areaId}/documents/batch`, { ids, data: params }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates a document.
   *  IMPORTANT: if your document has a content, it will NOT bring the content.
   * @param {string} id Document _id
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.findById('5edf9f8ee896b817e45b8dad', session);
   */
  async findById(params, session) {
    const self = this;
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required().error(new Error('id is required')));
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required().error(new Error('orgId is required')));
      Joi__default["default"].assert(session, Joi__default["default"].string().required().error(new Error('session is required')));
      const {id, orgId} = params;
      const apiCall = self._client
          .get(`/organizations/${orgId}/documents/${id}/data/DOC`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @param {object} params Object with params
   * @param {string} params.index Field to search
   * @param {string} params.txtToSearch Text to search
   * @param {string} [params.compare=*] Filter to search (=, ~, *, =*, *=, *?)
   * @param {string} params.docId Document id for serach
   * @param {string} params.docAreaId Doc area id
   * @param {string} params.tag Tag of the document
   * @param {string} [params.projection=""] Projection to return fields
   * @param {string} [params.sort="Mais+recentes"] Sort data
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} params.pagination Set pagination
   * @param {number} [params.pagination.page=1] Page
   * @param {number} [params.pagination.perPage=100] perPage Itens per page
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  index: 'extraCity',
   *  txtToSearch: 'São',
   *  docId: '5df7f19618430c89a41a19d2',
   *  docAreaId: '5edd11c46b6ce9729c2c297c',
   *  tag: 'Nome da cidade',
   *  orgId: '1234d01dc4af3941d42f8c5c'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.findByIdAndRemove(params, session);
   */
  async find(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.index, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.txtToSearch, Joi__default["default"].string().allow(null));
      Joi__default["default"].assert(params.compare, Joi__default["default"].string().allow(null));
      Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.docAreaId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.tag, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.projection, Joi__default["default"].string());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.sort, Joi__default["default"].string());

      if (___default["default"].hasIn(params, 'pagination')) {
        Joi__default["default"].assert(params.pagination, Joi__default["default"].object());
        Joi__default["default"].assert(params.pagination.page, Joi__default["default"].number());
        Joi__default["default"].assert(params.pagination.perPage, Joi__default["default"].number());
      }

      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const orgId = ___default["default"].get(params, 'orgId');
      const index = ___default["default"].get(params, 'index');
      const txtToSearch = ___default["default"].get(params, 'txtToSearch', null);
      const compare = ___default["default"].get(params, 'compare', '*');
      const tag = ___default["default"].get(params, 'tag');
      const defaultSearch = {
        p: 100,             // Per page
        i: 1,               // Initial page
        s: 'Mais+recentes', // Sort to search
        ai: '',             // Doc Area Id lists emprego_net
        di: '',             // Document Type Id
        m: 'w',             // Default
        pj: ''              // Projection
      };

      // Mount query to search autocomplete
      defaultSearch.p = ___default["default"].get(params, 'pagination.perPage', 100);
      defaultSearch.i = ___default["default"].get(params, 'pagination.page', 1);
      defaultSearch.s = ___default["default"].get(params, 'sort', 'Mais+recentes');
      defaultSearch.ai = ___default["default"].get(params, 'docAreaId');
      defaultSearch.di = ___default["default"].get(params, 'docId');
      defaultSearch.pj = `_id,${___default["default"].get(params, 'projection', '')}`;

      if (!___default["default"].isNull(txtToSearch)) {
        defaultSearch.ix = {ix: [[index, txtToSearch, compare, 'string', tag]]};
      }

      const query = self._queryReducer(defaultSearch);
      const apiCall = self._client.get(`/organizations/${orgId}/documents/search?${query}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove document by id
   * @param {object} params Params to remove document
   * @param {string} params.docId Document Id (_id database)
   * @param {string} params.orgId Organizarion id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} data The returned data
   * @return {number} data.removed The quantity of removed documents
   * @return {array<object>} data.errors Array of errors
   * @return {string} data.errors.id Id of the document that had an error
   * @return {string} data.errors.code Error code
   * @return {string} data.errors.message Error message
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  docId: '5dadd01dc4af3941d42f8c5c',
   *  orgId '5df7f19618430c89a41a19d2',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.findByIdAndRemove(params, session);
   */
  async findByIdAndRemove(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {docId, orgId} = params;
      const payloadToSend = {documents: [{_id: docId}]};
      const apiCall = self._client.post(`/organizations/${orgId}/documents/remove`, payloadToSend, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove documents
   * @param {object} params Params to remove document
   * @param {array<string>} params.documents An array ids of documents (_id database)
   * @param {array<string>} params.documents._id The document id (_id database)
   * @param {string} params.orgId Organizarion id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} data The returned data
   * @return {number} data.removed The quantity of removed documents
   * @return {array<object>} data.errors Array of errors
   * @return {string} data.errors.id Id of the document that had an error
   * @return {string} data.errors.code Error code
   * @return {string} data.errors.message Error message
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  documents: [{ _id: '5dadd01dc4af3941d42f8c5c' }],
   *  orgId: '5df7f19618430c89a41a19d2',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.document.findByIdsAndRemove(params, session);
   */
  async findByIdsAndRemove(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.documents, Joi__default["default"].array().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {documents, orgId} = params;
      const payloadToSend = { documents };
      const apiCall = self._client.post(`/organizations/${orgId}/documents/remove`, payloadToSend, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Request signed url url to put or get
   * @param {object} params Params to request signed url
   * @param {string} params.methodType Method type HTTP get or put
   * @param {string} params.docId Document id
   * @param {string} params.fileName File name
   * @param {string} params.docAreaId docAreaId of the document
   * @param {string} params.type mimeType image/png image/jpg others
   * @param {string} params.document Name document to request if method type is get
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} doc Returned document data with the signed url
   * @return {string} doc.docId Document id
   * @return {string} doc.name The name of the document, which is the fileName
   * @return {string} doc.areaId docAreaId of the document
   * @return {string} doc.type the document mimi type
   * @return {string} doc.signedUrl the signed URL to upload
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  methodType: 'put',
   *  docId: '5dadd01dc4af3941d42f8c5c',
   *  docAreaId: '5df7f19618430c89a41a19d2',
   *  fileName: 'Foto',
   *  type: 'image/png'
   *  orgId: '5df7f19618430c89a41a19f8'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * // each doc: { docId, name, areaId, type, signedUrl }
   * const { docs } = await api.user.document.signedUrl(params, session);
   *
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  methodType: 'get',
   *  document: 'pinkandthebrain/5df7f19618430c89a41a19d2/5dadd01dc4af3941d42f8c5c/9dadd01dc4af3941d42f6dd4.pdf',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const base64Data = await api.user.document.signedUrl(params, session);
   */
  async signedUrl(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.methodType, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {methodType} = params;

      if (MULTIPART_TYPES.includes(methodType)) {
        return await self._signedUrlMultipart(params, session);
      }

      if (methodType === 'put') {
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.docAreaId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.fileName, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.type, Joi__default["default"].string().required());
      } else {
        Joi__default["default"].assert(params.document, Joi__default["default"].string().required());
      }

      const {orgId} = params;
      let payloadToSend;

      if (params.methodType === 'put') {
        const {docId, fileName: name, docAreaId: areaId, type} = params;
        payloadToSend = {docs: [{docId, name, areaId, type}]};
      } else {
        const {document} = params;
        payloadToSend = {docs: [{document}]};
      }

      const apiCall = self._client
        .post(`/organizations/${orgId}/documents/getDocumentSignedUrl/${methodType}`, payloadToSend, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * S3 MULTIPART (1.3.0): the four steps of a large upload, answered by the Site's
   * getDocumentSignedUrl/{type} route. Scarface's DirectUploadService sends files over 10 MB this way.
   *
   *   multipart_init      { docId, docAreaId, fileName, type }      → { uploadId, filename, s3Key, docId, areaId, ... }
   *   multipart_part      { uploadId, partNumber (1..10000), s3Key } → { signedUrl, ... }
   *   multipart_complete  { uploadId, s3Key, parts:[{PartNumber, ETag}] } → { location, ... }
   *   multipart_abort     { uploadId, s3Key }                        → { aborted: true, ... }
   *
   * The Site answers { docs:[doc] }; this returns that one doc, flat. A doc carrying `error` throws it.
   * @private
   */
  async _signedUrlMultipart(params, session) {
    const self = this;
    const {methodType, orgId} = params;
    let doc;

    if (methodType === 'multipart_init') {
      Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.docAreaId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.fileName, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required());
      doc = {name: params.fileName, type: params.type, areaId: params.docAreaId};
    } else {
      Joi__default["default"].assert(params.uploadId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.s3Key, Joi__default["default"].string().required());
      doc = {filename: params.s3Key, uploadId: params.uploadId};
      if (methodType === 'multipart_part') {
        Joi__default["default"].assert(params.partNumber, Joi__default["default"].number().integer().min(1).max(10000).required());
        doc.partNumber = params.partNumber;
      } else if (methodType === 'multipart_complete') {
        Joi__default["default"].assert(params.parts, Joi__default["default"].array().min(1).items(Joi__default["default"].object({
          PartNumber: Joi__default["default"].number().integer().min(1).max(10000).required(),
          ETag: Joi__default["default"].string().required()
        }).unknown(true)).required());
        doc.parts = params.parts.map(({PartNumber, ETag}) => ({PartNumber, ETag}));
      }
    }

    const apiCall = self._client
      .post(`/organizations/${orgId}/documents/getDocumentSignedUrl/${methodType}`, {docs: [doc]}, self._setHeader(session));
    const data = self._returnData(await apiCall);
    const answer = ___default["default"].get(data, 'docs[0]');
    if (!answer) throw new Error(`${methodType}: the Site answered no document`);
    if (answer.error) throw new Error(answer.error);
    if (methodType === 'multipart_init') {
      return {...answer, s3Key: answer.filename, docId: params.docId, areaId: params.docAreaId};
    }
    return {...answer};
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Request signed url url to put or get
   * @param {object} params Params to request signed url
   * @param {array} params.docs the list of documents to get the signed urls
   * @param {string} params.docs.docId Document id
   * @param {string} params.docs.name File name
   * @param {string} params.docs.areaId docAreaId of the document
   * @param {string} params.docs.type mimeType image/png image/jpg others
   * @param {string} params.docs.document Name document to request if method type is get
   * @param {string} params.methodType Method type HTTP get or put
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} doc Returned document data with the signed url
   * @return {string} doc.docId Document id
   * @return {string} doc.name The name of the document, which is the fileName
   * @return {string} doc.areaId docAreaId of the document
   * @return {string} doc.type the document mimi type
   * @return {string} doc.signedUrl the signed URL to upload
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  methodType: 'put',
   *  orgId: '5df7f19618430c89a41a19f8'
   *  docs: [
   *      {
   *        docId: '5dadd01dc4af3941d42f8c5c',
   *        areaId: '5df7f19618430c89a41a19d2',
   *        name: 'Foto.png',
   *        type: 'image/png'
   *      }
   *  ]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * // each doc: { docId, name, areaId, type, signedUrl }
   * const { docs } = await api.user.document.signedUrls(params, session);
   *
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  methodType: 'get',
   *  docs: [
   *      { document: 'pinkandthebrain/5df7f19618430c89a41a19d2/5dadd01dc4af3941d42f8c5c/9dadd01dc4af3941d42f6dd4.pdf' }
   *  ],
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const base64Data = await api.user.document.signedUrls(params, session);
   */
  async signedUrls(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.docs, Joi__default["default"].array().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {orgId, methodType = 'put', docs = []} = params;
      const apiCall = self._client
          .post(`/organizations/${orgId}/documents/getDocumentSignedUrl/${methodType}`, { docs }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * Uploads the file
   * @param {object} params Params to upload document
   * @param {buffer} params.content The content of the file (Buffer)
   * @param {string} params.signedUrl The signed URL
   * @param {string} params.type The file mime type
   * @param {string} params.onUploadProgress A callback for the upload progress. It will return a progressEvent.
   * @return {Promise<boolean>} True if success
   *
   * @public
   * @async
   * @example
   *
   * const FS = require('fs');
   * const Path = require('path');
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  content: FS.readFileSync(Path.join(__dirname, '.mypdf.pdf')),
   *  signedUrl: 'https://signedurl.com/token...',
   *  type: 'application/pdf'
   * };
   * const retData = await api.user.document.uploadSignedDocument(params);
   *
   * onUploadProgress return the progressEvent
   *  - lengthComputable: A Boolean that indicates whether or not the total number of bytes is known.
   *  - loaded: The number of bytes of the file that have been uploaded.
   *  - total: The total number of bytes in the file.
   */
  async uploadSignedDocument(params= {}) {
    const { content, signedUrl, type } = params;
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.content, Joi__default["default"].required());
    Joi__default["default"].assert(params.signedUrl, Joi__default["default"].string().required());
    Joi__default["default"].assert(params.type, Joi__default["default"].string().required());

    const self = this;
    const reqOpts = {
      headers: {
        'Content-Type': type
      },
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      withCredentials: false
    };

    const onUploadProgress = params.onUploadProgress;

    if(onUploadProgress) {
      reqOpts.onUploadProgress = onUploadProgress;
    }

    const apiCall = self._client
        .put(signedUrl, content, reqOpts);
    self._returnData(await apiCall);
    return true;
  }

  /**
   * Uploads the file
   * @param {object} params Params to upload document S3
   * @param {buffer} params.data The data of the file
   * @param {string} params.areaId The docAreaId
   * @param {string} params.orgId The orgId
   * @param {string} params.onUploadProgress A callback for the upload progress. It will return a progressEvent.
   * @return {Promise<boolean>} True if success
   *
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  data: {},
   *  areaId: '5dadd01dc4af3941d42f8c5c',
   *  orgId: '5dadd01dc4af3941d42f8c5c'
   * };
   * const retData = await api.user.document.uploadDocumentS3(params);
   *
   * onUploadProgress return the progressEvent
   *  - lengthComputable: A Boolean that indicates whether or not the total number of bytes is known.
   *  - loaded: The number of bytes of the file that have been uploaded.
   *  - total: The total number of bytes in the file.
   */
  async uploadDocumentS3(params= {}) {
    const { data, areaId, orgId } = params;
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.data, Joi__default["default"].required());
    Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required());
    Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());

    const self = this;
    const reqOpts = {
      headers: {
        'Content-Type': data.type
      },
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    };

    const onUploadProgress = params.onUploadProgress;

    if(onUploadProgress) {
      reqOpts.onUploadProgress = onUploadProgress;
    }

    const apiCall = self._client
        .put(`/organizations/${orgId}/areas/${areaId}/documents`, data, reqOpts);
    self._returnData(await apiCall);
    return true;
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * Checks if a document can be added and it does not repeat its primary key
   * @param params
   * @param params.orgId {string} the organization id
   * @param params.docTypeId {string} the id of the doc type
   * @param params.docs {array<object>} an array of documents
   * @param params.docs.id {string} an unique id representing the document
   * @param params.docs.docTypeFields {object} thje docTypeFields of the document
   * @param params.docs.docTypeFieldsData {object} thje docTypeFieldsData of the document
   * @param session
   * @return {Promise<array>} Return the array of the documents that are repeated. If not document is repeaded, then if returns an empty array.
   * @return id {array<string>} the id of the repeated document
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const docTypeFields = [...];   // the doc type fields array
   * const docTypeFieldsData = {...};   // the data of this fields
   * const params - {
   *  docs: [{ id: '5dadd01dc4af3941d42f8c5c', docTypeFields, docTypeFieldsData }],
   *  orgId: '5df7f19618430c89a41a19d2',
   *  docTypeId: '5df7f19618430c89a41a19d5',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retDocs = await api.user.document.checkPrimaryKeys(params, session);
   *
   */
  async checkPrimaryKeys(params, session) {
    Joi__default["default"].assert(params, Joi__default["default"].object().required().label('params'));
    Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required().label('orgId'));
    Joi__default["default"].assert(params.docTypeId, Joi__default["default"].string().required().label('docTypeId'));
    Joi__default["default"].assert(params.docs, Joi__default["default"].array().required().label('docs'));
    Joi__default["default"].assert(session, Joi__default["default"].string().required().label('session'));

    const { docs = [], orgId = '',  docTypeId = '' } = params;

    if(docs.length === 0) return;

    try {
      const self = this;
      const payloadToSend = {
        docs,
        docTypeId
      };
      const apiCall = self._client.post(`/organizations/${orgId}/documents/can/add`, payloadToSend, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to search documents for
   * @param {object} params Params to search the documents
   * @param {object} params.query Search documents query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the search
   * @returns {number} count the count of items searched
   * @returns {array<object>} items the items returned from search
   * @returns {number} took the number of documents taken
   * @returns {number} totalCount the total count of all documents
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {p: 20, i: 1, s: 'Mais recentes', as: '', m: 'w', ai: '57e6a3bd6be6b45210833fae'},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.document.searchDocuments(params, session);
   */
  async searchDocuments(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to search the documents');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search documents');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const searchParams = self._searchQuery(query);
      const queryString = searchParams.toString();
      const apiCall = self._client.get(`/organizations/${orgId}/documents/search?${queryString}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The text content of a document (what the OCR or the upload wrote), read with the session
   *   (the organization's ECM permission); the organization is the session's
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (_id database) (required)
   * @param {string} params.id Document id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the content ({} when the document has none)
   * @public
   * @async
   * @example
   *
   * const content = await api.user.document.getContent({ orgId, id: docId }, session);
   */
  async getContent(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Document id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.get(`/organizations/${orgId}/documents/${id}/content`, self._setHeader(session));
      const retData = self._returnData(await apiCall);
      if (retData && retData.success === false) throw new Error(___default["default"].get(retData, 'error.message', 'content not read'));
      return ___default["default"].get(retData, 'content', {});
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Count the documents of a search by the values of up to 5 fields (Atlas Search facets): the
   * search's own query and permissions (the same parameters as searchDocuments), counted by the search index
   * alone - one call instead of paging every document.
   * @param {object} params Params of the counts
   * @param {object} params.query The search query (ain, din, ix, ... as searchDocuments) plus:
   * @param {string} params.query.ff Comma list of doc-type fields to count by (text fields; at most 5)
   * @param {number} [params.query.nb=1000] Values per field (1..1000)
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise<object>} { count, facets: { <field>: [{ value, count }] } } - count: the documents the
   * search matches; each field's values most first
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: { ain: 'Documents', din: 'Invoices', ff: 'extraClientName', ix: JSON.stringify({ ix: [['extraStatus', 'VALIDATING', '=', 'string']] }) },
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const { count, facets } = await api.user.document.searchDocumentsFacets(params, session);
   */
  async searchDocumentsFacets(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params of the document counts');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query of the document counts');
      Joi__default["default"].assert(params.query.ff, Joi__default["default"].string().required(), 'The fields to count by (ff)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const queryString = self._searchQuery(query).toString();
      const apiCall = self._client.get(`/organizations/${orgId}/documents/search/facets?${queryString}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to export excel for all pages
   * @param {object} params Params to export excel for all pages
   * @param {object} params.query Export excel for all pages query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the export excel for all pages
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {p: 20, i: 1, s: 'Mais recentes', as: '', m: 'w', ai: '57e6a3bd6be6b45210833fae'},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.document.exportExcelForAllPages(params, session);
   */
  async exportExcelForAllPages(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to export excel for all pages');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the export excel for all pages');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const searchParams = self._searchQuery(query);
      const queryString = searchParams.toString();
      const apiCall = self._client.get(`/organizations/${orgId}/documents/export/excel?${queryString}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to export Wms Excel for all pages
   * @param {object} params Params to export Wms Excel for all pages
   * @param {object} params.query export Wms Excel for all pages query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the export Wms Excel for all pages
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {p: 20, i: 1, s: 'Mais recentes', as: '', m: 'w', ai: '57e6a3bd6be6b45210833fae'},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.document.exportWmsExcelForAllPages(params, session);
   */
    async exportWmsExcelForAllPages(params, session) {
      const self = this;

      try {
        Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to export Wms Excel for all pages');
        Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the export Wms Excel for all pages');
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
        Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

        const {query, orgId} = params;
        const searchParams = self._searchQuery(query);
        const queryString = searchParams.toString();
        const apiCall = self._client.get(`/organizations/${orgId}/documents/wms/export/excel?${queryString}`, self._setHeader(session));

        return self._returnData(await apiCall);
      } catch (ex) {
        throw ex;
      }
    }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to perform download complete for all pages
   * @param {object} params Params to perform download complete for all pages
   * @param {object} params.data data to be send to download
   * @param {object} params.query perform download complete for all pages query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the perform download complete for all pages
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {p: 20, i: 1, s: 'Mais recentes', as: '', m: 'w', ai: '57e6a3bd6be6b45210833fae'},
   *  orgId: '55e4a3bd6be6b45210833fae',
   *  data: {
   *    destAws = {
            destAwsKey: '',
            destAwsSecret: '',
            destAwsBucket: '',
            destAwsRegion: ''
        },
        maxFileSize: ''
   *  }
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.document.performDownloadComplete(params, session);
   */
  async performDownloadComplete(params, session) {
    const self = this;

    Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to perform download complete for all pages');
    Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'The data for the perform download complete for all pages');
    Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the perform download complete for all pages');
    Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
    Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

    try {
      const {query, orgId, data} = params;
      const searchParams = self._searchQuery(query);
      const queryString = searchParams.toString();

      const apiCall = self._client.post(`/organizations/${orgId}/documents/download/attachments?${queryString}`, data, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to search documents direct on MongoDB (use carefully and only in cases you need to access direct data
   * @param {object} params Params to search the documents
   * @param {object} params.query Search documents query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the search
   * @returns {number} count the count of items searched
   * @returns {array<object>} items the items returned from search
   * @returns {number} took the number of documents taken
   * @returns {number} totalCount the total count of all documents
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {p: 20, i: 1, s: 'Mais recentes', as: '', m: 'w', ai: '57e6a3bd6be6b45210833fae'},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.document.searchDocumentsDirect(params, session);
   */
  async searchDocumentsDirect(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to search the documents');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search documents');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const searchParams = self._searchQuery(query);
      const queryString = searchParams.toString();
      const apiCall = self._client.get(`/organizations/${orgId}/documents/search/direct?${queryString}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for organizations, permission user
 * @class
 */
class Organization$1 {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
      Joi__default["default"].assert(orgId, Joi__default["default"].string().required(), 'orgId ID of the organization to find (_id database_');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');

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
      Joi__default["default"].assert(orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(id, Joi__default["default"].string().required(), 'List id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(idCard, Joi__default["default"].string().required(), 'Check if id card exist');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.avatar, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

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
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to call fectch (URL internal)');
      Joi__default["default"].assert(params.url, Joi__default["default"].string().required(), 'URL to call');
      Joi__default["default"].assert(params.method, Joi__default["default"].string(), 'Fetch Method');
      Joi__default["default"].assert(params.payload, Joi__default["default"].object(), 'Payload to send system manager');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session to call');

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

      return await self._returnData(await Axios__default["default"](options));

    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for process, permission user
 * @class
 */
class Process {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Set header for a bigger payload
   * @param {string} session Session, token JWT
   * @return {object} header with new session
   * @private
   */
  _setMaxContentHeader(session) {
    return {
      headers: {
        authorization: session
      },
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Start process
   * @param {object} params Params to start process
   * @param {string} params.orgProcessId The organization process id (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {object} [params.payload={}] Start process with data
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgProcessId: '5dadd01dc4af3941d42f8c5c',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   payload: {}
   * }
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.process.start(params, session);
   */
  async start(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgProcessId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.payload, Joi__default["default"].object());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {orgProcessId, orgId, payload = {}} = params;
      const apiCall = self._client.put(`/organizations/${orgId}/process/${orgProcessId}`, payload, self._setMaxContentHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get process properties of process
   * @param {object} params Params to get process properties
   * @param {string} params.processId Process id (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   processId: '5dadd01dc4af3941d42f8c5c',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   * }
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.process.getProcessProperties(params, session);
   */
  async getProcessProperties(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {processId, orgId} = params;
      const apiCall = self._client.get(`/organizations/${orgId}/process/${processId}/properties`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the search info of a organization process
   * @param {object} params Params to get search info
   * @param {string} params.orgProcessId The id of an organization process (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {string} session Session, token JWT
   * @return {Promise} the search info result
   * @return {string} name the name of the organization process
   * @return {object} processIndexFields the list of fields to index
   * @return {object} processParticipantsGroup the permissions in this organization process
   * @return {object} stepsProperties the organization process steps properties
   * @return {string} _id the same organization id
   * @
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgProcessId: '5dadd01dc4af3941d42f8c67',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   * }
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearchInfo = await api.user.process.getOrgProcessSearchInfo(params, session);
   */
  async getOrgProcessSearchInfo(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgProcessId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {orgProcessId, orgId} = params;
      const apiCall = self._client.get(`/organizations/${orgId}/orgprocess/${orgProcessId}/search/info`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to search processes
   * @param {object} params Params to search processes
   * @param {object} params.query Search process query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the search
   * @returns {number} count the count of items searched
   * @returns {array<object>} items the items returned from search
   * @returns {number} page the page of the search (on pagination), zero indexed
   * @returns {number} perPage how many items per page
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {"orgProcessId": {"value":"62c2d1cdfb5455c195d1baa1","oper":"=","type":"string"},"s":[{"historyBegin":{"order":"desc"}}],"i":1,"p":20},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.process.find(params, session);
   */
  async find(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to search processes');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const queryString = JSON.stringify(query);
      const apiCall = self._client
        .post(`/organizations/${orgId}/process/advsearch?query=${queryString}`, {}, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to remove process
   * @param {object} params Params to remove process
   * @param {object} params.orgId Organization id (_id database)
   * @param {object} params.processId Process id (_id database)
   * @param {string} session Session, token JWT
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '55e4a3bd6be6b45210833fae',
   *  processId: '55e4a3bd6be6b45210833fae'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.process.remove(params, session);
   */
  async remove(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to remove the process');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {processId, orgId} = params;

      const apiCall = self._client.delete(`/organizations/${orgId}/process/${processId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Method to export status data
  * @param {object} params Params to export status data
  * @param {object} params.query Search process query
  * @param {object} params.orgId Organization id (_id database)
  * @param {string} session Session, token JWT
  * @public
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *  query: {"orgProcessId": {"value":"62c2d1cdfb5455c195d1baa1","oper":"=","type":"string"},"s":[{"historyBegin":{"order":"desc"}}],"i":1,"p":20},
  *  orgId: '55e4a3bd6be6b45210833fae',
  * };
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * const retSearch = await api.user.process.exportStatusData(params, session);
  */
  async exportStatusData(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to export status data');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const queryString = JSON.stringify(query);
      const apiCall = self._client
        .get(`/organizations/${orgId}/process/export/status/data?query=${queryString}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Method to export process data
  * @param {object} params Params to export process data
  * @param {object} params.query Search process query
  * @param {object} params.orgId Organization id (_id database)
  * @param {string} session Session, token JWT
  * @public
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *  query: {"orgProcessId": {"value":"62c2d1cdfb5455c195d1baa1","oper":"=","type":"string"},"s":[{"historyBegin":{"order":"desc"}}],"i":1,"p":20},
  *  orgId: '55e4a3bd6be6b45210833fae',
  * };
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * const retSearch = await api.user.process.exportProcessData(params, session);
  */
  async exportProcessData(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to export process data');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const queryString = JSON.stringify(query);
      const apiCall = self._client
        .get(`/organizations/${orgId}/process/export/collect/data?query=${queryString}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Method to get Process Docs
  * @param {object} params Params to get process docs
  * @param {string} params.orgProcessId Organization Process Id
  * @param {string} params.processId Process Id
  * @param {string} params.orgId Organization id (_id database)
  * @param {string} session Session, token JWT
  * @returns {promise} returned data from the get process docs
  * @returns {array<object>} Docs returned from process
  * @public
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *  orgProcessId: '55e4a3bd6be6b45210833fae',
  *  processId: '55e4a3bd6be6b45210833fae',
  *  orgId: '55e4a3bd6be6b45210833fae',
  * };
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * const retSearch = await api.user.process.processDocs(params, session);
  */
  async processDocs(params, session) {
  const self = this;

  try {
    Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get process docs');
    Joi__default["default"].assert(params.orgProcessId, Joi__default["default"].string().required(), 'Organization Process Id');
    Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process Id');
    Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
    Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

    const {orgProcessId, processId, orgId} = params;
    const apiCall = self._client.get(`/organizations/${orgId}/orgprocess/${orgProcessId}/process/${processId}/documents`, self._setHeader(session));
    return self._returnData(await apiCall);
  } catch (ex) {
    throw ex;
  }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Method to download the process documents
  * @param {object} params Params to download the process documents
  * @param {string} params.orgId Organization id (_id database)
  * @param {string} params.type Document Type
  * @param {array} params.docIds Documents Ids
  * @param {string} params.footer Documents Footer
  * @param {string} session Session, token JWT
  * @returns {promise} returned data from the search
  * @public
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *  orgId: '55e4a3bd6be6b45210833fae',
  *  type: 'Docs',
  *  docIds: ['55e4a3bd6be6b45210833fae'],
  *  footer: 'Documento - {page} de {pages}'
  * };
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * const result = await api.user.process.downloadDocs(params, session);
  */
  async downloadDocs(params, session) {
  const self = this;

  try {
    Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to download the process documents');
    Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
    Joi__default["default"].assert(params.type, Joi__default["default"].string().required(), 'Document Type');
    Joi__default["default"].assert(params.docIds, Joi__default["default"].array().required(), 'Document Ids');
    Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

    const {orgId, type, docIds, footer} = params;
    const data = {
      docIds
    };

    if (footer) {
      data.footer = footer;
    }

    const apiCall = self._client
      .post(`/organizations/${orgId}/documents/download/${type}`, data, self._setHeader(session));

    return self._returnData(await apiCall);
  } catch (ex) {
    throw ex;
  }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Get DocType properties of process
  * @param {object} params Params to get document DocType
  * @param {string} params.docTypeId Document DocTypeId id (_id database);
  * @param {string} params.orgId Organization id (_id database);
  * @param {string} session Session, token JWT
  * @return {Promise}
  * @public
  * @async
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *   docTypeId: '5dadd01dc4af3941d42f8c5c',
  *   orgId: '5edd11c46b6ce9729c2c297c',
  * }
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * await api.user.process.getOrgDocTypes(params, session);
  */
  async getOrgDocTypes(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.docTypeId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {docTypeId, orgId} = params;
      const apiCall = self._client.get(`/organizations/${orgId}/doctype/${docTypeId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Get Org Groups
  * @param {object} params Params to get Org Groups
  * @param {string} params.orgId Organization id (_id database);
  * @param {string} session Session, token JWT
  * @return {Promise}
  * @public
  * @async
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *   orgId: '5edd11c46b6ce9729c2c297c',
  * }
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * await api.user.process.getOrgGroups(params, session);
  */
  async getOrgGroups(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {orgId} = params;
      const apiCall = self._client.get(`/organizations/${orgId}/groups`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Get Org Users
  * @param {object} params Params to get Org Users
  * @param {string} params.orgId Organization id (_id database);
  * @param {array} params.userIds UserIds
  * @param {string} session Session, token JWT
  * @return {Promise}
  * @public
  * @async
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *   orgId: '5edd11c46b6ce9729c2c297c',
  *   userIds: []
  * }
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * await api.user.process.getOrgUsers(params, session);
  */
  async getOrgUsers(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.userIds, Joi__default["default"].array().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {orgId, userIds} = params;
      let queryString = '';
              if(!___default["default"].isEmpty(userIds)) {
                  queryString = `?userIds=${JSON.stringify(userIds)}&{"sort":{"name":1}}`;
              }
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgusers${queryString}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
  * @author Myndware <augusto.pissarra@myndware.com>
  * @description Get step history of a process flow
  * @param {object} params Params to get step history
  * @param {string} params.orgId Organization id (_id database);
  * @param {string} params.processId Process id (_id database);
  * @param {string} params.flowId Flow id;
  * @param {string} session Session, token JWT
  * @return {Promise<Array>} Array of step history entries
  * @public
  * @async
  * @example
  *
  * const API = require('@docbrasil/api-systemmanager');
  * const api = new API();
  * const params = {
  *   orgId: '5edd11c46b6ce9729c2c297c',
  *   processId: '5dadd01dc4af3941d42f8c5c',
  *   flowId: 'Task_18v1xx7'
  * }
  * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
  * const stepHistory = await api.user.process.getStepHistory(params, session);
  */
  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Restart a finished process from a specific flow step. Resets the process completion state
   * and triggers re-execution from the specified flow name.
   * @param {object} params Params to restart the process
   * @param {string} params.processId Process id (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {string} params.flowName The flow name of the step to restart from;
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { response: 'OK' } on success
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   processId: '5dadd01dc4af3941d42f8c5c',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   flowName: 'Task_1'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.process.restart(params, session);
   */
  async restart(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to restart the process');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name of the step');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {processId, orgId, flowName} = params;
      const apiCall = self._client.put(`/organizations/${orgId}/process/${processId}/restart/${flowName}`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Re-execute a specific flow step in a running process. Unlike restart, this does not
   * reset the process completion state. Task creation is deferred to the BPMN engine via RabbitMQ.
   * @param {object} params Params to re-execute the process step
   * @param {string} params.processId Process id (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {string} params.flowName The flow name of the step to re-execute;
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { response: 'OK' } on success
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   processId: '5dadd01dc4af3941d42f8c5c',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   flowName: 'Task_1'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.process.reexecute(params, session);
   */
  async reexecute(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to re-execute the process step');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name of the step');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {processId, orgId, flowName} = params;
      const apiCall = self._client.put(`/organizations/${orgId}/process/${processId}/reexecute/${flowName}`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Re-execute a specific user task step in a running process, creating a new task
   * synchronously with optional userId reassignment. For non-group tasks, the task is reassigned
   * to the current logged-in user. For group tasks, the original assignment is preserved.
   * @param {object} params Params to re-execute the task
   * @param {string} params.processId Process id (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {string} params.flowName The flow name of the user task step to re-execute;
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { response: 'OK', taskId } on success
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   processId: '5dadd01dc4af3941d42f8c5c',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   flowName: 'Task_1'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.process.reexecuteTask(params, session);
   * console.log(result.taskId);
   */
  async reexecuteTask(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to re-execute the task');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name of the user task step');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {processId, orgId, flowName} = params;
      const apiCall = self._client.put(`/organizations/${orgId}/process/${processId}/reexecutetask/${flowName}`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description End a running process task from a specific flow step.
   * @param {object} params Params to end the process task
   * @param {string} params.processId Process id (_id database);
   * @param {string} params.orgId Organization id (_id database);
   * @param {string} params.flowName The flow name of the step to end;
   * @param {string} session Session, token JWT
   * @return {Promise<object>} { response: 'OK' } on success
   */
  async end(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to end the process task');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name of the step');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {processId, orgId, flowName} = params;
      const apiCall = self._client.post(`/organizations/${orgId}/process/${processId}/task/${flowName}/end`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  async getStepHistory(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.flowId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {orgId, processId, flowId} = params;
      const apiCall = self._client.get(`/organizations/${orgId}/process/${processId}/flow/${flowId}/history`, self._setHeader(session));
      return self._returnData(await apiCall, []);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for available tasks, permission user
 * @class
 */
class TaskAvailable {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Method to find available tasks for a user
   * @param {object} params Params to get task
   * @param {object} params.query Search available tasks query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the search
   * @returns {number} count the count of items searched
   * @returns {array<object>} items the items returned from search
   * @returns {number} page the page of the search (on pagination), zero indexed
   * @returns {number} perPage how many items per page
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {"orgProcessId": {"value":"62c2d1cdfb5455c195d1baa1","oper":"=","type":"string"},"s":[{"historyBegin":{"order":"desc"}}],"i":1,"p":20},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.task.available.find(params, session);
   */
  async find(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const queryString = JSON.stringify(query);
      const apiCall = self._client
        .post(`/organizations/${orgId}/users/tasks/groups/advsearch?query=${queryString}`, {}, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method for a user to claim an available task
   * @param {object} params Params to get task
   * @param {object} params.taskId the task id to claim
   * @param {object} params.orgname Organization slug (short name of the orgnization)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the method call
   * @returns {boolean} success true|false if the method was successful
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  taskId: '55e4a3bd6be6b45210833f67',
   *  orgname: 'acme',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const success = await api.user.task.available.claim(params, session);
   */
  async claim(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to claim the task');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'The task id to claim');
      Joi__default["default"].assert(params.orgname, Joi__default["default"].string().required(), 'The slug of the organization');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {taskId, orgname} = params;
      const apiCall = self._client
          .put(`/organizations/${orgname}/users/tasks/${taskId}/claim`, {}, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for my tasks, permission user
 * @class
 */
class MyTasks {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Method to find my tasks for a user
   * @param {object} params Params to get tasks
   * @param {object} params.query Search my tasks query
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise} returned data from the search
   * @returns {number} count the count of items searched
   * @returns {array<object>} items the items returned from search
   * @returns {number} page the page of the search (on pagination), zero indexed
   * @returns {number} perPage how many items per page
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  query: {"s":[{"historyBegin":{"order":"desc"}}],"i":1,"p":20, filter: {checklistsTags:['checklist']}},
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const retSearch = await api.user.task.mytasks.find(params, session);
   */
  async find(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get my tasks');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'The query for the search');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {query, orgId} = params;
      const queryString = JSON.stringify(query);
      const apiCall = self._client
        .post(`/organizations/${orgId}/users/tasks/advsearch?query=${queryString}`, {}, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update task dueDate
   * @param {object} params The Date to save
   * @param {string} params.dueDate DueDate
   * @param {string} params.orgId Organization id
   * @param {string} params.taskId Task Id
   * @param {string} session Is token JWT of user
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    dueDate: '2011-10-05T14:48:00.000Z',
   *    orgId: '646386c9583e04a131adc894',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.saveDueDate(params, session);
   */
  async saveDueDate(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.dueDate, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {taskId, orgId} = params;

      const apiCall = self._client.put(`/organizations/${orgId}/users/tasks/${taskId}/duedate`, params, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update task dueDate
   * @param {string} data.orgId Organization id
   * @param {string} data.taskId Task Id
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    orgId: '646386c9583e04a131adc894',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.removeDueDate(params, session);
   */
  async removeDueDate(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {taskId, orgId} = params;

      const apiCall = self._client.delete(`/organizations/${orgId}/users/tasks/${taskId}/duedate`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to get task multi users
   * @param {object} params Params to get task
   * @param {object} params.taskId Task id (_id database)
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  taskId: '5df7f19618430c89a41a19d2',
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.getTaskMultiUsers(params, session);
   */
  async getTaskMultiUsers(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task multi users');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), ' Task id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {taskId, orgId} = params;
      const apiCall = self._client
        .get(`/organizations/${orgId}/users/tasks/${taskId}/multi/assign`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description remove multi task user
   * @param {object} params Params of the user to be removed
   * @param {string} params.userId User id
   * @param {string} params.orgId Organization id
   * @param {string} params.taskId Task Id
   * @param {string} session Is token JWT of user
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    userId: '646386c9583e04a131adc896',
   *    orgId: '646386c9583e04a131adc894',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.removeMultiTaskUser(params, session);
   */
  async removeMultiTaskUser(params, session) {
      const self = this;

      try {
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.userId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const {taskId, orgId, userId} = params;

        const apiCall = self._client.delete(`/organizations/${orgId}/tasks/${taskId}/users/${userId}`, self._setHeader(session));
        return self._returnData(await apiCall);
      } catch (ex) {
        throw ex;
      }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Add Multi Task User
   * @param {object} params Params for adding multi task user
   * @param {string} params.userId User id
   * @param {string} params.orgId Organization id
   * @param {string} params.taskId Task Id
   * @param {string} session Is token JWT of user
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    userId: '646386c9583e04a131adc8946',
   *    orgId: '646386c9583e04a131adc894',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.addMultiTaskUser(params, session);
   */
  async addMultiTaskUser(params, session) {
      const self = this;

      try {
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.userId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const {taskId, orgId, userId} = params;

        const apiCall = self._client.put(`/organizations/${orgId}/tasks/${taskId}/users`, { userIdToAdd: userId }, self._setHeader(session));
        return self._returnData(await apiCall);
      } catch (ex) {
        throw ex;
      }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to get assign task users
   * @param {object} params Params to get task
   * @param {object} params.taskId Task id (_id database)
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  taskId: '5df7f19618430c89a41a19d2',
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.getAssignTaskUsers(params, session);
   */
  async getAssignTaskUsers(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get assign task users');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), ' Task id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {taskId, orgId} = params;
      const apiCall = self._client
        .get(`/organizations/${orgId}/users/tasks/${taskId}/assign`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Assign Task user
   * @param {object} params The params to assign task to user
   * @param {string} params.orgName Organization Name
   * @param {string} params.userId User id that will be assigned the task
   * @param {string} params.taskId Task Id
   * @param {string} session Is token JWT of user
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    orgName: 'pinkbrain',
   *    userId: '646386c9583e04a131adc894',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.assignTaskUser(params, session);
   */
  async assignTaskUsers(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgName, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {taskId, userId, orgName} = params;

      const apiCall = self._client.put(`/organizations/${orgName}/users/tasks/${taskId}/assign/${userId}`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Unclaim task
   * @param {object} params The params to unclaim task
   * @param {string} params.orgName Organization Name
   * @param {string} params.taskId Task Id
   * @param {string} session Is token JWT of user
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    orgName: 'pinkbrain',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.unclaim(params, session);
   */
  async unclaim(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgName, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {taskId, orgName} = params;

      const apiCall = self._client.put(`/organizations/${orgName}/users/tasks/${taskId}/unclaim`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Escalate task
   * @param {object} params The params to escalate task
   * @param {string} params.orgName Organization Name
   * @param {string} params.taskId Task Id
   * @param {string} session Is token JWT of user
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *    orgName: 'pinkbrain',
   *    taskId: '646386c9583e04a131adc895'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.mytasks.escalate(params, session);
   */
  async escalate(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgName, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {taskId, orgName} = params;

      const apiCall = self._client.put(`/organizations/${orgName}/users/tasks/${taskId}/escalate`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for task, permission user
 * @class
 */
class Task {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();
    self.available = new TaskAvailable(options);
    self.mytasks = new MyTasks(options);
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Method to find task by id
   * @param {object} params Params to get task
   * @param {object} params.processId Proccess id (_id database)
   * @param {object} params.taskId Task id (_id database)
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  processId: '5dadd01dc4af3941d42f8c5c',
   *  taskId: '5df7f19618430c89a41a19d2',
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.findById(params, session);
   */
  async findById(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), ' Proccess id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), ' Task id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {processId, taskId, orgId} = params;
      const apiCall = self._client
        .get(`/organizations/${orgId}/process/${processId}/execute/${taskId}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Find task by id and update
   * @param {object} params Params to update task
   * @param {object} params.userId User id (_id database)
   * @param {string} params.processId Proccess id (_id database)
   * @param {string} params.taskId Task id (_id database)
   * @param {string} params.flowName Flow name
   * @param {string} params.action Button action
   * @param {object} params.formData Data to update task
   * @param {string=} params.actionGuid GUID of the action
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  userId: '5739d4c6ccb0ebc61f2a9557',
   *  processId: '5dadd01dc4af3941d42f8c5c',
   *  taskId: '5df7f19618430c89a41a19d2',
   *  action: 1,
   *  formData: {name: 'CloudBrasil'},
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.findByIdAndUpdate(params, session);
   */
  async findByIdAndUpdate(params, session) {
    const self = this;


    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User id (_id database)');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Proccess id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'Task id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name');
      Joi__default["default"].assert(params.action, Joi__default["default"].number().required(), 'Button action');
      Joi__default["default"].assert(params.formData, Joi__default["default"].object().required(), 'Data to update task');
      Joi__default["default"].assert(params.actionGuid, Joi__default["default"].string(), 'GUID of the action');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.contextToBody, Joi__default["default"].string(), 'Context to body');

      const {processId, taskId, flowName, action, actionGuid, formData, orgId, contextToBody} = params;
      const body = contextToBody ? {[contextToBody]: formData} : {...formData};

      const getUrl = {
        0: () => `organizations/${orgId}/users/tasks/${taskId}/action/${actionGuid}`,
        1: () => `organizations/${orgId}/adhoc/${processId}/save/${taskId}/${flowName}`,
        2: () => `organizations/${orgId}/adhoc/${processId}/endprocess/${taskId}/${flowName}`
      };
      const url = getUrl[action]();
      const apiCall = self._client.put(url, body, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Find task by id and update
   * @param {!object} params Params - to update task
   * @param {!string} params.taskId - Task id (_id database)
   * @param {!string} params.actionGuid - GUID of the action
   * @param {!string} params.orgId - Organization id (_id database)
   * @param {any} params.payload={} - Payload to send in action
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  taskId: '5df7f19618430c89a41a19d2',
   *  actionGuid: 'b3823a2ae52c7a05bfb9590fe427038d'
   *  orgId: '5df7f19618430c89a41a1bc3',
   *  payload: {}',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.executeActionFinalize(params, session);
   */
  async executeActionFinalize(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'Task id (_id database)');
      Joi__default["default"].assert(params.actionGuid, Joi__default["default"].string(), 'GUID of the action');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.payload, Joi__default["default"].any(), 'Payload to send in action');

      const {taskId, actionGuid, orgId, payload = {}} = params;
      const url = `organizations/${orgId}/users/tasks/${taskId}/action/${actionGuid}`;
      const apiCall = self._client.put(url, payload, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the tasks and available tasks summary (totals) for specific tags
   * @param {object} params Params - to update task
   * @param {array<string>} params.tags - The tags to get task summaries
   * @param {string} session Session, token JWT
   * @return {Promise<object>} data
   * @return {Promise<object>} data.tasks - the total tasks
   * @return {Promise<object>} data.availableTasks - the total available tasks
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  tags: ['INCIDENTS']
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.getSummaryByTags(params, session);
   */
  async getSummaryByTags(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.tags, Joi__default["default"].array().required(), 'Tags is required');

      const url = `/organizations/tasks/summary`;
      const apiCall = self._client.post(url, params, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Save task progress without completing it
   * @param {object} params - Params to save task
   * @param {string} params.processId - Process id (_id database)
   * @param {string} params.taskId - Task id (_id database)
   * @param {string} params.flowName - Flow name
   * @param {string} params.orgId - Organization id (_id database)
   * @param {array} params.formData - Form data to save
   * @param {array=} params.selectedDocs - Selected documents
   * @param {array=} params.selectedAssignees - Selected assignees
   * @param {array=} params.selectedBoxes - Selected boxes
   * @param {object=} params.advFormData - Advanced form data
   * @param {object=} params.advFormSchema - Advanced form schema
   * @param {string=} params.status - Task status (empty string for save)
   * @param {number=} params.order - Task order
   * @param {string=} params.title - Task title
   * @param {array=} params.tags - Task tags
   * @param {string=} params.dueDate - Due date ISO string
 * @param {object=} params.processProperties - Keys merged into the process's processProperties bag (search, task cards, BI); omitted when empty
   * @param {array=} params.fluencetaskhistories - task history entries to append, each { entryId, at, kind, component, version, where, data }
   * @param {string} session - Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   processId: '5dadd01dc4af3941d42f8c5c',
   *   taskId: '5df7f19618430c89a41a19d2',
   *   flowName: 'simpleTask',
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   formData: [{ name: 'Group', fields: [...] }],
   *   selectedDocs: [],
   *   selectedAssignees: [],
   *   selectedBoxes: [],
   *   advFormData: {},
   *   advFormSchema: {},
   *   status: '',
   *   order: 0,
   *   title: 'My Task',
   *   tags: [],
   *   dueDate: '2024-01-15T00:00:00Z',
 *   processProperties: { surgicalPatientName: 'Maria' } // optional, merged into the process bag
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.saveTask(params, session);
   */
  async saveTask(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'Task id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.formData, Joi__default["default"].array().required(), 'Form data to save');
      Joi__default["default"].assert(params.selectedDocs, Joi__default["default"].array(), 'Selected documents');
      Joi__default["default"].assert(params.selectedAssignees, Joi__default["default"].array(), 'Selected assignees');
      Joi__default["default"].assert(params.selectedBoxes, Joi__default["default"].array(), 'Selected boxes');
      Joi__default["default"].assert(params.advFormData, Joi__default["default"].object(), 'Advanced form data');
      Joi__default["default"].assert(params.advFormSchema, Joi__default["default"].object(), 'Advanced form schema');
      Joi__default["default"].assert(params.status, Joi__default["default"].string().allow(''), 'Task status');
      Joi__default["default"].assert(params.order, Joi__default["default"].number(), 'Task order');
      Joi__default["default"].assert(params.title, Joi__default["default"].string().allow(''), 'Task title');
      Joi__default["default"].assert(params.tags, Joi__default["default"].array(), 'Task tags');
      Joi__default["default"].assert(params.dueDate, Joi__default["default"].string(), 'Due date ISO string');
      Joi__default["default"].assert(params.processProperties, Joi__default["default"].object(), 'Process properties to merge into the process bag');
      Joi__default["default"].assert(params.fluencetaskhistories, Joi__default["default"].array(), 'Task history entries to append');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {
        processId,
        taskId,
        flowName,
        orgId,
        formData,
        selectedDocs = [],
        selectedAssignees = [],
        selectedBoxes = [],
        advFormData = {},
        advFormSchema = {},
        status = '',
        order = 0,
        title = '',
        tags = [],
        dueDate,
        processProperties,
        fluencetaskhistories
      } = params;

      const body = {
        formData,
        selectedDocs,
        selectedAssignees,
        selectedBoxes,
        advFormData,
        advFormSchema,
        status,
        order,
        title,
        tags
      };
      if (dueDate) body.dueDate = dueDate;
      // Forwarded verbatim; the server MERGES each key into the process's own
      // `processProperties` bag (site setStepData). Omitted when empty so a save
      // that has nothing to publish carries no key at all. Only a plain object
      // travels: an array or scalar would be folded into the bag index by index.
      if (___default["default"].isPlainObject(processProperties) && !___default["default"].isEmpty(processProperties)) {
        body.processProperties = processProperties;
      }
      // Task history entries (fluencetaskhistories) to append; omitted when empty.
      if (Array.isArray(fluencetaskhistories) && fluencetaskhistories.length) {
        body.fluencetaskhistories = fluencetaskhistories;
      }

      const url = `organizations/${orgId}/adhoc/${processId}/save/${taskId}/${flowName}`;
      const apiCall = self._client.put(url, body, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description End/complete a task and advance the workflow
   * @param {object} params - Params to end task
   * @param {string} params.processId - Process id (_id database)
   * @param {string} params.taskId - Task id (_id database)
   * @param {string} params.flowName - Flow name
   * @param {string} params.orgId - Organization id (_id database)
   * @param {array} params.formData - Form data to submit
   * @param {array=} params.selectedDocs - Selected documents
   * @param {array=} params.selectedAssignees - Selected assignees
   * @param {array=} params.selectedBoxes - Selected boxes
   * @param {object=} params.advFormData - Advanced form data
   * @param {object=} params.advFormSchema - Advanced form schema
   * @param {string=} params.status - Task status
   * @param {number=} params.order - Task order
   * @param {string=} params.title - Task title
   * @param {array=} params.tags - Task tags
   * @param {string=} params.dueDate - Due date ISO string
 * @param {object=} params.processProperties - Keys merged into the process's processProperties bag (search, task cards, BI); omitted when empty
   * @param {array=} params.fluencetaskhistories - task history entries to append, each { entryId, at, kind, component, version, where, data }
   * @param {string} session - Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   processId: '5dadd01dc4af3941d42f8c5c',
   *   taskId: '5df7f19618430c89a41a19d2',
   *   flowName: 'simpleTask',
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   formData: [{ name: 'Group', fields: [...] }],
   *   selectedDocs: [],
   *   selectedAssignees: [],
   *   selectedBoxes: [],
   *   advFormData: {},
   *   advFormSchema: {},
   *   status: '',
   *   order: 0,
   *   title: 'My Task',
   *   tags: [],
   *   dueDate: '2024-01-15T00:00:00Z',
 *   processProperties: { surgicalPatientName: 'Maria' } // optional, merged into the process bag
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.endTask(params, session);
   */
  async endTask(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'Process id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'Task id (_id database)');
      Joi__default["default"].assert(params.flowName, Joi__default["default"].string().required(), 'Flow name');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.formData, Joi__default["default"].array().required(), 'Form data to submit');
      Joi__default["default"].assert(params.selectedDocs, Joi__default["default"].array(), 'Selected documents');
      Joi__default["default"].assert(params.selectedAssignees, Joi__default["default"].array(), 'Selected assignees');
      Joi__default["default"].assert(params.selectedBoxes, Joi__default["default"].array(), 'Selected boxes');
      Joi__default["default"].assert(params.advFormData, Joi__default["default"].object(), 'Advanced form data');
      Joi__default["default"].assert(params.advFormSchema, Joi__default["default"].object(), 'Advanced form schema');
      Joi__default["default"].assert(params.status, Joi__default["default"].string().allow(''), 'Task status');
      Joi__default["default"].assert(params.order, Joi__default["default"].number(), 'Task order');
      Joi__default["default"].assert(params.title, Joi__default["default"].string().allow(''), 'Task title');
      Joi__default["default"].assert(params.tags, Joi__default["default"].array(), 'Task tags');
      Joi__default["default"].assert(params.dueDate, Joi__default["default"].string(), 'Due date ISO string');
      Joi__default["default"].assert(params.processProperties, Joi__default["default"].object(), 'Process properties to merge into the process bag');
      Joi__default["default"].assert(params.fluencetaskhistories, Joi__default["default"].array(), 'Task history entries to append');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {
        processId,
        taskId,
        flowName,
        orgId,
        formData,
        selectedDocs = [],
        selectedAssignees = [],
        selectedBoxes = [],
        advFormData = {},
        advFormSchema = {},
        status = '',
        order = 0,
        title = '',
        tags = [],
        dueDate,
        processProperties,
        fluencetaskhistories
      } = params;

      const body = {
        formData,
        selectedDocs,
        selectedAssignees,
        selectedBoxes,
        advFormData,
        advFormSchema,
        status,
        order,
        title,
        tags
      };
      if (dueDate) body.dueDate = dueDate;
      // Forwarded verbatim; the server MERGES each key into the process's own
      // `processProperties` bag (site setStepData). Omitted when empty so a save
      // that has nothing to publish carries no key at all. Only a plain object
      // travels: an array or scalar would be folded into the bag index by index.
      if (___default["default"].isPlainObject(processProperties) && !___default["default"].isEmpty(processProperties)) {
        body.processProperties = processProperties;
      }
      // Task history entries (fluencetaskhistories) to append; omitted when empty.
      if (Array.isArray(fluencetaskhistories) && fluencetaskhistories.length) {
        body.fluencetaskhistories = fluencetaskhistories;
      }

      const url = `organizations/${orgId}/adhoc/${processId}/endprocess/${taskId}/${flowName}`;
      const apiCall = self._client.put(url, body, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get one page of a task's history entries (fluencetaskhistories)
   * @param {object} params Params to get the task history
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} params.taskId Task id (_id database, 24 hex characters)
   * @param {number=} params.page Page number, starting at 1 (default 1)
   * @param {number=} params.perPage Entries per page, 1 to 500 (default 100)
   * @param {string} session Session, token JWT
   * @return {Promise} { hasPermission, total, entries }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '5df7f19618430c89a41a19d2',
   *   page: 1,
   *   perPage: 100
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.getTaskHistory(params, session);
   */
  async getTaskHistory(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get the task history');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().hex().length(24).required(), 'Task id (_id database)');
      Joi__default["default"].assert(params.page, Joi__default["default"].number().integer().min(1), 'Page number');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number().integer().min(1).max(500), 'Entries per page');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId, page, perPage } = params;
      const url = `/organizations/${orgId}/tasks/${taskId}/history?page=${page || 1}&perPage=${perPage || 100}`;
      const apiCall = self._client.get(url, self._setHeader(session));

      return self._returnData(await apiCall, { hasPermission: false, total: 0, entries: [] });
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the task chat sessions shown in the task history
   * @param {object} params Params to get the task chat history
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} params.taskId Task id (_id database, 24 hex characters)
   * @param {string} session Session, token JWT
   * @return {Promise} { hasPermission, sessions }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '5df7f19618430c89a41a19d2'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.getTaskChatHistory(params, session);
   */
  async getTaskChatHistory(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get the task chat history');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().hex().length(24).required(), 'Task id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId } = params;
      const url = `/organizations/${orgId}/tasks/${taskId}/history/chats`;
      const apiCall = self._client.get(url, self._setHeader(session));

      return self._returnData(await apiCall, { hasPermission: false, sessions: [] });
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the task AI chat sessions shown in the task history
   * @param {object} params Params to get the task AI chat history
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} params.taskId Task id (_id database, 24 hex characters)
   * @param {string} session Session, token JWT
   * @return {Promise} { hasPermission, sessions }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '5df7f19618430c89a41a19d2'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.getTaskAiChatHistory(params, session);
   */
  async getTaskAiChatHistory(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get the task AI chat history');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().hex().length(24).required(), 'Task id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId } = params;
      const url = `/organizations/${orgId}/tasks/${taskId}/history/aichats`;
      const apiCall = self._client.get(url, self._setHeader(session));

      return self._returnData(await apiCall, { hasPermission: false, sessions: [] });
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Ask the server for an AI report of the task history. Never throws on an HTTP error:
   *   it resolves { ok: false, status, message } so the caller keeps the status (e.g. 501 not configured, 403)
   * @param {object} params Params to create the task AI report
   * @param {string} params.orgId Organization id (_id database)
   * @param {string} params.taskId Task id (_id database, 24 hex characters)
   * @param {string=} params.language Report language: 'pt-BR' (default), 'en-US' or 'es'
   * @param {object} params.processOntology Process ontology { entities: [], relations: [] }
   * @param {array=} params.documentIds Document ids to read for the report (default [])
   * @param {string} session Session, token JWT
   * @return {Promise} { ok: true, status: 200, report } or { ok: false, status, message }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '5df7f19618430c89a41a19d2',
   *   language: 'pt-BR',
   *   processOntology: { entities: [], relations: [] },
   *   documentIds: []
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.task.createTaskAiReport(params, session);
   */
  async createTaskAiReport(params, session) {
    const self = this;

    Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to create the task AI report');
    Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
    Joi__default["default"].assert(params.taskId, Joi__default["default"].string().hex().length(24).required(), 'Task id (_id database)');
    Joi__default["default"].assert(params.language, Joi__default["default"].string().valid('pt-BR', 'en-US', 'es'), 'Report language');
    Joi__default["default"].assert(params.processOntology, Joi__default["default"].object({
      entities: Joi__default["default"].array().required(),
      relations: Joi__default["default"].array().required()
    }).unknown(true).required(), 'Process ontology');
    Joi__default["default"].assert(params.documentIds, Joi__default["default"].array().items(Joi__default["default"].string()), 'Document ids');
    Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

    const { orgId, taskId, language, processOntology, documentIds } = params;
    const url = `/organizations/${orgId}/tasks/${taskId}/history/aireport`;
    const body = {
      language: language || 'pt-BR',
      processOntology,
      documentIds: documentIds || []
    };
    // The route takes up to about 115 s (20 s document reads + 90 s model).
    const cfg = { ...self._setHeader(session), timeout: 150000 };

    let response;
    try {
      response = await self._client.post(url, body, cfg);
    } catch (ex) {
      return {
        ok: false,
        status: (ex && ex.response && ex.response.status) || 0,
        message: (ex && ex.response && ex.response.data && ex.response.data.message) || ''
      };
    }

    if (response && response.status === 200) {
      return { ok: true, status: 200, report: response.data };
    }
    return {
      ok: false,
      status: (response && response.status) || 0,
      message: (response && response.data && response.data.message) || ''
    };
  }
}

/**
 * Class for user, permission user
 * @class
 */
class User {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self._parent = options.parent;
    self._client = self._parent.dispatch.getClient();
    self.gender = {
      male: 1,
      female: 2,
      nonBinary: 3
    };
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Update avatar of user by session of user not allow session user SU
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
   *  avatar: '55e4a3bd6be6b45210833fae',
   *  type: '123456',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.updateAvatar(params, session);
   */
  async updateAvatar(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.avatar, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {avatar, type} = params;
      const payload = {avatar, type};

      const apiCall = self._client.post(`/users/avatar`, payload, self._setHeader(session));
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
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.delete(`/users/avatar`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove the signature of user by session
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.removeSignature(session);
   */
  async removeSignature(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.delete(`/users/signature`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Sava a new signature of user by session
   * @param {object} data The signature data to save
   * @param {string} data.type CURSIVE or HANDWRITE
   * @param {string} data.file CURSIVE the <fontname>:<name used on the signature>
   *                      HANDWRITE the base 64 image (w/o the mime a base prefix)
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const data = {
   *    type: 'CURSIVE',
   *    file: 'allura:Mary John Heart'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.saveSignature(data, session);
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const data = {
   *    type: 'HANDWRITE',
   *    file: 'iVBORw0KGgoAAAANSUhEUgAAAj...'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.saveSignature(session);
   */
  async saveSignature(data, session) {
    const self = this;

    try {
      Joi__default["default"].assert(data, Joi__default["default"].object().required());
      Joi__default["default"].assert(data.type, Joi__default["default"].string().required());
      Joi__default["default"].assert(data.file, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.put(`/users/signature`, data, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a user profile by id
   * @param {object} params Params to update task
   * @param {string} params.name The name of the user
   * @param {string} params.site The site of the user
   * @param {string} params.faceboook The faceboook of the user
   * @param {string} params.linkedin The linkedin of the user
   * @param {date} params.dob The date of birth of the user
   * @param {number<UserGender>} params.gender The gender of of the user self.gender
   * @param {string} params.phone The phone
   * @param {string} params.phone2 The phone 2
   * @param {string} params.phone3 The phone 3
   * @param {string} params.password The password to change
   * @param {string} params.secQuestion The security question
   * @param {string} params.secAnswer The security answer
   * @param {string} params.timezone The timezone
   * @param {string} params.userLanguage The user language
   * @param {string} params.changePassword (required) If we need to change the status and we changed the password
   * @param {string} params.acceptTermsOfUse If the user has accepted the terms of change
   * @param {string} session Session, token JWT
   * @return {Promise<void>}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  name: 'New Name'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.profile.findByIdAndUpdate(params, session);
   */
  async findByIdAndUpdate(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.changePassword, Joi__default["default"].boolean().required());

      if(___default["default"].isEmpty(params)) return;

      const { changePassword = false, password = '' } = params;

      if(changePassword && password === '') {
        throw new Error('It is required to change the password')
      } else {
        params.changePassword = false;
      }

      const url = 'users';
      const apiCall = self._client.put(url, params, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Change a user's organization
   * @param {string} id Organization id
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const id = '616eccaaa9360a05293b10fe';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.changeOrganization(id, session);
   */
  async changeOrganization(id, session) {
    const self = this;

    try {
      Joi__default["default"].assert(id, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.put(`/organizations/${id}/change`, null, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the Atlas Chart JWT Token, so we can access authorized the created charts
   * @param {object} query={} The query, if any, to add to the JWT token
   * @param {array<string>} query.orgIds An array of orgIds that we want to filter by
   * @param {array<string>} query.orgProcessIds An array of orgProcessId that we want to filter by
   * @param {date} query.startDate The start date in ISO format that we want to filter by
   * @param {date} query.endDate The start date in ISO format that we want to filter by
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise<string>} JWT Token
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const query = { orgIds: ['616eccaaa9360a05293b10fe'] };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const jwtToken = await api.user.getChartJWT(query, session);
   */
  async getChartJWT(query = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());
      const url = `/users/charts/info?query=${JSON.stringify(query)}`;

      const apiCall = self._client.get(url, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the user organizations to run dashboard filtering
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @return {array<object>} Array of organizations
   * @return {array<object>} id The id of the organization
   * @return {array<object>} text The name of the organization
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const organizations = await api.user.getChartOrganizations(session);
   */
  async getChartOrganizations(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());
      const apiCall = self._client.get('/users/charts/organizations', self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Given orgIds, return all the tags and org processes ids that can be used to filter dashboards
   * @param {array<string>} orgIds=[] An array of orgIds
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @return {array<object>} The array of each org process and tags associated with them
   * @return {srting} id The id of the org process
   * @return {srting} name The name of the org process
   * @return {array<srting>} tags The array of tags of the org process
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const orgIds: ['616eccaaa9360a05293b10fe'];
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const jwtToken = await api.user.getChartTags(orgIds, session);
   */
  async getChartTags(orgIds = [], session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());
      const url = `/users/charts/tags?orgIds=${JSON.stringify(orgIds)}`;

      const apiCall = self._client.get(url, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

}

var commonjsGlobal = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : typeof self !== 'undefined' ? self : {};

function commonjsRequire (path) {
	throw new Error('Could not dynamically require "' + path + '". Please configure the dynamicRequireTargets or/and ignoreDynamicRequires option of @rollup/plugin-commonjs appropriately for this require call to work.');
}

var cryptoJs = {exports: {}};

var core = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory();
	}
}(commonjsGlobal, function () {

	/*globals window, global, require*/

	/**
	 * CryptoJS core components.
	 */
	var CryptoJS = CryptoJS || (function (Math, undefined$1) {

	    var crypto;

	    // Native crypto from window (Browser)
	    if (typeof window !== 'undefined' && window.crypto) {
	        crypto = window.crypto;
	    }

	    // Native crypto in web worker (Browser)
	    if (typeof self !== 'undefined' && self.crypto) {
	        crypto = self.crypto;
	    }

	    // Native crypto from worker
	    if (typeof globalThis !== 'undefined' && globalThis.crypto) {
	        crypto = globalThis.crypto;
	    }

	    // Native (experimental IE 11) crypto from window (Browser)
	    if (!crypto && typeof window !== 'undefined' && window.msCrypto) {
	        crypto = window.msCrypto;
	    }

	    // Native crypto from global (NodeJS)
	    if (!crypto && typeof commonjsGlobal !== 'undefined' && commonjsGlobal.crypto) {
	        crypto = commonjsGlobal.crypto;
	    }

	    // Native crypto import via require (NodeJS)
	    if (!crypto && typeof commonjsRequire === 'function') {
	        try {
	            crypto = require('crypto');
	        } catch (err) {}
	    }

	    /*
	     * Cryptographically secure pseudorandom number generator
	     *
	     * As Math.random() is cryptographically not safe to use
	     */
	    var cryptoSecureRandomInt = function () {
	        if (crypto) {
	            // Use getRandomValues method (Browser)
	            if (typeof crypto.getRandomValues === 'function') {
	                try {
	                    return crypto.getRandomValues(new Uint32Array(1))[0];
	                } catch (err) {}
	            }

	            // Use randomBytes method (NodeJS)
	            if (typeof crypto.randomBytes === 'function') {
	                try {
	                    return crypto.randomBytes(4).readInt32LE();
	                } catch (err) {}
	            }
	        }

	        throw new Error('Native crypto module could not be used to get secure random number.');
	    };

	    /*
	     * Local polyfill of Object.create

	     */
	    var create = Object.create || (function () {
	        function F() {}

	        return function (obj) {
	            var subtype;

	            F.prototype = obj;

	            subtype = new F();

	            F.prototype = null;

	            return subtype;
	        };
	    }());

	    /**
	     * CryptoJS namespace.
	     */
	    var C = {};

	    /**
	     * Library namespace.
	     */
	    var C_lib = C.lib = {};

	    /**
	     * Base object for prototypal inheritance.
	     */
	    var Base = C_lib.Base = (function () {


	        return {
	            /**
	             * Creates a new object that inherits from this object.
	             *
	             * @param {Object} overrides Properties to copy into the new object.
	             *
	             * @return {Object} The new object.
	             *
	             * @static
	             *
	             * @example
	             *
	             *     var MyType = CryptoJS.lib.Base.extend({
	             *         field: 'value',
	             *
	             *         method: function () {
	             *         }
	             *     });
	             */
	            extend: function (overrides) {
	                // Spawn
	                var subtype = create(this);

	                // Augment
	                if (overrides) {
	                    subtype.mixIn(overrides);
	                }

	                // Create default initializer
	                if (!subtype.hasOwnProperty('init') || this.init === subtype.init) {
	                    subtype.init = function () {
	                        subtype.$super.init.apply(this, arguments);
	                    };
	                }

	                // Initializer's prototype is the subtype object
	                subtype.init.prototype = subtype;

	                // Reference supertype
	                subtype.$super = this;

	                return subtype;
	            },

	            /**
	             * Extends this object and runs the init method.
	             * Arguments to create() will be passed to init().
	             *
	             * @return {Object} The new object.
	             *
	             * @static
	             *
	             * @example
	             *
	             *     var instance = MyType.create();
	             */
	            create: function () {
	                var instance = this.extend();
	                instance.init.apply(instance, arguments);

	                return instance;
	            },

	            /**
	             * Initializes a newly created object.
	             * Override this method to add some logic when your objects are created.
	             *
	             * @example
	             *
	             *     var MyType = CryptoJS.lib.Base.extend({
	             *         init: function () {
	             *             // ...
	             *         }
	             *     });
	             */
	            init: function () {
	            },

	            /**
	             * Copies properties into this object.
	             *
	             * @param {Object} properties The properties to mix in.
	             *
	             * @example
	             *
	             *     MyType.mixIn({
	             *         field: 'value'
	             *     });
	             */
	            mixIn: function (properties) {
	                for (var propertyName in properties) {
	                    if (properties.hasOwnProperty(propertyName)) {
	                        this[propertyName] = properties[propertyName];
	                    }
	                }

	                // IE won't copy toString using the loop above
	                if (properties.hasOwnProperty('toString')) {
	                    this.toString = properties.toString;
	                }
	            },

	            /**
	             * Creates a copy of this object.
	             *
	             * @return {Object} The clone.
	             *
	             * @example
	             *
	             *     var clone = instance.clone();
	             */
	            clone: function () {
	                return this.init.prototype.extend(this);
	            }
	        };
	    }());

	    /**
	     * An array of 32-bit words.
	     *
	     * @property {Array} words The array of 32-bit words.
	     * @property {number} sigBytes The number of significant bytes in this word array.
	     */
	    var WordArray = C_lib.WordArray = Base.extend({
	        /**
	         * Initializes a newly created word array.
	         *
	         * @param {Array} words (Optional) An array of 32-bit words.
	         * @param {number} sigBytes (Optional) The number of significant bytes in the words.
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.lib.WordArray.create();
	         *     var wordArray = CryptoJS.lib.WordArray.create([0x00010203, 0x04050607]);
	         *     var wordArray = CryptoJS.lib.WordArray.create([0x00010203, 0x04050607], 6);
	         */
	        init: function (words, sigBytes) {
	            words = this.words = words || [];

	            if (sigBytes != undefined$1) {
	                this.sigBytes = sigBytes;
	            } else {
	                this.sigBytes = words.length * 4;
	            }
	        },

	        /**
	         * Converts this word array to a string.
	         *
	         * @param {Encoder} encoder (Optional) The encoding strategy to use. Default: CryptoJS.enc.Hex
	         *
	         * @return {string} The stringified word array.
	         *
	         * @example
	         *
	         *     var string = wordArray + '';
	         *     var string = wordArray.toString();
	         *     var string = wordArray.toString(CryptoJS.enc.Utf8);
	         */
	        toString: function (encoder) {
	            return (encoder || Hex).stringify(this);
	        },

	        /**
	         * Concatenates a word array to this word array.
	         *
	         * @param {WordArray} wordArray The word array to append.
	         *
	         * @return {WordArray} This word array.
	         *
	         * @example
	         *
	         *     wordArray1.concat(wordArray2);
	         */
	        concat: function (wordArray) {
	            // Shortcuts
	            var thisWords = this.words;
	            var thatWords = wordArray.words;
	            var thisSigBytes = this.sigBytes;
	            var thatSigBytes = wordArray.sigBytes;

	            // Clamp excess bits
	            this.clamp();

	            // Concat
	            if (thisSigBytes % 4) {
	                // Copy one byte at a time
	                for (var i = 0; i < thatSigBytes; i++) {
	                    var thatByte = (thatWords[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
	                    thisWords[(thisSigBytes + i) >>> 2] |= thatByte << (24 - ((thisSigBytes + i) % 4) * 8);
	                }
	            } else {
	                // Copy one word at a time
	                for (var j = 0; j < thatSigBytes; j += 4) {
	                    thisWords[(thisSigBytes + j) >>> 2] = thatWords[j >>> 2];
	                }
	            }
	            this.sigBytes += thatSigBytes;

	            // Chainable
	            return this;
	        },

	        /**
	         * Removes insignificant bits.
	         *
	         * @example
	         *
	         *     wordArray.clamp();
	         */
	        clamp: function () {
	            // Shortcuts
	            var words = this.words;
	            var sigBytes = this.sigBytes;

	            // Clamp
	            words[sigBytes >>> 2] &= 0xffffffff << (32 - (sigBytes % 4) * 8);
	            words.length = Math.ceil(sigBytes / 4);
	        },

	        /**
	         * Creates a copy of this word array.
	         *
	         * @return {WordArray} The clone.
	         *
	         * @example
	         *
	         *     var clone = wordArray.clone();
	         */
	        clone: function () {
	            var clone = Base.clone.call(this);
	            clone.words = this.words.slice(0);

	            return clone;
	        },

	        /**
	         * Creates a word array filled with random bytes.
	         *
	         * @param {number} nBytes The number of random bytes to generate.
	         *
	         * @return {WordArray} The random word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.lib.WordArray.random(16);
	         */
	        random: function (nBytes) {
	            var words = [];

	            for (var i = 0; i < nBytes; i += 4) {
	                words.push(cryptoSecureRandomInt());
	            }

	            return new WordArray.init(words, nBytes);
	        }
	    });

	    /**
	     * Encoder namespace.
	     */
	    var C_enc = C.enc = {};

	    /**
	     * Hex encoding strategy.
	     */
	    var Hex = C_enc.Hex = {
	        /**
	         * Converts a word array to a hex string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @return {string} The hex string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var hexString = CryptoJS.enc.Hex.stringify(wordArray);
	         */
	        stringify: function (wordArray) {
	            // Shortcuts
	            var words = wordArray.words;
	            var sigBytes = wordArray.sigBytes;

	            // Convert
	            var hexChars = [];
	            for (var i = 0; i < sigBytes; i++) {
	                var bite = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
	                hexChars.push((bite >>> 4).toString(16));
	                hexChars.push((bite & 0x0f).toString(16));
	            }

	            return hexChars.join('');
	        },

	        /**
	         * Converts a hex string to a word array.
	         *
	         * @param {string} hexStr The hex string.
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Hex.parse(hexString);
	         */
	        parse: function (hexStr) {
	            // Shortcut
	            var hexStrLength = hexStr.length;

	            // Convert
	            var words = [];
	            for (var i = 0; i < hexStrLength; i += 2) {
	                words[i >>> 3] |= parseInt(hexStr.substr(i, 2), 16) << (24 - (i % 8) * 4);
	            }

	            return new WordArray.init(words, hexStrLength / 2);
	        }
	    };

	    /**
	     * Latin1 encoding strategy.
	     */
	    var Latin1 = C_enc.Latin1 = {
	        /**
	         * Converts a word array to a Latin1 string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @return {string} The Latin1 string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var latin1String = CryptoJS.enc.Latin1.stringify(wordArray);
	         */
	        stringify: function (wordArray) {
	            // Shortcuts
	            var words = wordArray.words;
	            var sigBytes = wordArray.sigBytes;

	            // Convert
	            var latin1Chars = [];
	            for (var i = 0; i < sigBytes; i++) {
	                var bite = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
	                latin1Chars.push(String.fromCharCode(bite));
	            }

	            return latin1Chars.join('');
	        },

	        /**
	         * Converts a Latin1 string to a word array.
	         *
	         * @param {string} latin1Str The Latin1 string.
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Latin1.parse(latin1String);
	         */
	        parse: function (latin1Str) {
	            // Shortcut
	            var latin1StrLength = latin1Str.length;

	            // Convert
	            var words = [];
	            for (var i = 0; i < latin1StrLength; i++) {
	                words[i >>> 2] |= (latin1Str.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
	            }

	            return new WordArray.init(words, latin1StrLength);
	        }
	    };

	    /**
	     * UTF-8 encoding strategy.
	     */
	    var Utf8 = C_enc.Utf8 = {
	        /**
	         * Converts a word array to a UTF-8 string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @return {string} The UTF-8 string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var utf8String = CryptoJS.enc.Utf8.stringify(wordArray);
	         */
	        stringify: function (wordArray) {
	            try {
	                return decodeURIComponent(escape(Latin1.stringify(wordArray)));
	            } catch (e) {
	                throw new Error('Malformed UTF-8 data');
	            }
	        },

	        /**
	         * Converts a UTF-8 string to a word array.
	         *
	         * @param {string} utf8Str The UTF-8 string.
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Utf8.parse(utf8String);
	         */
	        parse: function (utf8Str) {
	            return Latin1.parse(unescape(encodeURIComponent(utf8Str)));
	        }
	    };

	    /**
	     * Abstract buffered block algorithm template.
	     *
	     * The property blockSize must be implemented in a concrete subtype.
	     *
	     * @property {number} _minBufferSize The number of blocks that should be kept unprocessed in the buffer. Default: 0
	     */
	    var BufferedBlockAlgorithm = C_lib.BufferedBlockAlgorithm = Base.extend({
	        /**
	         * Resets this block algorithm's data buffer to its initial state.
	         *
	         * @example
	         *
	         *     bufferedBlockAlgorithm.reset();
	         */
	        reset: function () {
	            // Initial values
	            this._data = new WordArray.init();
	            this._nDataBytes = 0;
	        },

	        /**
	         * Adds new data to this block algorithm's buffer.
	         *
	         * @param {WordArray|string} data The data to append. Strings are converted to a WordArray using UTF-8.
	         *
	         * @example
	         *
	         *     bufferedBlockAlgorithm._append('data');
	         *     bufferedBlockAlgorithm._append(wordArray);
	         */
	        _append: function (data) {
	            // Convert string to WordArray, else assume WordArray already
	            if (typeof data == 'string') {
	                data = Utf8.parse(data);
	            }

	            // Append
	            this._data.concat(data);
	            this._nDataBytes += data.sigBytes;
	        },

	        /**
	         * Processes available data blocks.
	         *
	         * This method invokes _doProcessBlock(offset), which must be implemented by a concrete subtype.
	         *
	         * @param {boolean} doFlush Whether all blocks and partial blocks should be processed.
	         *
	         * @return {WordArray} The processed data.
	         *
	         * @example
	         *
	         *     var processedData = bufferedBlockAlgorithm._process();
	         *     var processedData = bufferedBlockAlgorithm._process(!!'flush');
	         */
	        _process: function (doFlush) {
	            var processedWords;

	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;
	            var dataSigBytes = data.sigBytes;
	            var blockSize = this.blockSize;
	            var blockSizeBytes = blockSize * 4;

	            // Count blocks ready
	            var nBlocksReady = dataSigBytes / blockSizeBytes;
	            if (doFlush) {
	                // Round up to include partial blocks
	                nBlocksReady = Math.ceil(nBlocksReady);
	            } else {
	                // Round down to include only full blocks,
	                // less the number of blocks that must remain in the buffer
	                nBlocksReady = Math.max((nBlocksReady | 0) - this._minBufferSize, 0);
	            }

	            // Count words ready
	            var nWordsReady = nBlocksReady * blockSize;

	            // Count bytes ready
	            var nBytesReady = Math.min(nWordsReady * 4, dataSigBytes);

	            // Process blocks
	            if (nWordsReady) {
	                for (var offset = 0; offset < nWordsReady; offset += blockSize) {
	                    // Perform concrete-algorithm logic
	                    this._doProcessBlock(dataWords, offset);
	                }

	                // Remove processed words
	                processedWords = dataWords.splice(0, nWordsReady);
	                data.sigBytes -= nBytesReady;
	            }

	            // Return processed words
	            return new WordArray.init(processedWords, nBytesReady);
	        },

	        /**
	         * Creates a copy of this object.
	         *
	         * @return {Object} The clone.
	         *
	         * @example
	         *
	         *     var clone = bufferedBlockAlgorithm.clone();
	         */
	        clone: function () {
	            var clone = Base.clone.call(this);
	            clone._data = this._data.clone();

	            return clone;
	        },

	        _minBufferSize: 0
	    });

	    /**
	     * Abstract hasher template.
	     *
	     * @property {number} blockSize The number of 32-bit words this hasher operates on. Default: 16 (512 bits)
	     */
	    C_lib.Hasher = BufferedBlockAlgorithm.extend({
	        /**
	         * Configuration options.
	         */
	        cfg: Base.extend(),

	        /**
	         * Initializes a newly created hasher.
	         *
	         * @param {Object} cfg (Optional) The configuration options to use for this hash computation.
	         *
	         * @example
	         *
	         *     var hasher = CryptoJS.algo.SHA256.create();
	         */
	        init: function (cfg) {
	            // Apply config defaults
	            this.cfg = this.cfg.extend(cfg);

	            // Set initial values
	            this.reset();
	        },

	        /**
	         * Resets this hasher to its initial state.
	         *
	         * @example
	         *
	         *     hasher.reset();
	         */
	        reset: function () {
	            // Reset data buffer
	            BufferedBlockAlgorithm.reset.call(this);

	            // Perform concrete-hasher logic
	            this._doReset();
	        },

	        /**
	         * Updates this hasher with a message.
	         *
	         * @param {WordArray|string} messageUpdate The message to append.
	         *
	         * @return {Hasher} This hasher.
	         *
	         * @example
	         *
	         *     hasher.update('message');
	         *     hasher.update(wordArray);
	         */
	        update: function (messageUpdate) {
	            // Append
	            this._append(messageUpdate);

	            // Update the hash
	            this._process();

	            // Chainable
	            return this;
	        },

	        /**
	         * Finalizes the hash computation.
	         * Note that the finalize operation is effectively a destructive, read-once operation.
	         *
	         * @param {WordArray|string} messageUpdate (Optional) A final message update.
	         *
	         * @return {WordArray} The hash.
	         *
	         * @example
	         *
	         *     var hash = hasher.finalize();
	         *     var hash = hasher.finalize('message');
	         *     var hash = hasher.finalize(wordArray);
	         */
	        finalize: function (messageUpdate) {
	            // Final message update
	            if (messageUpdate) {
	                this._append(messageUpdate);
	            }

	            // Perform concrete-hasher logic
	            var hash = this._doFinalize();

	            return hash;
	        },

	        blockSize: 512/32,

	        /**
	         * Creates a shortcut function to a hasher's object interface.
	         *
	         * @param {Hasher} hasher The hasher to create a helper for.
	         *
	         * @return {Function} The shortcut function.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var SHA256 = CryptoJS.lib.Hasher._createHelper(CryptoJS.algo.SHA256);
	         */
	        _createHelper: function (hasher) {
	            return function (message, cfg) {
	                return new hasher.init(cfg).finalize(message);
	            };
	        },

	        /**
	         * Creates a shortcut function to the HMAC's object interface.
	         *
	         * @param {Hasher} hasher The hasher to use in this HMAC helper.
	         *
	         * @return {Function} The shortcut function.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var HmacSHA256 = CryptoJS.lib.Hasher._createHmacHelper(CryptoJS.algo.SHA256);
	         */
	        _createHmacHelper: function (hasher) {
	            return function (message, key) {
	                return new C_algo.HMAC.init(hasher, key).finalize(message);
	            };
	        }
	    });

	    /**
	     * Algorithm namespace.
	     */
	    var C_algo = C.algo = {};

	    return C;
	}(Math));


	return CryptoJS;

}));
}(core));

var x64Core = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function (undefined$1) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var Base = C_lib.Base;
	    var X32WordArray = C_lib.WordArray;

	    /**
	     * x64 namespace.
	     */
	    var C_x64 = C.x64 = {};

	    /**
	     * A 64-bit word.
	     */
	    C_x64.Word = Base.extend({
	        /**
	         * Initializes a newly created 64-bit word.
	         *
	         * @param {number} high The high 32 bits.
	         * @param {number} low The low 32 bits.
	         *
	         * @example
	         *
	         *     var x64Word = CryptoJS.x64.Word.create(0x00010203, 0x04050607);
	         */
	        init: function (high, low) {
	            this.high = high;
	            this.low = low;
	        }

	        /**
	         * Bitwise NOTs this word.
	         *
	         * @return {X64Word} A new x64-Word object after negating.
	         *
	         * @example
	         *
	         *     var negated = x64Word.not();
	         */
	        // not: function () {
	            // var high = ~this.high;
	            // var low = ~this.low;

	            // return X64Word.create(high, low);
	        // },

	        /**
	         * Bitwise ANDs this word with the passed word.
	         *
	         * @param {X64Word} word The x64-Word to AND with this word.
	         *
	         * @return {X64Word} A new x64-Word object after ANDing.
	         *
	         * @example
	         *
	         *     var anded = x64Word.and(anotherX64Word);
	         */
	        // and: function (word) {
	            // var high = this.high & word.high;
	            // var low = this.low & word.low;

	            // return X64Word.create(high, low);
	        // },

	        /**
	         * Bitwise ORs this word with the passed word.
	         *
	         * @param {X64Word} word The x64-Word to OR with this word.
	         *
	         * @return {X64Word} A new x64-Word object after ORing.
	         *
	         * @example
	         *
	         *     var ored = x64Word.or(anotherX64Word);
	         */
	        // or: function (word) {
	            // var high = this.high | word.high;
	            // var low = this.low | word.low;

	            // return X64Word.create(high, low);
	        // },

	        /**
	         * Bitwise XORs this word with the passed word.
	         *
	         * @param {X64Word} word The x64-Word to XOR with this word.
	         *
	         * @return {X64Word} A new x64-Word object after XORing.
	         *
	         * @example
	         *
	         *     var xored = x64Word.xor(anotherX64Word);
	         */
	        // xor: function (word) {
	            // var high = this.high ^ word.high;
	            // var low = this.low ^ word.low;

	            // return X64Word.create(high, low);
	        // },

	        /**
	         * Shifts this word n bits to the left.
	         *
	         * @param {number} n The number of bits to shift.
	         *
	         * @return {X64Word} A new x64-Word object after shifting.
	         *
	         * @example
	         *
	         *     var shifted = x64Word.shiftL(25);
	         */
	        // shiftL: function (n) {
	            // if (n < 32) {
	                // var high = (this.high << n) | (this.low >>> (32 - n));
	                // var low = this.low << n;
	            // } else {
	                // var high = this.low << (n - 32);
	                // var low = 0;
	            // }

	            // return X64Word.create(high, low);
	        // },

	        /**
	         * Shifts this word n bits to the right.
	         *
	         * @param {number} n The number of bits to shift.
	         *
	         * @return {X64Word} A new x64-Word object after shifting.
	         *
	         * @example
	         *
	         *     var shifted = x64Word.shiftR(7);
	         */
	        // shiftR: function (n) {
	            // if (n < 32) {
	                // var low = (this.low >>> n) | (this.high << (32 - n));
	                // var high = this.high >>> n;
	            // } else {
	                // var low = this.high >>> (n - 32);
	                // var high = 0;
	            // }

	            // return X64Word.create(high, low);
	        // },

	        /**
	         * Rotates this word n bits to the left.
	         *
	         * @param {number} n The number of bits to rotate.
	         *
	         * @return {X64Word} A new x64-Word object after rotating.
	         *
	         * @example
	         *
	         *     var rotated = x64Word.rotL(25);
	         */
	        // rotL: function (n) {
	            // return this.shiftL(n).or(this.shiftR(64 - n));
	        // },

	        /**
	         * Rotates this word n bits to the right.
	         *
	         * @param {number} n The number of bits to rotate.
	         *
	         * @return {X64Word} A new x64-Word object after rotating.
	         *
	         * @example
	         *
	         *     var rotated = x64Word.rotR(7);
	         */
	        // rotR: function (n) {
	            // return this.shiftR(n).or(this.shiftL(64 - n));
	        // },

	        /**
	         * Adds this word with the passed word.
	         *
	         * @param {X64Word} word The x64-Word to add with this word.
	         *
	         * @return {X64Word} A new x64-Word object after adding.
	         *
	         * @example
	         *
	         *     var added = x64Word.add(anotherX64Word);
	         */
	        // add: function (word) {
	            // var low = (this.low + word.low) | 0;
	            // var carry = (low >>> 0) < (this.low >>> 0) ? 1 : 0;
	            // var high = (this.high + word.high + carry) | 0;

	            // return X64Word.create(high, low);
	        // }
	    });

	    /**
	     * An array of 64-bit words.
	     *
	     * @property {Array} words The array of CryptoJS.x64.Word objects.
	     * @property {number} sigBytes The number of significant bytes in this word array.
	     */
	    C_x64.WordArray = Base.extend({
	        /**
	         * Initializes a newly created word array.
	         *
	         * @param {Array} words (Optional) An array of CryptoJS.x64.Word objects.
	         * @param {number} sigBytes (Optional) The number of significant bytes in the words.
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.x64.WordArray.create();
	         *
	         *     var wordArray = CryptoJS.x64.WordArray.create([
	         *         CryptoJS.x64.Word.create(0x00010203, 0x04050607),
	         *         CryptoJS.x64.Word.create(0x18191a1b, 0x1c1d1e1f)
	         *     ]);
	         *
	         *     var wordArray = CryptoJS.x64.WordArray.create([
	         *         CryptoJS.x64.Word.create(0x00010203, 0x04050607),
	         *         CryptoJS.x64.Word.create(0x18191a1b, 0x1c1d1e1f)
	         *     ], 10);
	         */
	        init: function (words, sigBytes) {
	            words = this.words = words || [];

	            if (sigBytes != undefined$1) {
	                this.sigBytes = sigBytes;
	            } else {
	                this.sigBytes = words.length * 8;
	            }
	        },

	        /**
	         * Converts this 64-bit word array to a 32-bit word array.
	         *
	         * @return {CryptoJS.lib.WordArray} This word array's data as a 32-bit word array.
	         *
	         * @example
	         *
	         *     var x32WordArray = x64WordArray.toX32();
	         */
	        toX32: function () {
	            // Shortcuts
	            var x64Words = this.words;
	            var x64WordsLength = x64Words.length;

	            // Convert
	            var x32Words = [];
	            for (var i = 0; i < x64WordsLength; i++) {
	                var x64Word = x64Words[i];
	                x32Words.push(x64Word.high);
	                x32Words.push(x64Word.low);
	            }

	            return X32WordArray.create(x32Words, this.sigBytes);
	        },

	        /**
	         * Creates a copy of this word array.
	         *
	         * @return {X64WordArray} The clone.
	         *
	         * @example
	         *
	         *     var clone = x64WordArray.clone();
	         */
	        clone: function () {
	            var clone = Base.clone.call(this);

	            // Clone "words" array
	            var words = clone.words = this.words.slice(0);

	            // Clone each X64Word object
	            var wordsLength = words.length;
	            for (var i = 0; i < wordsLength; i++) {
	                words[i] = words[i].clone();
	            }

	            return clone;
	        }
	    });
	}());


	return CryptoJS;

}));
}(x64Core));

var libTypedarrays = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Check if typed arrays are supported
	    if (typeof ArrayBuffer != 'function') {
	        return;
	    }

	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;

	    // Reference original init
	    var superInit = WordArray.init;

	    // Augment WordArray.init to handle typed arrays
	    var subInit = WordArray.init = function (typedArray) {
	        // Convert buffers to uint8
	        if (typedArray instanceof ArrayBuffer) {
	            typedArray = new Uint8Array(typedArray);
	        }

	        // Convert other array views to uint8
	        if (
	            typedArray instanceof Int8Array ||
	            (typeof Uint8ClampedArray !== "undefined" && typedArray instanceof Uint8ClampedArray) ||
	            typedArray instanceof Int16Array ||
	            typedArray instanceof Uint16Array ||
	            typedArray instanceof Int32Array ||
	            typedArray instanceof Uint32Array ||
	            typedArray instanceof Float32Array ||
	            typedArray instanceof Float64Array
	        ) {
	            typedArray = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
	        }

	        // Handle Uint8Array
	        if (typedArray instanceof Uint8Array) {
	            // Shortcut
	            var typedArrayByteLength = typedArray.byteLength;

	            // Extract bytes
	            var words = [];
	            for (var i = 0; i < typedArrayByteLength; i++) {
	                words[i >>> 2] |= typedArray[i] << (24 - (i % 4) * 8);
	            }

	            // Initialize this word array
	            superInit.call(this, words, typedArrayByteLength);
	        } else {
	            // Else call normal init
	            superInit.apply(this, arguments);
	        }
	    };

	    subInit.prototype = WordArray;
	}());


	return CryptoJS.lib.WordArray;

}));
}(libTypedarrays));

var encUtf16 = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var C_enc = C.enc;

	    /**
	     * UTF-16 BE encoding strategy.
	     */
	    C_enc.Utf16 = C_enc.Utf16BE = {
	        /**
	         * Converts a word array to a UTF-16 BE string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @return {string} The UTF-16 BE string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var utf16String = CryptoJS.enc.Utf16.stringify(wordArray);
	         */
	        stringify: function (wordArray) {
	            // Shortcuts
	            var words = wordArray.words;
	            var sigBytes = wordArray.sigBytes;

	            // Convert
	            var utf16Chars = [];
	            for (var i = 0; i < sigBytes; i += 2) {
	                var codePoint = (words[i >>> 2] >>> (16 - (i % 4) * 8)) & 0xffff;
	                utf16Chars.push(String.fromCharCode(codePoint));
	            }

	            return utf16Chars.join('');
	        },

	        /**
	         * Converts a UTF-16 BE string to a word array.
	         *
	         * @param {string} utf16Str The UTF-16 BE string.
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Utf16.parse(utf16String);
	         */
	        parse: function (utf16Str) {
	            // Shortcut
	            var utf16StrLength = utf16Str.length;

	            // Convert
	            var words = [];
	            for (var i = 0; i < utf16StrLength; i++) {
	                words[i >>> 1] |= utf16Str.charCodeAt(i) << (16 - (i % 2) * 16);
	            }

	            return WordArray.create(words, utf16StrLength * 2);
	        }
	    };

	    /**
	     * UTF-16 LE encoding strategy.
	     */
	    C_enc.Utf16LE = {
	        /**
	         * Converts a word array to a UTF-16 LE string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @return {string} The UTF-16 LE string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var utf16Str = CryptoJS.enc.Utf16LE.stringify(wordArray);
	         */
	        stringify: function (wordArray) {
	            // Shortcuts
	            var words = wordArray.words;
	            var sigBytes = wordArray.sigBytes;

	            // Convert
	            var utf16Chars = [];
	            for (var i = 0; i < sigBytes; i += 2) {
	                var codePoint = swapEndian((words[i >>> 2] >>> (16 - (i % 4) * 8)) & 0xffff);
	                utf16Chars.push(String.fromCharCode(codePoint));
	            }

	            return utf16Chars.join('');
	        },

	        /**
	         * Converts a UTF-16 LE string to a word array.
	         *
	         * @param {string} utf16Str The UTF-16 LE string.
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Utf16LE.parse(utf16Str);
	         */
	        parse: function (utf16Str) {
	            // Shortcut
	            var utf16StrLength = utf16Str.length;

	            // Convert
	            var words = [];
	            for (var i = 0; i < utf16StrLength; i++) {
	                words[i >>> 1] |= swapEndian(utf16Str.charCodeAt(i) << (16 - (i % 2) * 16));
	            }

	            return WordArray.create(words, utf16StrLength * 2);
	        }
	    };

	    function swapEndian(word) {
	        return ((word << 8) & 0xff00ff00) | ((word >>> 8) & 0x00ff00ff);
	    }
	}());


	return CryptoJS.enc.Utf16;

}));
}(encUtf16));

var encBase64 = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var C_enc = C.enc;

	    /**
	     * Base64 encoding strategy.
	     */
	    C_enc.Base64 = {
	        /**
	         * Converts a word array to a Base64 string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @return {string} The Base64 string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var base64String = CryptoJS.enc.Base64.stringify(wordArray);
	         */
	        stringify: function (wordArray) {
	            // Shortcuts
	            var words = wordArray.words;
	            var sigBytes = wordArray.sigBytes;
	            var map = this._map;

	            // Clamp excess bits
	            wordArray.clamp();

	            // Convert
	            var base64Chars = [];
	            for (var i = 0; i < sigBytes; i += 3) {
	                var byte1 = (words[i >>> 2]       >>> (24 - (i % 4) * 8))       & 0xff;
	                var byte2 = (words[(i + 1) >>> 2] >>> (24 - ((i + 1) % 4) * 8)) & 0xff;
	                var byte3 = (words[(i + 2) >>> 2] >>> (24 - ((i + 2) % 4) * 8)) & 0xff;

	                var triplet = (byte1 << 16) | (byte2 << 8) | byte3;

	                for (var j = 0; (j < 4) && (i + j * 0.75 < sigBytes); j++) {
	                    base64Chars.push(map.charAt((triplet >>> (6 * (3 - j))) & 0x3f));
	                }
	            }

	            // Add padding
	            var paddingChar = map.charAt(64);
	            if (paddingChar) {
	                while (base64Chars.length % 4) {
	                    base64Chars.push(paddingChar);
	                }
	            }

	            return base64Chars.join('');
	        },

	        /**
	         * Converts a Base64 string to a word array.
	         *
	         * @param {string} base64Str The Base64 string.
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Base64.parse(base64String);
	         */
	        parse: function (base64Str) {
	            // Shortcuts
	            var base64StrLength = base64Str.length;
	            var map = this._map;
	            var reverseMap = this._reverseMap;

	            if (!reverseMap) {
	                    reverseMap = this._reverseMap = [];
	                    for (var j = 0; j < map.length; j++) {
	                        reverseMap[map.charCodeAt(j)] = j;
	                    }
	            }

	            // Ignore padding
	            var paddingChar = map.charAt(64);
	            if (paddingChar) {
	                var paddingIndex = base64Str.indexOf(paddingChar);
	                if (paddingIndex !== -1) {
	                    base64StrLength = paddingIndex;
	                }
	            }

	            // Convert
	            return parseLoop(base64Str, base64StrLength, reverseMap);

	        },

	        _map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/='
	    };

	    function parseLoop(base64Str, base64StrLength, reverseMap) {
	      var words = [];
	      var nBytes = 0;
	      for (var i = 0; i < base64StrLength; i++) {
	          if (i % 4) {
	              var bits1 = reverseMap[base64Str.charCodeAt(i - 1)] << ((i % 4) * 2);
	              var bits2 = reverseMap[base64Str.charCodeAt(i)] >>> (6 - (i % 4) * 2);
	              var bitsCombined = bits1 | bits2;
	              words[nBytes >>> 2] |= bitsCombined << (24 - (nBytes % 4) * 8);
	              nBytes++;
	          }
	      }
	      return WordArray.create(words, nBytes);
	    }
	}());


	return CryptoJS.enc.Base64;

}));
}(encBase64));

var encBase64url = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var C_enc = C.enc;

	    /**
	     * Base64url encoding strategy.
	     */
	    C_enc.Base64url = {
	        /**
	         * Converts a word array to a Base64url string.
	         *
	         * @param {WordArray} wordArray The word array.
	         *
	         * @param {boolean} urlSafe Whether to use url safe
	         *
	         * @return {string} The Base64url string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var base64String = CryptoJS.enc.Base64url.stringify(wordArray);
	         */
	        stringify: function (wordArray, urlSafe=true) {
	            // Shortcuts
	            var words = wordArray.words;
	            var sigBytes = wordArray.sigBytes;
	            var map = urlSafe ? this._safe_map : this._map;

	            // Clamp excess bits
	            wordArray.clamp();

	            // Convert
	            var base64Chars = [];
	            for (var i = 0; i < sigBytes; i += 3) {
	                var byte1 = (words[i >>> 2]       >>> (24 - (i % 4) * 8))       & 0xff;
	                var byte2 = (words[(i + 1) >>> 2] >>> (24 - ((i + 1) % 4) * 8)) & 0xff;
	                var byte3 = (words[(i + 2) >>> 2] >>> (24 - ((i + 2) % 4) * 8)) & 0xff;

	                var triplet = (byte1 << 16) | (byte2 << 8) | byte3;

	                for (var j = 0; (j < 4) && (i + j * 0.75 < sigBytes); j++) {
	                    base64Chars.push(map.charAt((triplet >>> (6 * (3 - j))) & 0x3f));
	                }
	            }

	            // Add padding
	            var paddingChar = map.charAt(64);
	            if (paddingChar) {
	                while (base64Chars.length % 4) {
	                    base64Chars.push(paddingChar);
	                }
	            }

	            return base64Chars.join('');
	        },

	        /**
	         * Converts a Base64url string to a word array.
	         *
	         * @param {string} base64Str The Base64url string.
	         *
	         * @param {boolean} urlSafe Whether to use url safe
	         *
	         * @return {WordArray} The word array.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var wordArray = CryptoJS.enc.Base64url.parse(base64String);
	         */
	        parse: function (base64Str, urlSafe=true) {
	            // Shortcuts
	            var base64StrLength = base64Str.length;
	            var map = urlSafe ? this._safe_map : this._map;
	            var reverseMap = this._reverseMap;

	            if (!reverseMap) {
	                reverseMap = this._reverseMap = [];
	                for (var j = 0; j < map.length; j++) {
	                    reverseMap[map.charCodeAt(j)] = j;
	                }
	            }

	            // Ignore padding
	            var paddingChar = map.charAt(64);
	            if (paddingChar) {
	                var paddingIndex = base64Str.indexOf(paddingChar);
	                if (paddingIndex !== -1) {
	                    base64StrLength = paddingIndex;
	                }
	            }

	            // Convert
	            return parseLoop(base64Str, base64StrLength, reverseMap);

	        },

	        _map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=',
	        _safe_map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
	    };

	    function parseLoop(base64Str, base64StrLength, reverseMap) {
	        var words = [];
	        var nBytes = 0;
	        for (var i = 0; i < base64StrLength; i++) {
	            if (i % 4) {
	                var bits1 = reverseMap[base64Str.charCodeAt(i - 1)] << ((i % 4) * 2);
	                var bits2 = reverseMap[base64Str.charCodeAt(i)] >>> (6 - (i % 4) * 2);
	                var bitsCombined = bits1 | bits2;
	                words[nBytes >>> 2] |= bitsCombined << (24 - (nBytes % 4) * 8);
	                nBytes++;
	            }
	        }
	        return WordArray.create(words, nBytes);
	    }
	}());

	return CryptoJS.enc.Base64url;

}));
}(encBase64url));

var md5 = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function (Math) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var Hasher = C_lib.Hasher;
	    var C_algo = C.algo;

	    // Constants table
	    var T = [];

	    // Compute constants
	    (function () {
	        for (var i = 0; i < 64; i++) {
	            T[i] = (Math.abs(Math.sin(i + 1)) * 0x100000000) | 0;
	        }
	    }());

	    /**
	     * MD5 hash algorithm.
	     */
	    var MD5 = C_algo.MD5 = Hasher.extend({
	        _doReset: function () {
	            this._hash = new WordArray.init([
	                0x67452301, 0xefcdab89,
	                0x98badcfe, 0x10325476
	            ]);
	        },

	        _doProcessBlock: function (M, offset) {
	            // Swap endian
	            for (var i = 0; i < 16; i++) {
	                // Shortcuts
	                var offset_i = offset + i;
	                var M_offset_i = M[offset_i];

	                M[offset_i] = (
	                    (((M_offset_i << 8)  | (M_offset_i >>> 24)) & 0x00ff00ff) |
	                    (((M_offset_i << 24) | (M_offset_i >>> 8))  & 0xff00ff00)
	                );
	            }

	            // Shortcuts
	            var H = this._hash.words;

	            var M_offset_0  = M[offset + 0];
	            var M_offset_1  = M[offset + 1];
	            var M_offset_2  = M[offset + 2];
	            var M_offset_3  = M[offset + 3];
	            var M_offset_4  = M[offset + 4];
	            var M_offset_5  = M[offset + 5];
	            var M_offset_6  = M[offset + 6];
	            var M_offset_7  = M[offset + 7];
	            var M_offset_8  = M[offset + 8];
	            var M_offset_9  = M[offset + 9];
	            var M_offset_10 = M[offset + 10];
	            var M_offset_11 = M[offset + 11];
	            var M_offset_12 = M[offset + 12];
	            var M_offset_13 = M[offset + 13];
	            var M_offset_14 = M[offset + 14];
	            var M_offset_15 = M[offset + 15];

	            // Working varialbes
	            var a = H[0];
	            var b = H[1];
	            var c = H[2];
	            var d = H[3];

	            // Computation
	            a = FF(a, b, c, d, M_offset_0,  7,  T[0]);
	            d = FF(d, a, b, c, M_offset_1,  12, T[1]);
	            c = FF(c, d, a, b, M_offset_2,  17, T[2]);
	            b = FF(b, c, d, a, M_offset_3,  22, T[3]);
	            a = FF(a, b, c, d, M_offset_4,  7,  T[4]);
	            d = FF(d, a, b, c, M_offset_5,  12, T[5]);
	            c = FF(c, d, a, b, M_offset_6,  17, T[6]);
	            b = FF(b, c, d, a, M_offset_7,  22, T[7]);
	            a = FF(a, b, c, d, M_offset_8,  7,  T[8]);
	            d = FF(d, a, b, c, M_offset_9,  12, T[9]);
	            c = FF(c, d, a, b, M_offset_10, 17, T[10]);
	            b = FF(b, c, d, a, M_offset_11, 22, T[11]);
	            a = FF(a, b, c, d, M_offset_12, 7,  T[12]);
	            d = FF(d, a, b, c, M_offset_13, 12, T[13]);
	            c = FF(c, d, a, b, M_offset_14, 17, T[14]);
	            b = FF(b, c, d, a, M_offset_15, 22, T[15]);

	            a = GG(a, b, c, d, M_offset_1,  5,  T[16]);
	            d = GG(d, a, b, c, M_offset_6,  9,  T[17]);
	            c = GG(c, d, a, b, M_offset_11, 14, T[18]);
	            b = GG(b, c, d, a, M_offset_0,  20, T[19]);
	            a = GG(a, b, c, d, M_offset_5,  5,  T[20]);
	            d = GG(d, a, b, c, M_offset_10, 9,  T[21]);
	            c = GG(c, d, a, b, M_offset_15, 14, T[22]);
	            b = GG(b, c, d, a, M_offset_4,  20, T[23]);
	            a = GG(a, b, c, d, M_offset_9,  5,  T[24]);
	            d = GG(d, a, b, c, M_offset_14, 9,  T[25]);
	            c = GG(c, d, a, b, M_offset_3,  14, T[26]);
	            b = GG(b, c, d, a, M_offset_8,  20, T[27]);
	            a = GG(a, b, c, d, M_offset_13, 5,  T[28]);
	            d = GG(d, a, b, c, M_offset_2,  9,  T[29]);
	            c = GG(c, d, a, b, M_offset_7,  14, T[30]);
	            b = GG(b, c, d, a, M_offset_12, 20, T[31]);

	            a = HH(a, b, c, d, M_offset_5,  4,  T[32]);
	            d = HH(d, a, b, c, M_offset_8,  11, T[33]);
	            c = HH(c, d, a, b, M_offset_11, 16, T[34]);
	            b = HH(b, c, d, a, M_offset_14, 23, T[35]);
	            a = HH(a, b, c, d, M_offset_1,  4,  T[36]);
	            d = HH(d, a, b, c, M_offset_4,  11, T[37]);
	            c = HH(c, d, a, b, M_offset_7,  16, T[38]);
	            b = HH(b, c, d, a, M_offset_10, 23, T[39]);
	            a = HH(a, b, c, d, M_offset_13, 4,  T[40]);
	            d = HH(d, a, b, c, M_offset_0,  11, T[41]);
	            c = HH(c, d, a, b, M_offset_3,  16, T[42]);
	            b = HH(b, c, d, a, M_offset_6,  23, T[43]);
	            a = HH(a, b, c, d, M_offset_9,  4,  T[44]);
	            d = HH(d, a, b, c, M_offset_12, 11, T[45]);
	            c = HH(c, d, a, b, M_offset_15, 16, T[46]);
	            b = HH(b, c, d, a, M_offset_2,  23, T[47]);

	            a = II(a, b, c, d, M_offset_0,  6,  T[48]);
	            d = II(d, a, b, c, M_offset_7,  10, T[49]);
	            c = II(c, d, a, b, M_offset_14, 15, T[50]);
	            b = II(b, c, d, a, M_offset_5,  21, T[51]);
	            a = II(a, b, c, d, M_offset_12, 6,  T[52]);
	            d = II(d, a, b, c, M_offset_3,  10, T[53]);
	            c = II(c, d, a, b, M_offset_10, 15, T[54]);
	            b = II(b, c, d, a, M_offset_1,  21, T[55]);
	            a = II(a, b, c, d, M_offset_8,  6,  T[56]);
	            d = II(d, a, b, c, M_offset_15, 10, T[57]);
	            c = II(c, d, a, b, M_offset_6,  15, T[58]);
	            b = II(b, c, d, a, M_offset_13, 21, T[59]);
	            a = II(a, b, c, d, M_offset_4,  6,  T[60]);
	            d = II(d, a, b, c, M_offset_11, 10, T[61]);
	            c = II(c, d, a, b, M_offset_2,  15, T[62]);
	            b = II(b, c, d, a, M_offset_9,  21, T[63]);

	            // Intermediate hash value
	            H[0] = (H[0] + a) | 0;
	            H[1] = (H[1] + b) | 0;
	            H[2] = (H[2] + c) | 0;
	            H[3] = (H[3] + d) | 0;
	        },

	        _doFinalize: function () {
	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;

	            var nBitsTotal = this._nDataBytes * 8;
	            var nBitsLeft = data.sigBytes * 8;

	            // Add padding
	            dataWords[nBitsLeft >>> 5] |= 0x80 << (24 - nBitsLeft % 32);

	            var nBitsTotalH = Math.floor(nBitsTotal / 0x100000000);
	            var nBitsTotalL = nBitsTotal;
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 15] = (
	                (((nBitsTotalH << 8)  | (nBitsTotalH >>> 24)) & 0x00ff00ff) |
	                (((nBitsTotalH << 24) | (nBitsTotalH >>> 8))  & 0xff00ff00)
	            );
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 14] = (
	                (((nBitsTotalL << 8)  | (nBitsTotalL >>> 24)) & 0x00ff00ff) |
	                (((nBitsTotalL << 24) | (nBitsTotalL >>> 8))  & 0xff00ff00)
	            );

	            data.sigBytes = (dataWords.length + 1) * 4;

	            // Hash final blocks
	            this._process();

	            // Shortcuts
	            var hash = this._hash;
	            var H = hash.words;

	            // Swap endian
	            for (var i = 0; i < 4; i++) {
	                // Shortcut
	                var H_i = H[i];

	                H[i] = (((H_i << 8)  | (H_i >>> 24)) & 0x00ff00ff) |
	                       (((H_i << 24) | (H_i >>> 8))  & 0xff00ff00);
	            }

	            // Return final computed hash
	            return hash;
	        },

	        clone: function () {
	            var clone = Hasher.clone.call(this);
	            clone._hash = this._hash.clone();

	            return clone;
	        }
	    });

	    function FF(a, b, c, d, x, s, t) {
	        var n = a + ((b & c) | (~b & d)) + x + t;
	        return ((n << s) | (n >>> (32 - s))) + b;
	    }

	    function GG(a, b, c, d, x, s, t) {
	        var n = a + ((b & d) | (c & ~d)) + x + t;
	        return ((n << s) | (n >>> (32 - s))) + b;
	    }

	    function HH(a, b, c, d, x, s, t) {
	        var n = a + (b ^ c ^ d) + x + t;
	        return ((n << s) | (n >>> (32 - s))) + b;
	    }

	    function II(a, b, c, d, x, s, t) {
	        var n = a + (c ^ (b | ~d)) + x + t;
	        return ((n << s) | (n >>> (32 - s))) + b;
	    }

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.MD5('message');
	     *     var hash = CryptoJS.MD5(wordArray);
	     */
	    C.MD5 = Hasher._createHelper(MD5);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacMD5(message, key);
	     */
	    C.HmacMD5 = Hasher._createHmacHelper(MD5);
	}(Math));


	return CryptoJS.MD5;

}));
}(md5));

var sha1 = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var Hasher = C_lib.Hasher;
	    var C_algo = C.algo;

	    // Reusable object
	    var W = [];

	    /**
	     * SHA-1 hash algorithm.
	     */
	    var SHA1 = C_algo.SHA1 = Hasher.extend({
	        _doReset: function () {
	            this._hash = new WordArray.init([
	                0x67452301, 0xefcdab89,
	                0x98badcfe, 0x10325476,
	                0xc3d2e1f0
	            ]);
	        },

	        _doProcessBlock: function (M, offset) {
	            // Shortcut
	            var H = this._hash.words;

	            // Working variables
	            var a = H[0];
	            var b = H[1];
	            var c = H[2];
	            var d = H[3];
	            var e = H[4];

	            // Computation
	            for (var i = 0; i < 80; i++) {
	                if (i < 16) {
	                    W[i] = M[offset + i] | 0;
	                } else {
	                    var n = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16];
	                    W[i] = (n << 1) | (n >>> 31);
	                }

	                var t = ((a << 5) | (a >>> 27)) + e + W[i];
	                if (i < 20) {
	                    t += ((b & c) | (~b & d)) + 0x5a827999;
	                } else if (i < 40) {
	                    t += (b ^ c ^ d) + 0x6ed9eba1;
	                } else if (i < 60) {
	                    t += ((b & c) | (b & d) | (c & d)) - 0x70e44324;
	                } else /* if (i < 80) */ {
	                    t += (b ^ c ^ d) - 0x359d3e2a;
	                }

	                e = d;
	                d = c;
	                c = (b << 30) | (b >>> 2);
	                b = a;
	                a = t;
	            }

	            // Intermediate hash value
	            H[0] = (H[0] + a) | 0;
	            H[1] = (H[1] + b) | 0;
	            H[2] = (H[2] + c) | 0;
	            H[3] = (H[3] + d) | 0;
	            H[4] = (H[4] + e) | 0;
	        },

	        _doFinalize: function () {
	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;

	            var nBitsTotal = this._nDataBytes * 8;
	            var nBitsLeft = data.sigBytes * 8;

	            // Add padding
	            dataWords[nBitsLeft >>> 5] |= 0x80 << (24 - nBitsLeft % 32);
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 14] = Math.floor(nBitsTotal / 0x100000000);
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 15] = nBitsTotal;
	            data.sigBytes = dataWords.length * 4;

	            // Hash final blocks
	            this._process();

	            // Return final computed hash
	            return this._hash;
	        },

	        clone: function () {
	            var clone = Hasher.clone.call(this);
	            clone._hash = this._hash.clone();

	            return clone;
	        }
	    });

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.SHA1('message');
	     *     var hash = CryptoJS.SHA1(wordArray);
	     */
	    C.SHA1 = Hasher._createHelper(SHA1);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacSHA1(message, key);
	     */
	    C.HmacSHA1 = Hasher._createHmacHelper(SHA1);
	}());


	return CryptoJS.SHA1;

}));
}(sha1));

var sha256 = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function (Math) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var Hasher = C_lib.Hasher;
	    var C_algo = C.algo;

	    // Initialization and round constants tables
	    var H = [];
	    var K = [];

	    // Compute constants
	    (function () {
	        function isPrime(n) {
	            var sqrtN = Math.sqrt(n);
	            for (var factor = 2; factor <= sqrtN; factor++) {
	                if (!(n % factor)) {
	                    return false;
	                }
	            }

	            return true;
	        }

	        function getFractionalBits(n) {
	            return ((n - (n | 0)) * 0x100000000) | 0;
	        }

	        var n = 2;
	        var nPrime = 0;
	        while (nPrime < 64) {
	            if (isPrime(n)) {
	                if (nPrime < 8) {
	                    H[nPrime] = getFractionalBits(Math.pow(n, 1 / 2));
	                }
	                K[nPrime] = getFractionalBits(Math.pow(n, 1 / 3));

	                nPrime++;
	            }

	            n++;
	        }
	    }());

	    // Reusable object
	    var W = [];

	    /**
	     * SHA-256 hash algorithm.
	     */
	    var SHA256 = C_algo.SHA256 = Hasher.extend({
	        _doReset: function () {
	            this._hash = new WordArray.init(H.slice(0));
	        },

	        _doProcessBlock: function (M, offset) {
	            // Shortcut
	            var H = this._hash.words;

	            // Working variables
	            var a = H[0];
	            var b = H[1];
	            var c = H[2];
	            var d = H[3];
	            var e = H[4];
	            var f = H[5];
	            var g = H[6];
	            var h = H[7];

	            // Computation
	            for (var i = 0; i < 64; i++) {
	                if (i < 16) {
	                    W[i] = M[offset + i] | 0;
	                } else {
	                    var gamma0x = W[i - 15];
	                    var gamma0  = ((gamma0x << 25) | (gamma0x >>> 7))  ^
	                                  ((gamma0x << 14) | (gamma0x >>> 18)) ^
	                                   (gamma0x >>> 3);

	                    var gamma1x = W[i - 2];
	                    var gamma1  = ((gamma1x << 15) | (gamma1x >>> 17)) ^
	                                  ((gamma1x << 13) | (gamma1x >>> 19)) ^
	                                   (gamma1x >>> 10);

	                    W[i] = gamma0 + W[i - 7] + gamma1 + W[i - 16];
	                }

	                var ch  = (e & f) ^ (~e & g);
	                var maj = (a & b) ^ (a & c) ^ (b & c);

	                var sigma0 = ((a << 30) | (a >>> 2)) ^ ((a << 19) | (a >>> 13)) ^ ((a << 10) | (a >>> 22));
	                var sigma1 = ((e << 26) | (e >>> 6)) ^ ((e << 21) | (e >>> 11)) ^ ((e << 7)  | (e >>> 25));

	                var t1 = h + sigma1 + ch + K[i] + W[i];
	                var t2 = sigma0 + maj;

	                h = g;
	                g = f;
	                f = e;
	                e = (d + t1) | 0;
	                d = c;
	                c = b;
	                b = a;
	                a = (t1 + t2) | 0;
	            }

	            // Intermediate hash value
	            H[0] = (H[0] + a) | 0;
	            H[1] = (H[1] + b) | 0;
	            H[2] = (H[2] + c) | 0;
	            H[3] = (H[3] + d) | 0;
	            H[4] = (H[4] + e) | 0;
	            H[5] = (H[5] + f) | 0;
	            H[6] = (H[6] + g) | 0;
	            H[7] = (H[7] + h) | 0;
	        },

	        _doFinalize: function () {
	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;

	            var nBitsTotal = this._nDataBytes * 8;
	            var nBitsLeft = data.sigBytes * 8;

	            // Add padding
	            dataWords[nBitsLeft >>> 5] |= 0x80 << (24 - nBitsLeft % 32);
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 14] = Math.floor(nBitsTotal / 0x100000000);
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 15] = nBitsTotal;
	            data.sigBytes = dataWords.length * 4;

	            // Hash final blocks
	            this._process();

	            // Return final computed hash
	            return this._hash;
	        },

	        clone: function () {
	            var clone = Hasher.clone.call(this);
	            clone._hash = this._hash.clone();

	            return clone;
	        }
	    });

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.SHA256('message');
	     *     var hash = CryptoJS.SHA256(wordArray);
	     */
	    C.SHA256 = Hasher._createHelper(SHA256);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacSHA256(message, key);
	     */
	    C.HmacSHA256 = Hasher._createHmacHelper(SHA256);
	}(Math));


	return CryptoJS.SHA256;

}));
}(sha256));

var sha224 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, sha256.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var C_algo = C.algo;
	    var SHA256 = C_algo.SHA256;

	    /**
	     * SHA-224 hash algorithm.
	     */
	    var SHA224 = C_algo.SHA224 = SHA256.extend({
	        _doReset: function () {
	            this._hash = new WordArray.init([
	                0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939,
	                0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4
	            ]);
	        },

	        _doFinalize: function () {
	            var hash = SHA256._doFinalize.call(this);

	            hash.sigBytes -= 4;

	            return hash;
	        }
	    });

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.SHA224('message');
	     *     var hash = CryptoJS.SHA224(wordArray);
	     */
	    C.SHA224 = SHA256._createHelper(SHA224);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacSHA224(message, key);
	     */
	    C.HmacSHA224 = SHA256._createHmacHelper(SHA224);
	}());


	return CryptoJS.SHA224;

}));
}(sha224));

var sha512 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, x64Core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var Hasher = C_lib.Hasher;
	    var C_x64 = C.x64;
	    var X64Word = C_x64.Word;
	    var X64WordArray = C_x64.WordArray;
	    var C_algo = C.algo;

	    function X64Word_create() {
	        return X64Word.create.apply(X64Word, arguments);
	    }

	    // Constants
	    var K = [
	        X64Word_create(0x428a2f98, 0xd728ae22), X64Word_create(0x71374491, 0x23ef65cd),
	        X64Word_create(0xb5c0fbcf, 0xec4d3b2f), X64Word_create(0xe9b5dba5, 0x8189dbbc),
	        X64Word_create(0x3956c25b, 0xf348b538), X64Word_create(0x59f111f1, 0xb605d019),
	        X64Word_create(0x923f82a4, 0xaf194f9b), X64Word_create(0xab1c5ed5, 0xda6d8118),
	        X64Word_create(0xd807aa98, 0xa3030242), X64Word_create(0x12835b01, 0x45706fbe),
	        X64Word_create(0x243185be, 0x4ee4b28c), X64Word_create(0x550c7dc3, 0xd5ffb4e2),
	        X64Word_create(0x72be5d74, 0xf27b896f), X64Word_create(0x80deb1fe, 0x3b1696b1),
	        X64Word_create(0x9bdc06a7, 0x25c71235), X64Word_create(0xc19bf174, 0xcf692694),
	        X64Word_create(0xe49b69c1, 0x9ef14ad2), X64Word_create(0xefbe4786, 0x384f25e3),
	        X64Word_create(0x0fc19dc6, 0x8b8cd5b5), X64Word_create(0x240ca1cc, 0x77ac9c65),
	        X64Word_create(0x2de92c6f, 0x592b0275), X64Word_create(0x4a7484aa, 0x6ea6e483),
	        X64Word_create(0x5cb0a9dc, 0xbd41fbd4), X64Word_create(0x76f988da, 0x831153b5),
	        X64Word_create(0x983e5152, 0xee66dfab), X64Word_create(0xa831c66d, 0x2db43210),
	        X64Word_create(0xb00327c8, 0x98fb213f), X64Word_create(0xbf597fc7, 0xbeef0ee4),
	        X64Word_create(0xc6e00bf3, 0x3da88fc2), X64Word_create(0xd5a79147, 0x930aa725),
	        X64Word_create(0x06ca6351, 0xe003826f), X64Word_create(0x14292967, 0x0a0e6e70),
	        X64Word_create(0x27b70a85, 0x46d22ffc), X64Word_create(0x2e1b2138, 0x5c26c926),
	        X64Word_create(0x4d2c6dfc, 0x5ac42aed), X64Word_create(0x53380d13, 0x9d95b3df),
	        X64Word_create(0x650a7354, 0x8baf63de), X64Word_create(0x766a0abb, 0x3c77b2a8),
	        X64Word_create(0x81c2c92e, 0x47edaee6), X64Word_create(0x92722c85, 0x1482353b),
	        X64Word_create(0xa2bfe8a1, 0x4cf10364), X64Word_create(0xa81a664b, 0xbc423001),
	        X64Word_create(0xc24b8b70, 0xd0f89791), X64Word_create(0xc76c51a3, 0x0654be30),
	        X64Word_create(0xd192e819, 0xd6ef5218), X64Word_create(0xd6990624, 0x5565a910),
	        X64Word_create(0xf40e3585, 0x5771202a), X64Word_create(0x106aa070, 0x32bbd1b8),
	        X64Word_create(0x19a4c116, 0xb8d2d0c8), X64Word_create(0x1e376c08, 0x5141ab53),
	        X64Word_create(0x2748774c, 0xdf8eeb99), X64Word_create(0x34b0bcb5, 0xe19b48a8),
	        X64Word_create(0x391c0cb3, 0xc5c95a63), X64Word_create(0x4ed8aa4a, 0xe3418acb),
	        X64Word_create(0x5b9cca4f, 0x7763e373), X64Word_create(0x682e6ff3, 0xd6b2b8a3),
	        X64Word_create(0x748f82ee, 0x5defb2fc), X64Word_create(0x78a5636f, 0x43172f60),
	        X64Word_create(0x84c87814, 0xa1f0ab72), X64Word_create(0x8cc70208, 0x1a6439ec),
	        X64Word_create(0x90befffa, 0x23631e28), X64Word_create(0xa4506ceb, 0xde82bde9),
	        X64Word_create(0xbef9a3f7, 0xb2c67915), X64Word_create(0xc67178f2, 0xe372532b),
	        X64Word_create(0xca273ece, 0xea26619c), X64Word_create(0xd186b8c7, 0x21c0c207),
	        X64Word_create(0xeada7dd6, 0xcde0eb1e), X64Word_create(0xf57d4f7f, 0xee6ed178),
	        X64Word_create(0x06f067aa, 0x72176fba), X64Word_create(0x0a637dc5, 0xa2c898a6),
	        X64Word_create(0x113f9804, 0xbef90dae), X64Word_create(0x1b710b35, 0x131c471b),
	        X64Word_create(0x28db77f5, 0x23047d84), X64Word_create(0x32caab7b, 0x40c72493),
	        X64Word_create(0x3c9ebe0a, 0x15c9bebc), X64Word_create(0x431d67c4, 0x9c100d4c),
	        X64Word_create(0x4cc5d4be, 0xcb3e42b6), X64Word_create(0x597f299c, 0xfc657e2a),
	        X64Word_create(0x5fcb6fab, 0x3ad6faec), X64Word_create(0x6c44198c, 0x4a475817)
	    ];

	    // Reusable objects
	    var W = [];
	    (function () {
	        for (var i = 0; i < 80; i++) {
	            W[i] = X64Word_create();
	        }
	    }());

	    /**
	     * SHA-512 hash algorithm.
	     */
	    var SHA512 = C_algo.SHA512 = Hasher.extend({
	        _doReset: function () {
	            this._hash = new X64WordArray.init([
	                new X64Word.init(0x6a09e667, 0xf3bcc908), new X64Word.init(0xbb67ae85, 0x84caa73b),
	                new X64Word.init(0x3c6ef372, 0xfe94f82b), new X64Word.init(0xa54ff53a, 0x5f1d36f1),
	                new X64Word.init(0x510e527f, 0xade682d1), new X64Word.init(0x9b05688c, 0x2b3e6c1f),
	                new X64Word.init(0x1f83d9ab, 0xfb41bd6b), new X64Word.init(0x5be0cd19, 0x137e2179)
	            ]);
	        },

	        _doProcessBlock: function (M, offset) {
	            // Shortcuts
	            var H = this._hash.words;

	            var H0 = H[0];
	            var H1 = H[1];
	            var H2 = H[2];
	            var H3 = H[3];
	            var H4 = H[4];
	            var H5 = H[5];
	            var H6 = H[6];
	            var H7 = H[7];

	            var H0h = H0.high;
	            var H0l = H0.low;
	            var H1h = H1.high;
	            var H1l = H1.low;
	            var H2h = H2.high;
	            var H2l = H2.low;
	            var H3h = H3.high;
	            var H3l = H3.low;
	            var H4h = H4.high;
	            var H4l = H4.low;
	            var H5h = H5.high;
	            var H5l = H5.low;
	            var H6h = H6.high;
	            var H6l = H6.low;
	            var H7h = H7.high;
	            var H7l = H7.low;

	            // Working variables
	            var ah = H0h;
	            var al = H0l;
	            var bh = H1h;
	            var bl = H1l;
	            var ch = H2h;
	            var cl = H2l;
	            var dh = H3h;
	            var dl = H3l;
	            var eh = H4h;
	            var el = H4l;
	            var fh = H5h;
	            var fl = H5l;
	            var gh = H6h;
	            var gl = H6l;
	            var hh = H7h;
	            var hl = H7l;

	            // Rounds
	            for (var i = 0; i < 80; i++) {
	                var Wil;
	                var Wih;

	                // Shortcut
	                var Wi = W[i];

	                // Extend message
	                if (i < 16) {
	                    Wih = Wi.high = M[offset + i * 2]     | 0;
	                    Wil = Wi.low  = M[offset + i * 2 + 1] | 0;
	                } else {
	                    // Gamma0
	                    var gamma0x  = W[i - 15];
	                    var gamma0xh = gamma0x.high;
	                    var gamma0xl = gamma0x.low;
	                    var gamma0h  = ((gamma0xh >>> 1) | (gamma0xl << 31)) ^ ((gamma0xh >>> 8) | (gamma0xl << 24)) ^ (gamma0xh >>> 7);
	                    var gamma0l  = ((gamma0xl >>> 1) | (gamma0xh << 31)) ^ ((gamma0xl >>> 8) | (gamma0xh << 24)) ^ ((gamma0xl >>> 7) | (gamma0xh << 25));

	                    // Gamma1
	                    var gamma1x  = W[i - 2];
	                    var gamma1xh = gamma1x.high;
	                    var gamma1xl = gamma1x.low;
	                    var gamma1h  = ((gamma1xh >>> 19) | (gamma1xl << 13)) ^ ((gamma1xh << 3) | (gamma1xl >>> 29)) ^ (gamma1xh >>> 6);
	                    var gamma1l  = ((gamma1xl >>> 19) | (gamma1xh << 13)) ^ ((gamma1xl << 3) | (gamma1xh >>> 29)) ^ ((gamma1xl >>> 6) | (gamma1xh << 26));

	                    // W[i] = gamma0 + W[i - 7] + gamma1 + W[i - 16]
	                    var Wi7  = W[i - 7];
	                    var Wi7h = Wi7.high;
	                    var Wi7l = Wi7.low;

	                    var Wi16  = W[i - 16];
	                    var Wi16h = Wi16.high;
	                    var Wi16l = Wi16.low;

	                    Wil = gamma0l + Wi7l;
	                    Wih = gamma0h + Wi7h + ((Wil >>> 0) < (gamma0l >>> 0) ? 1 : 0);
	                    Wil = Wil + gamma1l;
	                    Wih = Wih + gamma1h + ((Wil >>> 0) < (gamma1l >>> 0) ? 1 : 0);
	                    Wil = Wil + Wi16l;
	                    Wih = Wih + Wi16h + ((Wil >>> 0) < (Wi16l >>> 0) ? 1 : 0);

	                    Wi.high = Wih;
	                    Wi.low  = Wil;
	                }

	                var chh  = (eh & fh) ^ (~eh & gh);
	                var chl  = (el & fl) ^ (~el & gl);
	                var majh = (ah & bh) ^ (ah & ch) ^ (bh & ch);
	                var majl = (al & bl) ^ (al & cl) ^ (bl & cl);

	                var sigma0h = ((ah >>> 28) | (al << 4))  ^ ((ah << 30)  | (al >>> 2)) ^ ((ah << 25) | (al >>> 7));
	                var sigma0l = ((al >>> 28) | (ah << 4))  ^ ((al << 30)  | (ah >>> 2)) ^ ((al << 25) | (ah >>> 7));
	                var sigma1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((eh << 23) | (el >>> 9));
	                var sigma1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((el << 23) | (eh >>> 9));

	                // t1 = h + sigma1 + ch + K[i] + W[i]
	                var Ki  = K[i];
	                var Kih = Ki.high;
	                var Kil = Ki.low;

	                var t1l = hl + sigma1l;
	                var t1h = hh + sigma1h + ((t1l >>> 0) < (hl >>> 0) ? 1 : 0);
	                var t1l = t1l + chl;
	                var t1h = t1h + chh + ((t1l >>> 0) < (chl >>> 0) ? 1 : 0);
	                var t1l = t1l + Kil;
	                var t1h = t1h + Kih + ((t1l >>> 0) < (Kil >>> 0) ? 1 : 0);
	                var t1l = t1l + Wil;
	                var t1h = t1h + Wih + ((t1l >>> 0) < (Wil >>> 0) ? 1 : 0);

	                // t2 = sigma0 + maj
	                var t2l = sigma0l + majl;
	                var t2h = sigma0h + majh + ((t2l >>> 0) < (sigma0l >>> 0) ? 1 : 0);

	                // Update working variables
	                hh = gh;
	                hl = gl;
	                gh = fh;
	                gl = fl;
	                fh = eh;
	                fl = el;
	                el = (dl + t1l) | 0;
	                eh = (dh + t1h + ((el >>> 0) < (dl >>> 0) ? 1 : 0)) | 0;
	                dh = ch;
	                dl = cl;
	                ch = bh;
	                cl = bl;
	                bh = ah;
	                bl = al;
	                al = (t1l + t2l) | 0;
	                ah = (t1h + t2h + ((al >>> 0) < (t1l >>> 0) ? 1 : 0)) | 0;
	            }

	            // Intermediate hash value
	            H0l = H0.low  = (H0l + al);
	            H0.high = (H0h + ah + ((H0l >>> 0) < (al >>> 0) ? 1 : 0));
	            H1l = H1.low  = (H1l + bl);
	            H1.high = (H1h + bh + ((H1l >>> 0) < (bl >>> 0) ? 1 : 0));
	            H2l = H2.low  = (H2l + cl);
	            H2.high = (H2h + ch + ((H2l >>> 0) < (cl >>> 0) ? 1 : 0));
	            H3l = H3.low  = (H3l + dl);
	            H3.high = (H3h + dh + ((H3l >>> 0) < (dl >>> 0) ? 1 : 0));
	            H4l = H4.low  = (H4l + el);
	            H4.high = (H4h + eh + ((H4l >>> 0) < (el >>> 0) ? 1 : 0));
	            H5l = H5.low  = (H5l + fl);
	            H5.high = (H5h + fh + ((H5l >>> 0) < (fl >>> 0) ? 1 : 0));
	            H6l = H6.low  = (H6l + gl);
	            H6.high = (H6h + gh + ((H6l >>> 0) < (gl >>> 0) ? 1 : 0));
	            H7l = H7.low  = (H7l + hl);
	            H7.high = (H7h + hh + ((H7l >>> 0) < (hl >>> 0) ? 1 : 0));
	        },

	        _doFinalize: function () {
	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;

	            var nBitsTotal = this._nDataBytes * 8;
	            var nBitsLeft = data.sigBytes * 8;

	            // Add padding
	            dataWords[nBitsLeft >>> 5] |= 0x80 << (24 - nBitsLeft % 32);
	            dataWords[(((nBitsLeft + 128) >>> 10) << 5) + 30] = Math.floor(nBitsTotal / 0x100000000);
	            dataWords[(((nBitsLeft + 128) >>> 10) << 5) + 31] = nBitsTotal;
	            data.sigBytes = dataWords.length * 4;

	            // Hash final blocks
	            this._process();

	            // Convert hash to 32-bit word array before returning
	            var hash = this._hash.toX32();

	            // Return final computed hash
	            return hash;
	        },

	        clone: function () {
	            var clone = Hasher.clone.call(this);
	            clone._hash = this._hash.clone();

	            return clone;
	        },

	        blockSize: 1024/32
	    });

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.SHA512('message');
	     *     var hash = CryptoJS.SHA512(wordArray);
	     */
	    C.SHA512 = Hasher._createHelper(SHA512);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacSHA512(message, key);
	     */
	    C.HmacSHA512 = Hasher._createHmacHelper(SHA512);
	}());


	return CryptoJS.SHA512;

}));
}(sha512));

var sha384 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, x64Core.exports, sha512.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_x64 = C.x64;
	    var X64Word = C_x64.Word;
	    var X64WordArray = C_x64.WordArray;
	    var C_algo = C.algo;
	    var SHA512 = C_algo.SHA512;

	    /**
	     * SHA-384 hash algorithm.
	     */
	    var SHA384 = C_algo.SHA384 = SHA512.extend({
	        _doReset: function () {
	            this._hash = new X64WordArray.init([
	                new X64Word.init(0xcbbb9d5d, 0xc1059ed8), new X64Word.init(0x629a292a, 0x367cd507),
	                new X64Word.init(0x9159015a, 0x3070dd17), new X64Word.init(0x152fecd8, 0xf70e5939),
	                new X64Word.init(0x67332667, 0xffc00b31), new X64Word.init(0x8eb44a87, 0x68581511),
	                new X64Word.init(0xdb0c2e0d, 0x64f98fa7), new X64Word.init(0x47b5481d, 0xbefa4fa4)
	            ]);
	        },

	        _doFinalize: function () {
	            var hash = SHA512._doFinalize.call(this);

	            hash.sigBytes -= 16;

	            return hash;
	        }
	    });

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.SHA384('message');
	     *     var hash = CryptoJS.SHA384(wordArray);
	     */
	    C.SHA384 = SHA512._createHelper(SHA384);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacSHA384(message, key);
	     */
	    C.HmacSHA384 = SHA512._createHmacHelper(SHA384);
	}());


	return CryptoJS.SHA384;

}));
}(sha384));

var sha3 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, x64Core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function (Math) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var Hasher = C_lib.Hasher;
	    var C_x64 = C.x64;
	    var X64Word = C_x64.Word;
	    var C_algo = C.algo;

	    // Constants tables
	    var RHO_OFFSETS = [];
	    var PI_INDEXES  = [];
	    var ROUND_CONSTANTS = [];

	    // Compute Constants
	    (function () {
	        // Compute rho offset constants
	        var x = 1, y = 0;
	        for (var t = 0; t < 24; t++) {
	            RHO_OFFSETS[x + 5 * y] = ((t + 1) * (t + 2) / 2) % 64;

	            var newX = y % 5;
	            var newY = (2 * x + 3 * y) % 5;
	            x = newX;
	            y = newY;
	        }

	        // Compute pi index constants
	        for (var x = 0; x < 5; x++) {
	            for (var y = 0; y < 5; y++) {
	                PI_INDEXES[x + 5 * y] = y + ((2 * x + 3 * y) % 5) * 5;
	            }
	        }

	        // Compute round constants
	        var LFSR = 0x01;
	        for (var i = 0; i < 24; i++) {
	            var roundConstantMsw = 0;
	            var roundConstantLsw = 0;

	            for (var j = 0; j < 7; j++) {
	                if (LFSR & 0x01) {
	                    var bitPosition = (1 << j) - 1;
	                    if (bitPosition < 32) {
	                        roundConstantLsw ^= 1 << bitPosition;
	                    } else /* if (bitPosition >= 32) */ {
	                        roundConstantMsw ^= 1 << (bitPosition - 32);
	                    }
	                }

	                // Compute next LFSR
	                if (LFSR & 0x80) {
	                    // Primitive polynomial over GF(2): x^8 + x^6 + x^5 + x^4 + 1
	                    LFSR = (LFSR << 1) ^ 0x71;
	                } else {
	                    LFSR <<= 1;
	                }
	            }

	            ROUND_CONSTANTS[i] = X64Word.create(roundConstantMsw, roundConstantLsw);
	        }
	    }());

	    // Reusable objects for temporary values
	    var T = [];
	    (function () {
	        for (var i = 0; i < 25; i++) {
	            T[i] = X64Word.create();
	        }
	    }());

	    /**
	     * SHA-3 hash algorithm.
	     */
	    var SHA3 = C_algo.SHA3 = Hasher.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {number} outputLength
	         *   The desired number of bits in the output hash.
	         *   Only values permitted are: 224, 256, 384, 512.
	         *   Default: 512
	         */
	        cfg: Hasher.cfg.extend({
	            outputLength: 512
	        }),

	        _doReset: function () {
	            var state = this._state = [];
	            for (var i = 0; i < 25; i++) {
	                state[i] = new X64Word.init();
	            }

	            this.blockSize = (1600 - 2 * this.cfg.outputLength) / 32;
	        },

	        _doProcessBlock: function (M, offset) {
	            // Shortcuts
	            var state = this._state;
	            var nBlockSizeLanes = this.blockSize / 2;

	            // Absorb
	            for (var i = 0; i < nBlockSizeLanes; i++) {
	                // Shortcuts
	                var M2i  = M[offset + 2 * i];
	                var M2i1 = M[offset + 2 * i + 1];

	                // Swap endian
	                M2i = (
	                    (((M2i << 8)  | (M2i >>> 24)) & 0x00ff00ff) |
	                    (((M2i << 24) | (M2i >>> 8))  & 0xff00ff00)
	                );
	                M2i1 = (
	                    (((M2i1 << 8)  | (M2i1 >>> 24)) & 0x00ff00ff) |
	                    (((M2i1 << 24) | (M2i1 >>> 8))  & 0xff00ff00)
	                );

	                // Absorb message into state
	                var lane = state[i];
	                lane.high ^= M2i1;
	                lane.low  ^= M2i;
	            }

	            // Rounds
	            for (var round = 0; round < 24; round++) {
	                // Theta
	                for (var x = 0; x < 5; x++) {
	                    // Mix column lanes
	                    var tMsw = 0, tLsw = 0;
	                    for (var y = 0; y < 5; y++) {
	                        var lane = state[x + 5 * y];
	                        tMsw ^= lane.high;
	                        tLsw ^= lane.low;
	                    }

	                    // Temporary values
	                    var Tx = T[x];
	                    Tx.high = tMsw;
	                    Tx.low  = tLsw;
	                }
	                for (var x = 0; x < 5; x++) {
	                    // Shortcuts
	                    var Tx4 = T[(x + 4) % 5];
	                    var Tx1 = T[(x + 1) % 5];
	                    var Tx1Msw = Tx1.high;
	                    var Tx1Lsw = Tx1.low;

	                    // Mix surrounding columns
	                    var tMsw = Tx4.high ^ ((Tx1Msw << 1) | (Tx1Lsw >>> 31));
	                    var tLsw = Tx4.low  ^ ((Tx1Lsw << 1) | (Tx1Msw >>> 31));
	                    for (var y = 0; y < 5; y++) {
	                        var lane = state[x + 5 * y];
	                        lane.high ^= tMsw;
	                        lane.low  ^= tLsw;
	                    }
	                }

	                // Rho Pi
	                for (var laneIndex = 1; laneIndex < 25; laneIndex++) {
	                    var tMsw;
	                    var tLsw;

	                    // Shortcuts
	                    var lane = state[laneIndex];
	                    var laneMsw = lane.high;
	                    var laneLsw = lane.low;
	                    var rhoOffset = RHO_OFFSETS[laneIndex];

	                    // Rotate lanes
	                    if (rhoOffset < 32) {
	                        tMsw = (laneMsw << rhoOffset) | (laneLsw >>> (32 - rhoOffset));
	                        tLsw = (laneLsw << rhoOffset) | (laneMsw >>> (32 - rhoOffset));
	                    } else /* if (rhoOffset >= 32) */ {
	                        tMsw = (laneLsw << (rhoOffset - 32)) | (laneMsw >>> (64 - rhoOffset));
	                        tLsw = (laneMsw << (rhoOffset - 32)) | (laneLsw >>> (64 - rhoOffset));
	                    }

	                    // Transpose lanes
	                    var TPiLane = T[PI_INDEXES[laneIndex]];
	                    TPiLane.high = tMsw;
	                    TPiLane.low  = tLsw;
	                }

	                // Rho pi at x = y = 0
	                var T0 = T[0];
	                var state0 = state[0];
	                T0.high = state0.high;
	                T0.low  = state0.low;

	                // Chi
	                for (var x = 0; x < 5; x++) {
	                    for (var y = 0; y < 5; y++) {
	                        // Shortcuts
	                        var laneIndex = x + 5 * y;
	                        var lane = state[laneIndex];
	                        var TLane = T[laneIndex];
	                        var Tx1Lane = T[((x + 1) % 5) + 5 * y];
	                        var Tx2Lane = T[((x + 2) % 5) + 5 * y];

	                        // Mix rows
	                        lane.high = TLane.high ^ (~Tx1Lane.high & Tx2Lane.high);
	                        lane.low  = TLane.low  ^ (~Tx1Lane.low  & Tx2Lane.low);
	                    }
	                }

	                // Iota
	                var lane = state[0];
	                var roundConstant = ROUND_CONSTANTS[round];
	                lane.high ^= roundConstant.high;
	                lane.low  ^= roundConstant.low;
	            }
	        },

	        _doFinalize: function () {
	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;
	            this._nDataBytes * 8;
	            var nBitsLeft = data.sigBytes * 8;
	            var blockSizeBits = this.blockSize * 32;

	            // Add padding
	            dataWords[nBitsLeft >>> 5] |= 0x1 << (24 - nBitsLeft % 32);
	            dataWords[((Math.ceil((nBitsLeft + 1) / blockSizeBits) * blockSizeBits) >>> 5) - 1] |= 0x80;
	            data.sigBytes = dataWords.length * 4;

	            // Hash final blocks
	            this._process();

	            // Shortcuts
	            var state = this._state;
	            var outputLengthBytes = this.cfg.outputLength / 8;
	            var outputLengthLanes = outputLengthBytes / 8;

	            // Squeeze
	            var hashWords = [];
	            for (var i = 0; i < outputLengthLanes; i++) {
	                // Shortcuts
	                var lane = state[i];
	                var laneMsw = lane.high;
	                var laneLsw = lane.low;

	                // Swap endian
	                laneMsw = (
	                    (((laneMsw << 8)  | (laneMsw >>> 24)) & 0x00ff00ff) |
	                    (((laneMsw << 24) | (laneMsw >>> 8))  & 0xff00ff00)
	                );
	                laneLsw = (
	                    (((laneLsw << 8)  | (laneLsw >>> 24)) & 0x00ff00ff) |
	                    (((laneLsw << 24) | (laneLsw >>> 8))  & 0xff00ff00)
	                );

	                // Squeeze state to retrieve hash
	                hashWords.push(laneLsw);
	                hashWords.push(laneMsw);
	            }

	            // Return final computed hash
	            return new WordArray.init(hashWords, outputLengthBytes);
	        },

	        clone: function () {
	            var clone = Hasher.clone.call(this);

	            var state = clone._state = this._state.slice(0);
	            for (var i = 0; i < 25; i++) {
	                state[i] = state[i].clone();
	            }

	            return clone;
	        }
	    });

	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.SHA3('message');
	     *     var hash = CryptoJS.SHA3(wordArray);
	     */
	    C.SHA3 = Hasher._createHelper(SHA3);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacSHA3(message, key);
	     */
	    C.HmacSHA3 = Hasher._createHmacHelper(SHA3);
	}(Math));


	return CryptoJS.SHA3;

}));
}(sha3));

var ripemd160 = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/** @preserve
	(c) 2012 by Cédric Mesnil. All rights reserved.

	Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

	    - Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
	    - Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

	THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
	*/

	(function (Math) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var Hasher = C_lib.Hasher;
	    var C_algo = C.algo;

	    // Constants table
	    var _zl = WordArray.create([
	        0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11, 12, 13, 14, 15,
	        7,  4, 13,  1, 10,  6, 15,  3, 12,  0,  9,  5,  2, 14, 11,  8,
	        3, 10, 14,  4,  9, 15,  8,  1,  2,  7,  0,  6, 13, 11,  5, 12,
	        1,  9, 11, 10,  0,  8, 12,  4, 13,  3,  7, 15, 14,  5,  6,  2,
	        4,  0,  5,  9,  7, 12,  2, 10, 14,  1,  3,  8, 11,  6, 15, 13]);
	    var _zr = WordArray.create([
	        5, 14,  7,  0,  9,  2, 11,  4, 13,  6, 15,  8,  1, 10,  3, 12,
	        6, 11,  3,  7,  0, 13,  5, 10, 14, 15,  8, 12,  4,  9,  1,  2,
	        15,  5,  1,  3,  7, 14,  6,  9, 11,  8, 12,  2, 10,  0,  4, 13,
	        8,  6,  4,  1,  3, 11, 15,  0,  5, 12,  2, 13,  9,  7, 10, 14,
	        12, 15, 10,  4,  1,  5,  8,  7,  6,  2, 13, 14,  0,  3,  9, 11]);
	    var _sl = WordArray.create([
	         11, 14, 15, 12,  5,  8,  7,  9, 11, 13, 14, 15,  6,  7,  9,  8,
	        7, 6,   8, 13, 11,  9,  7, 15,  7, 12, 15,  9, 11,  7, 13, 12,
	        11, 13,  6,  7, 14,  9, 13, 15, 14,  8, 13,  6,  5, 12,  7,  5,
	          11, 12, 14, 15, 14, 15,  9,  8,  9, 14,  5,  6,  8,  6,  5, 12,
	        9, 15,  5, 11,  6,  8, 13, 12,  5, 12, 13, 14, 11,  8,  5,  6 ]);
	    var _sr = WordArray.create([
	        8,  9,  9, 11, 13, 15, 15,  5,  7,  7,  8, 11, 14, 14, 12,  6,
	        9, 13, 15,  7, 12,  8,  9, 11,  7,  7, 12,  7,  6, 15, 13, 11,
	        9,  7, 15, 11,  8,  6,  6, 14, 12, 13,  5, 14, 13, 13,  7,  5,
	        15,  5,  8, 11, 14, 14,  6, 14,  6,  9, 12,  9, 12,  5, 15,  8,
	        8,  5, 12,  9, 12,  5, 14,  6,  8, 13,  6,  5, 15, 13, 11, 11 ]);

	    var _hl =  WordArray.create([ 0x00000000, 0x5A827999, 0x6ED9EBA1, 0x8F1BBCDC, 0xA953FD4E]);
	    var _hr =  WordArray.create([ 0x50A28BE6, 0x5C4DD124, 0x6D703EF3, 0x7A6D76E9, 0x00000000]);

	    /**
	     * RIPEMD160 hash algorithm.
	     */
	    var RIPEMD160 = C_algo.RIPEMD160 = Hasher.extend({
	        _doReset: function () {
	            this._hash  = WordArray.create([0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0]);
	        },

	        _doProcessBlock: function (M, offset) {

	            // Swap endian
	            for (var i = 0; i < 16; i++) {
	                // Shortcuts
	                var offset_i = offset + i;
	                var M_offset_i = M[offset_i];

	                // Swap
	                M[offset_i] = (
	                    (((M_offset_i << 8)  | (M_offset_i >>> 24)) & 0x00ff00ff) |
	                    (((M_offset_i << 24) | (M_offset_i >>> 8))  & 0xff00ff00)
	                );
	            }
	            // Shortcut
	            var H  = this._hash.words;
	            var hl = _hl.words;
	            var hr = _hr.words;
	            var zl = _zl.words;
	            var zr = _zr.words;
	            var sl = _sl.words;
	            var sr = _sr.words;

	            // Working variables
	            var al, bl, cl, dl, el;
	            var ar, br, cr, dr, er;

	            ar = al = H[0];
	            br = bl = H[1];
	            cr = cl = H[2];
	            dr = dl = H[3];
	            er = el = H[4];
	            // Computation
	            var t;
	            for (var i = 0; i < 80; i += 1) {
	                t = (al +  M[offset+zl[i]])|0;
	                if (i<16){
		            t +=  f1(bl,cl,dl) + hl[0];
	                } else if (i<32) {
		            t +=  f2(bl,cl,dl) + hl[1];
	                } else if (i<48) {
		            t +=  f3(bl,cl,dl) + hl[2];
	                } else if (i<64) {
		            t +=  f4(bl,cl,dl) + hl[3];
	                } else {// if (i<80) {
		            t +=  f5(bl,cl,dl) + hl[4];
	                }
	                t = t|0;
	                t =  rotl(t,sl[i]);
	                t = (t+el)|0;
	                al = el;
	                el = dl;
	                dl = rotl(cl, 10);
	                cl = bl;
	                bl = t;

	                t = (ar + M[offset+zr[i]])|0;
	                if (i<16){
		            t +=  f5(br,cr,dr) + hr[0];
	                } else if (i<32) {
		            t +=  f4(br,cr,dr) + hr[1];
	                } else if (i<48) {
		            t +=  f3(br,cr,dr) + hr[2];
	                } else if (i<64) {
		            t +=  f2(br,cr,dr) + hr[3];
	                } else {// if (i<80) {
		            t +=  f1(br,cr,dr) + hr[4];
	                }
	                t = t|0;
	                t =  rotl(t,sr[i]) ;
	                t = (t+er)|0;
	                ar = er;
	                er = dr;
	                dr = rotl(cr, 10);
	                cr = br;
	                br = t;
	            }
	            // Intermediate hash value
	            t    = (H[1] + cl + dr)|0;
	            H[1] = (H[2] + dl + er)|0;
	            H[2] = (H[3] + el + ar)|0;
	            H[3] = (H[4] + al + br)|0;
	            H[4] = (H[0] + bl + cr)|0;
	            H[0] =  t;
	        },

	        _doFinalize: function () {
	            // Shortcuts
	            var data = this._data;
	            var dataWords = data.words;

	            var nBitsTotal = this._nDataBytes * 8;
	            var nBitsLeft = data.sigBytes * 8;

	            // Add padding
	            dataWords[nBitsLeft >>> 5] |= 0x80 << (24 - nBitsLeft % 32);
	            dataWords[(((nBitsLeft + 64) >>> 9) << 4) + 14] = (
	                (((nBitsTotal << 8)  | (nBitsTotal >>> 24)) & 0x00ff00ff) |
	                (((nBitsTotal << 24) | (nBitsTotal >>> 8))  & 0xff00ff00)
	            );
	            data.sigBytes = (dataWords.length + 1) * 4;

	            // Hash final blocks
	            this._process();

	            // Shortcuts
	            var hash = this._hash;
	            var H = hash.words;

	            // Swap endian
	            for (var i = 0; i < 5; i++) {
	                // Shortcut
	                var H_i = H[i];

	                // Swap
	                H[i] = (((H_i << 8)  | (H_i >>> 24)) & 0x00ff00ff) |
	                       (((H_i << 24) | (H_i >>> 8))  & 0xff00ff00);
	            }

	            // Return final computed hash
	            return hash;
	        },

	        clone: function () {
	            var clone = Hasher.clone.call(this);
	            clone._hash = this._hash.clone();

	            return clone;
	        }
	    });


	    function f1(x, y, z) {
	        return ((x) ^ (y) ^ (z));

	    }

	    function f2(x, y, z) {
	        return (((x)&(y)) | ((~x)&(z)));
	    }

	    function f3(x, y, z) {
	        return (((x) | (~(y))) ^ (z));
	    }

	    function f4(x, y, z) {
	        return (((x) & (z)) | ((y)&(~(z))));
	    }

	    function f5(x, y, z) {
	        return ((x) ^ ((y) |(~(z))));

	    }

	    function rotl(x,n) {
	        return (x<<n) | (x>>>(32-n));
	    }


	    /**
	     * Shortcut function to the hasher's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     *
	     * @return {WordArray} The hash.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hash = CryptoJS.RIPEMD160('message');
	     *     var hash = CryptoJS.RIPEMD160(wordArray);
	     */
	    C.RIPEMD160 = Hasher._createHelper(RIPEMD160);

	    /**
	     * Shortcut function to the HMAC's object interface.
	     *
	     * @param {WordArray|string} message The message to hash.
	     * @param {WordArray|string} key The secret key.
	     *
	     * @return {WordArray} The HMAC.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var hmac = CryptoJS.HmacRIPEMD160(message, key);
	     */
	    C.HmacRIPEMD160 = Hasher._createHmacHelper(RIPEMD160);
	}());


	return CryptoJS.RIPEMD160;

}));
}(ripemd160));

var hmac = {exports: {}};

(function (module, exports) {
(function (root, factory) {
	{
		// CommonJS
		module.exports = factory(core.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var Base = C_lib.Base;
	    var C_enc = C.enc;
	    var Utf8 = C_enc.Utf8;
	    var C_algo = C.algo;

	    /**
	     * HMAC algorithm.
	     */
	    C_algo.HMAC = Base.extend({
	        /**
	         * Initializes a newly created HMAC.
	         *
	         * @param {Hasher} hasher The hash algorithm to use.
	         * @param {WordArray|string} key The secret key.
	         *
	         * @example
	         *
	         *     var hmacHasher = CryptoJS.algo.HMAC.create(CryptoJS.algo.SHA256, key);
	         */
	        init: function (hasher, key) {
	            // Init hasher
	            hasher = this._hasher = new hasher.init();

	            // Convert string to WordArray, else assume WordArray already
	            if (typeof key == 'string') {
	                key = Utf8.parse(key);
	            }

	            // Shortcuts
	            var hasherBlockSize = hasher.blockSize;
	            var hasherBlockSizeBytes = hasherBlockSize * 4;

	            // Allow arbitrary length keys
	            if (key.sigBytes > hasherBlockSizeBytes) {
	                key = hasher.finalize(key);
	            }

	            // Clamp excess bits
	            key.clamp();

	            // Clone key for inner and outer pads
	            var oKey = this._oKey = key.clone();
	            var iKey = this._iKey = key.clone();

	            // Shortcuts
	            var oKeyWords = oKey.words;
	            var iKeyWords = iKey.words;

	            // XOR keys with pad constants
	            for (var i = 0; i < hasherBlockSize; i++) {
	                oKeyWords[i] ^= 0x5c5c5c5c;
	                iKeyWords[i] ^= 0x36363636;
	            }
	            oKey.sigBytes = iKey.sigBytes = hasherBlockSizeBytes;

	            // Set initial values
	            this.reset();
	        },

	        /**
	         * Resets this HMAC to its initial state.
	         *
	         * @example
	         *
	         *     hmacHasher.reset();
	         */
	        reset: function () {
	            // Shortcut
	            var hasher = this._hasher;

	            // Reset
	            hasher.reset();
	            hasher.update(this._iKey);
	        },

	        /**
	         * Updates this HMAC with a message.
	         *
	         * @param {WordArray|string} messageUpdate The message to append.
	         *
	         * @return {HMAC} This HMAC instance.
	         *
	         * @example
	         *
	         *     hmacHasher.update('message');
	         *     hmacHasher.update(wordArray);
	         */
	        update: function (messageUpdate) {
	            this._hasher.update(messageUpdate);

	            // Chainable
	            return this;
	        },

	        /**
	         * Finalizes the HMAC computation.
	         * Note that the finalize operation is effectively a destructive, read-once operation.
	         *
	         * @param {WordArray|string} messageUpdate (Optional) A final message update.
	         *
	         * @return {WordArray} The HMAC.
	         *
	         * @example
	         *
	         *     var hmac = hmacHasher.finalize();
	         *     var hmac = hmacHasher.finalize('message');
	         *     var hmac = hmacHasher.finalize(wordArray);
	         */
	        finalize: function (messageUpdate) {
	            // Shortcut
	            var hasher = this._hasher;

	            // Compute HMAC
	            var innerHash = hasher.finalize(messageUpdate);
	            hasher.reset();
	            var hmac = hasher.finalize(this._oKey.clone().concat(innerHash));

	            return hmac;
	        }
	    });
	}());


}));
}(hmac));

var pbkdf2 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, sha1.exports, hmac.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var Base = C_lib.Base;
	    var WordArray = C_lib.WordArray;
	    var C_algo = C.algo;
	    var SHA1 = C_algo.SHA1;
	    var HMAC = C_algo.HMAC;

	    /**
	     * Password-Based Key Derivation Function 2 algorithm.
	     */
	    var PBKDF2 = C_algo.PBKDF2 = Base.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {number} keySize The key size in words to generate. Default: 4 (128 bits)
	         * @property {Hasher} hasher The hasher to use. Default: SHA1
	         * @property {number} iterations The number of iterations to perform. Default: 1
	         */
	        cfg: Base.extend({
	            keySize: 128/32,
	            hasher: SHA1,
	            iterations: 1
	        }),

	        /**
	         * Initializes a newly created key derivation function.
	         *
	         * @param {Object} cfg (Optional) The configuration options to use for the derivation.
	         *
	         * @example
	         *
	         *     var kdf = CryptoJS.algo.PBKDF2.create();
	         *     var kdf = CryptoJS.algo.PBKDF2.create({ keySize: 8 });
	         *     var kdf = CryptoJS.algo.PBKDF2.create({ keySize: 8, iterations: 1000 });
	         */
	        init: function (cfg) {
	            this.cfg = this.cfg.extend(cfg);
	        },

	        /**
	         * Computes the Password-Based Key Derivation Function 2.
	         *
	         * @param {WordArray|string} password The password.
	         * @param {WordArray|string} salt A salt.
	         *
	         * @return {WordArray} The derived key.
	         *
	         * @example
	         *
	         *     var key = kdf.compute(password, salt);
	         */
	        compute: function (password, salt) {
	            // Shortcut
	            var cfg = this.cfg;

	            // Init HMAC
	            var hmac = HMAC.create(cfg.hasher, password);

	            // Initial values
	            var derivedKey = WordArray.create();
	            var blockIndex = WordArray.create([0x00000001]);

	            // Shortcuts
	            var derivedKeyWords = derivedKey.words;
	            var blockIndexWords = blockIndex.words;
	            var keySize = cfg.keySize;
	            var iterations = cfg.iterations;

	            // Generate key
	            while (derivedKeyWords.length < keySize) {
	                var block = hmac.update(salt).finalize(blockIndex);
	                hmac.reset();

	                // Shortcuts
	                var blockWords = block.words;
	                var blockWordsLength = blockWords.length;

	                // Iterations
	                var intermediate = block;
	                for (var i = 1; i < iterations; i++) {
	                    intermediate = hmac.finalize(intermediate);
	                    hmac.reset();

	                    // Shortcut
	                    var intermediateWords = intermediate.words;

	                    // XOR intermediate with block
	                    for (var j = 0; j < blockWordsLength; j++) {
	                        blockWords[j] ^= intermediateWords[j];
	                    }
	                }

	                derivedKey.concat(block);
	                blockIndexWords[0]++;
	            }
	            derivedKey.sigBytes = keySize * 4;

	            return derivedKey;
	        }
	    });

	    /**
	     * Computes the Password-Based Key Derivation Function 2.
	     *
	     * @param {WordArray|string} password The password.
	     * @param {WordArray|string} salt A salt.
	     * @param {Object} cfg (Optional) The configuration options to use for this computation.
	     *
	     * @return {WordArray} The derived key.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var key = CryptoJS.PBKDF2(password, salt);
	     *     var key = CryptoJS.PBKDF2(password, salt, { keySize: 8 });
	     *     var key = CryptoJS.PBKDF2(password, salt, { keySize: 8, iterations: 1000 });
	     */
	    C.PBKDF2 = function (password, salt, cfg) {
	        return PBKDF2.create(cfg).compute(password, salt);
	    };
	}());


	return CryptoJS.PBKDF2;

}));
}(pbkdf2));

var evpkdf = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, sha1.exports, hmac.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var Base = C_lib.Base;
	    var WordArray = C_lib.WordArray;
	    var C_algo = C.algo;
	    var MD5 = C_algo.MD5;

	    /**
	     * This key derivation function is meant to conform with EVP_BytesToKey.
	     * www.openssl.org/docs/crypto/EVP_BytesToKey.html
	     */
	    var EvpKDF = C_algo.EvpKDF = Base.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {number} keySize The key size in words to generate. Default: 4 (128 bits)
	         * @property {Hasher} hasher The hash algorithm to use. Default: MD5
	         * @property {number} iterations The number of iterations to perform. Default: 1
	         */
	        cfg: Base.extend({
	            keySize: 128/32,
	            hasher: MD5,
	            iterations: 1
	        }),

	        /**
	         * Initializes a newly created key derivation function.
	         *
	         * @param {Object} cfg (Optional) The configuration options to use for the derivation.
	         *
	         * @example
	         *
	         *     var kdf = CryptoJS.algo.EvpKDF.create();
	         *     var kdf = CryptoJS.algo.EvpKDF.create({ keySize: 8 });
	         *     var kdf = CryptoJS.algo.EvpKDF.create({ keySize: 8, iterations: 1000 });
	         */
	        init: function (cfg) {
	            this.cfg = this.cfg.extend(cfg);
	        },

	        /**
	         * Derives a key from a password.
	         *
	         * @param {WordArray|string} password The password.
	         * @param {WordArray|string} salt A salt.
	         *
	         * @return {WordArray} The derived key.
	         *
	         * @example
	         *
	         *     var key = kdf.compute(password, salt);
	         */
	        compute: function (password, salt) {
	            var block;

	            // Shortcut
	            var cfg = this.cfg;

	            // Init hasher
	            var hasher = cfg.hasher.create();

	            // Initial values
	            var derivedKey = WordArray.create();

	            // Shortcuts
	            var derivedKeyWords = derivedKey.words;
	            var keySize = cfg.keySize;
	            var iterations = cfg.iterations;

	            // Generate key
	            while (derivedKeyWords.length < keySize) {
	                if (block) {
	                    hasher.update(block);
	                }
	                block = hasher.update(password).finalize(salt);
	                hasher.reset();

	                // Iterations
	                for (var i = 1; i < iterations; i++) {
	                    block = hasher.finalize(block);
	                    hasher.reset();
	                }

	                derivedKey.concat(block);
	            }
	            derivedKey.sigBytes = keySize * 4;

	            return derivedKey;
	        }
	    });

	    /**
	     * Derives a key from a password.
	     *
	     * @param {WordArray|string} password The password.
	     * @param {WordArray|string} salt A salt.
	     * @param {Object} cfg (Optional) The configuration options to use for this computation.
	     *
	     * @return {WordArray} The derived key.
	     *
	     * @static
	     *
	     * @example
	     *
	     *     var key = CryptoJS.EvpKDF(password, salt);
	     *     var key = CryptoJS.EvpKDF(password, salt, { keySize: 8 });
	     *     var key = CryptoJS.EvpKDF(password, salt, { keySize: 8, iterations: 1000 });
	     */
	    C.EvpKDF = function (password, salt, cfg) {
	        return EvpKDF.create(cfg).compute(password, salt);
	    };
	}());


	return CryptoJS.EvpKDF;

}));
}(evpkdf));

var cipherCore = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, evpkdf.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * Cipher core components.
	 */
	CryptoJS.lib.Cipher || (function (undefined$1) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var Base = C_lib.Base;
	    var WordArray = C_lib.WordArray;
	    var BufferedBlockAlgorithm = C_lib.BufferedBlockAlgorithm;
	    var C_enc = C.enc;
	    C_enc.Utf8;
	    var Base64 = C_enc.Base64;
	    var C_algo = C.algo;
	    var EvpKDF = C_algo.EvpKDF;

	    /**
	     * Abstract base cipher template.
	     *
	     * @property {number} keySize This cipher's key size. Default: 4 (128 bits)
	     * @property {number} ivSize This cipher's IV size. Default: 4 (128 bits)
	     * @property {number} _ENC_XFORM_MODE A constant representing encryption mode.
	     * @property {number} _DEC_XFORM_MODE A constant representing decryption mode.
	     */
	    var Cipher = C_lib.Cipher = BufferedBlockAlgorithm.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {WordArray} iv The IV to use for this operation.
	         */
	        cfg: Base.extend(),

	        /**
	         * Creates this cipher in encryption mode.
	         *
	         * @param {WordArray} key The key.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @return {Cipher} A cipher instance.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var cipher = CryptoJS.algo.AES.createEncryptor(keyWordArray, { iv: ivWordArray });
	         */
	        createEncryptor: function (key, cfg) {
	            return this.create(this._ENC_XFORM_MODE, key, cfg);
	        },

	        /**
	         * Creates this cipher in decryption mode.
	         *
	         * @param {WordArray} key The key.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @return {Cipher} A cipher instance.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var cipher = CryptoJS.algo.AES.createDecryptor(keyWordArray, { iv: ivWordArray });
	         */
	        createDecryptor: function (key, cfg) {
	            return this.create(this._DEC_XFORM_MODE, key, cfg);
	        },

	        /**
	         * Initializes a newly created cipher.
	         *
	         * @param {number} xformMode Either the encryption or decryption transormation mode constant.
	         * @param {WordArray} key The key.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @example
	         *
	         *     var cipher = CryptoJS.algo.AES.create(CryptoJS.algo.AES._ENC_XFORM_MODE, keyWordArray, { iv: ivWordArray });
	         */
	        init: function (xformMode, key, cfg) {
	            // Apply config defaults
	            this.cfg = this.cfg.extend(cfg);

	            // Store transform mode and key
	            this._xformMode = xformMode;
	            this._key = key;

	            // Set initial values
	            this.reset();
	        },

	        /**
	         * Resets this cipher to its initial state.
	         *
	         * @example
	         *
	         *     cipher.reset();
	         */
	        reset: function () {
	            // Reset data buffer
	            BufferedBlockAlgorithm.reset.call(this);

	            // Perform concrete-cipher logic
	            this._doReset();
	        },

	        /**
	         * Adds data to be encrypted or decrypted.
	         *
	         * @param {WordArray|string} dataUpdate The data to encrypt or decrypt.
	         *
	         * @return {WordArray} The data after processing.
	         *
	         * @example
	         *
	         *     var encrypted = cipher.process('data');
	         *     var encrypted = cipher.process(wordArray);
	         */
	        process: function (dataUpdate) {
	            // Append
	            this._append(dataUpdate);

	            // Process available blocks
	            return this._process();
	        },

	        /**
	         * Finalizes the encryption or decryption process.
	         * Note that the finalize operation is effectively a destructive, read-once operation.
	         *
	         * @param {WordArray|string} dataUpdate The final data to encrypt or decrypt.
	         *
	         * @return {WordArray} The data after final processing.
	         *
	         * @example
	         *
	         *     var encrypted = cipher.finalize();
	         *     var encrypted = cipher.finalize('data');
	         *     var encrypted = cipher.finalize(wordArray);
	         */
	        finalize: function (dataUpdate) {
	            // Final data update
	            if (dataUpdate) {
	                this._append(dataUpdate);
	            }

	            // Perform concrete-cipher logic
	            var finalProcessedData = this._doFinalize();

	            return finalProcessedData;
	        },

	        keySize: 128/32,

	        ivSize: 128/32,

	        _ENC_XFORM_MODE: 1,

	        _DEC_XFORM_MODE: 2,

	        /**
	         * Creates shortcut functions to a cipher's object interface.
	         *
	         * @param {Cipher} cipher The cipher to create a helper for.
	         *
	         * @return {Object} An object with encrypt and decrypt shortcut functions.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var AES = CryptoJS.lib.Cipher._createHelper(CryptoJS.algo.AES);
	         */
	        _createHelper: (function () {
	            function selectCipherStrategy(key) {
	                if (typeof key == 'string') {
	                    return PasswordBasedCipher;
	                } else {
	                    return SerializableCipher;
	                }
	            }

	            return function (cipher) {
	                return {
	                    encrypt: function (message, key, cfg) {
	                        return selectCipherStrategy(key).encrypt(cipher, message, key, cfg);
	                    },

	                    decrypt: function (ciphertext, key, cfg) {
	                        return selectCipherStrategy(key).decrypt(cipher, ciphertext, key, cfg);
	                    }
	                };
	            };
	        }())
	    });

	    /**
	     * Abstract base stream cipher template.
	     *
	     * @property {number} blockSize The number of 32-bit words this cipher operates on. Default: 1 (32 bits)
	     */
	    C_lib.StreamCipher = Cipher.extend({
	        _doFinalize: function () {
	            // Process partial blocks
	            var finalProcessedBlocks = this._process(!!'flush');

	            return finalProcessedBlocks;
	        },

	        blockSize: 1
	    });

	    /**
	     * Mode namespace.
	     */
	    var C_mode = C.mode = {};

	    /**
	     * Abstract base block cipher mode template.
	     */
	    var BlockCipherMode = C_lib.BlockCipherMode = Base.extend({
	        /**
	         * Creates this mode for encryption.
	         *
	         * @param {Cipher} cipher A block cipher instance.
	         * @param {Array} iv The IV words.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var mode = CryptoJS.mode.CBC.createEncryptor(cipher, iv.words);
	         */
	        createEncryptor: function (cipher, iv) {
	            return this.Encryptor.create(cipher, iv);
	        },

	        /**
	         * Creates this mode for decryption.
	         *
	         * @param {Cipher} cipher A block cipher instance.
	         * @param {Array} iv The IV words.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var mode = CryptoJS.mode.CBC.createDecryptor(cipher, iv.words);
	         */
	        createDecryptor: function (cipher, iv) {
	            return this.Decryptor.create(cipher, iv);
	        },

	        /**
	         * Initializes a newly created mode.
	         *
	         * @param {Cipher} cipher A block cipher instance.
	         * @param {Array} iv The IV words.
	         *
	         * @example
	         *
	         *     var mode = CryptoJS.mode.CBC.Encryptor.create(cipher, iv.words);
	         */
	        init: function (cipher, iv) {
	            this._cipher = cipher;
	            this._iv = iv;
	        }
	    });

	    /**
	     * Cipher Block Chaining mode.
	     */
	    var CBC = C_mode.CBC = (function () {
	        /**
	         * Abstract base CBC mode.
	         */
	        var CBC = BlockCipherMode.extend();

	        /**
	         * CBC encryptor.
	         */
	        CBC.Encryptor = CBC.extend({
	            /**
	             * Processes the data block at offset.
	             *
	             * @param {Array} words The data words to operate on.
	             * @param {number} offset The offset where the block starts.
	             *
	             * @example
	             *
	             *     mode.processBlock(data.words, offset);
	             */
	            processBlock: function (words, offset) {
	                // Shortcuts
	                var cipher = this._cipher;
	                var blockSize = cipher.blockSize;

	                // XOR and encrypt
	                xorBlock.call(this, words, offset, blockSize);
	                cipher.encryptBlock(words, offset);

	                // Remember this block to use with next block
	                this._prevBlock = words.slice(offset, offset + blockSize);
	            }
	        });

	        /**
	         * CBC decryptor.
	         */
	        CBC.Decryptor = CBC.extend({
	            /**
	             * Processes the data block at offset.
	             *
	             * @param {Array} words The data words to operate on.
	             * @param {number} offset The offset where the block starts.
	             *
	             * @example
	             *
	             *     mode.processBlock(data.words, offset);
	             */
	            processBlock: function (words, offset) {
	                // Shortcuts
	                var cipher = this._cipher;
	                var blockSize = cipher.blockSize;

	                // Remember this block to use with next block
	                var thisBlock = words.slice(offset, offset + blockSize);

	                // Decrypt and XOR
	                cipher.decryptBlock(words, offset);
	                xorBlock.call(this, words, offset, blockSize);

	                // This block becomes the previous block
	                this._prevBlock = thisBlock;
	            }
	        });

	        function xorBlock(words, offset, blockSize) {
	            var block;

	            // Shortcut
	            var iv = this._iv;

	            // Choose mixing block
	            if (iv) {
	                block = iv;

	                // Remove IV for subsequent blocks
	                this._iv = undefined$1;
	            } else {
	                block = this._prevBlock;
	            }

	            // XOR blocks
	            for (var i = 0; i < blockSize; i++) {
	                words[offset + i] ^= block[i];
	            }
	        }

	        return CBC;
	    }());

	    /**
	     * Padding namespace.
	     */
	    var C_pad = C.pad = {};

	    /**
	     * PKCS #5/7 padding strategy.
	     */
	    var Pkcs7 = C_pad.Pkcs7 = {
	        /**
	         * Pads data using the algorithm defined in PKCS #5/7.
	         *
	         * @param {WordArray} data The data to pad.
	         * @param {number} blockSize The multiple that the data should be padded to.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     CryptoJS.pad.Pkcs7.pad(wordArray, 4);
	         */
	        pad: function (data, blockSize) {
	            // Shortcut
	            var blockSizeBytes = blockSize * 4;

	            // Count padding bytes
	            var nPaddingBytes = blockSizeBytes - data.sigBytes % blockSizeBytes;

	            // Create padding word
	            var paddingWord = (nPaddingBytes << 24) | (nPaddingBytes << 16) | (nPaddingBytes << 8) | nPaddingBytes;

	            // Create padding
	            var paddingWords = [];
	            for (var i = 0; i < nPaddingBytes; i += 4) {
	                paddingWords.push(paddingWord);
	            }
	            var padding = WordArray.create(paddingWords, nPaddingBytes);

	            // Add padding
	            data.concat(padding);
	        },

	        /**
	         * Unpads data that had been padded using the algorithm defined in PKCS #5/7.
	         *
	         * @param {WordArray} data The data to unpad.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     CryptoJS.pad.Pkcs7.unpad(wordArray);
	         */
	        unpad: function (data) {
	            // Get number of padding bytes from last byte
	            var nPaddingBytes = data.words[(data.sigBytes - 1) >>> 2] & 0xff;

	            // Remove padding
	            data.sigBytes -= nPaddingBytes;
	        }
	    };

	    /**
	     * Abstract base block cipher template.
	     *
	     * @property {number} blockSize The number of 32-bit words this cipher operates on. Default: 4 (128 bits)
	     */
	    C_lib.BlockCipher = Cipher.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {Mode} mode The block mode to use. Default: CBC
	         * @property {Padding} padding The padding strategy to use. Default: Pkcs7
	         */
	        cfg: Cipher.cfg.extend({
	            mode: CBC,
	            padding: Pkcs7
	        }),

	        reset: function () {
	            var modeCreator;

	            // Reset cipher
	            Cipher.reset.call(this);

	            // Shortcuts
	            var cfg = this.cfg;
	            var iv = cfg.iv;
	            var mode = cfg.mode;

	            // Reset block mode
	            if (this._xformMode == this._ENC_XFORM_MODE) {
	                modeCreator = mode.createEncryptor;
	            } else /* if (this._xformMode == this._DEC_XFORM_MODE) */ {
	                modeCreator = mode.createDecryptor;
	                // Keep at least one block in the buffer for unpadding
	                this._minBufferSize = 1;
	            }

	            if (this._mode && this._mode.__creator == modeCreator) {
	                this._mode.init(this, iv && iv.words);
	            } else {
	                this._mode = modeCreator.call(mode, this, iv && iv.words);
	                this._mode.__creator = modeCreator;
	            }
	        },

	        _doProcessBlock: function (words, offset) {
	            this._mode.processBlock(words, offset);
	        },

	        _doFinalize: function () {
	            var finalProcessedBlocks;

	            // Shortcut
	            var padding = this.cfg.padding;

	            // Finalize
	            if (this._xformMode == this._ENC_XFORM_MODE) {
	                // Pad data
	                padding.pad(this._data, this.blockSize);

	                // Process final blocks
	                finalProcessedBlocks = this._process(!!'flush');
	            } else /* if (this._xformMode == this._DEC_XFORM_MODE) */ {
	                // Process final blocks
	                finalProcessedBlocks = this._process(!!'flush');

	                // Unpad data
	                padding.unpad(finalProcessedBlocks);
	            }

	            return finalProcessedBlocks;
	        },

	        blockSize: 128/32
	    });

	    /**
	     * A collection of cipher parameters.
	     *
	     * @property {WordArray} ciphertext The raw ciphertext.
	     * @property {WordArray} key The key to this ciphertext.
	     * @property {WordArray} iv The IV used in the ciphering operation.
	     * @property {WordArray} salt The salt used with a key derivation function.
	     * @property {Cipher} algorithm The cipher algorithm.
	     * @property {Mode} mode The block mode used in the ciphering operation.
	     * @property {Padding} padding The padding scheme used in the ciphering operation.
	     * @property {number} blockSize The block size of the cipher.
	     * @property {Format} formatter The default formatting strategy to convert this cipher params object to a string.
	     */
	    var CipherParams = C_lib.CipherParams = Base.extend({
	        /**
	         * Initializes a newly created cipher params object.
	         *
	         * @param {Object} cipherParams An object with any of the possible cipher parameters.
	         *
	         * @example
	         *
	         *     var cipherParams = CryptoJS.lib.CipherParams.create({
	         *         ciphertext: ciphertextWordArray,
	         *         key: keyWordArray,
	         *         iv: ivWordArray,
	         *         salt: saltWordArray,
	         *         algorithm: CryptoJS.algo.AES,
	         *         mode: CryptoJS.mode.CBC,
	         *         padding: CryptoJS.pad.PKCS7,
	         *         blockSize: 4,
	         *         formatter: CryptoJS.format.OpenSSL
	         *     });
	         */
	        init: function (cipherParams) {
	            this.mixIn(cipherParams);
	        },

	        /**
	         * Converts this cipher params object to a string.
	         *
	         * @param {Format} formatter (Optional) The formatting strategy to use.
	         *
	         * @return {string} The stringified cipher params.
	         *
	         * @throws Error If neither the formatter nor the default formatter is set.
	         *
	         * @example
	         *
	         *     var string = cipherParams + '';
	         *     var string = cipherParams.toString();
	         *     var string = cipherParams.toString(CryptoJS.format.OpenSSL);
	         */
	        toString: function (formatter) {
	            return (formatter || this.formatter).stringify(this);
	        }
	    });

	    /**
	     * Format namespace.
	     */
	    var C_format = C.format = {};

	    /**
	     * OpenSSL formatting strategy.
	     */
	    var OpenSSLFormatter = C_format.OpenSSL = {
	        /**
	         * Converts a cipher params object to an OpenSSL-compatible string.
	         *
	         * @param {CipherParams} cipherParams The cipher params object.
	         *
	         * @return {string} The OpenSSL-compatible string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var openSSLString = CryptoJS.format.OpenSSL.stringify(cipherParams);
	         */
	        stringify: function (cipherParams) {
	            var wordArray;

	            // Shortcuts
	            var ciphertext = cipherParams.ciphertext;
	            var salt = cipherParams.salt;

	            // Format
	            if (salt) {
	                wordArray = WordArray.create([0x53616c74, 0x65645f5f]).concat(salt).concat(ciphertext);
	            } else {
	                wordArray = ciphertext;
	            }

	            return wordArray.toString(Base64);
	        },

	        /**
	         * Converts an OpenSSL-compatible string to a cipher params object.
	         *
	         * @param {string} openSSLStr The OpenSSL-compatible string.
	         *
	         * @return {CipherParams} The cipher params object.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var cipherParams = CryptoJS.format.OpenSSL.parse(openSSLString);
	         */
	        parse: function (openSSLStr) {
	            var salt;

	            // Parse base64
	            var ciphertext = Base64.parse(openSSLStr);

	            // Shortcut
	            var ciphertextWords = ciphertext.words;

	            // Test for salt
	            if (ciphertextWords[0] == 0x53616c74 && ciphertextWords[1] == 0x65645f5f) {
	                // Extract salt
	                salt = WordArray.create(ciphertextWords.slice(2, 4));

	                // Remove salt from ciphertext
	                ciphertextWords.splice(0, 4);
	                ciphertext.sigBytes -= 16;
	            }

	            return CipherParams.create({ ciphertext: ciphertext, salt: salt });
	        }
	    };

	    /**
	     * A cipher wrapper that returns ciphertext as a serializable cipher params object.
	     */
	    var SerializableCipher = C_lib.SerializableCipher = Base.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {Formatter} format The formatting strategy to convert cipher param objects to and from a string. Default: OpenSSL
	         */
	        cfg: Base.extend({
	            format: OpenSSLFormatter
	        }),

	        /**
	         * Encrypts a message.
	         *
	         * @param {Cipher} cipher The cipher algorithm to use.
	         * @param {WordArray|string} message The message to encrypt.
	         * @param {WordArray} key The key.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @return {CipherParams} A cipher params object.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var ciphertextParams = CryptoJS.lib.SerializableCipher.encrypt(CryptoJS.algo.AES, message, key);
	         *     var ciphertextParams = CryptoJS.lib.SerializableCipher.encrypt(CryptoJS.algo.AES, message, key, { iv: iv });
	         *     var ciphertextParams = CryptoJS.lib.SerializableCipher.encrypt(CryptoJS.algo.AES, message, key, { iv: iv, format: CryptoJS.format.OpenSSL });
	         */
	        encrypt: function (cipher, message, key, cfg) {
	            // Apply config defaults
	            cfg = this.cfg.extend(cfg);

	            // Encrypt
	            var encryptor = cipher.createEncryptor(key, cfg);
	            var ciphertext = encryptor.finalize(message);

	            // Shortcut
	            var cipherCfg = encryptor.cfg;

	            // Create and return serializable cipher params
	            return CipherParams.create({
	                ciphertext: ciphertext,
	                key: key,
	                iv: cipherCfg.iv,
	                algorithm: cipher,
	                mode: cipherCfg.mode,
	                padding: cipherCfg.padding,
	                blockSize: cipher.blockSize,
	                formatter: cfg.format
	            });
	        },

	        /**
	         * Decrypts serialized ciphertext.
	         *
	         * @param {Cipher} cipher The cipher algorithm to use.
	         * @param {CipherParams|string} ciphertext The ciphertext to decrypt.
	         * @param {WordArray} key The key.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @return {WordArray} The plaintext.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var plaintext = CryptoJS.lib.SerializableCipher.decrypt(CryptoJS.algo.AES, formattedCiphertext, key, { iv: iv, format: CryptoJS.format.OpenSSL });
	         *     var plaintext = CryptoJS.lib.SerializableCipher.decrypt(CryptoJS.algo.AES, ciphertextParams, key, { iv: iv, format: CryptoJS.format.OpenSSL });
	         */
	        decrypt: function (cipher, ciphertext, key, cfg) {
	            // Apply config defaults
	            cfg = this.cfg.extend(cfg);

	            // Convert string to CipherParams
	            ciphertext = this._parse(ciphertext, cfg.format);

	            // Decrypt
	            var plaintext = cipher.createDecryptor(key, cfg).finalize(ciphertext.ciphertext);

	            return plaintext;
	        },

	        /**
	         * Converts serialized ciphertext to CipherParams,
	         * else assumed CipherParams already and returns ciphertext unchanged.
	         *
	         * @param {CipherParams|string} ciphertext The ciphertext.
	         * @param {Formatter} format The formatting strategy to use to parse serialized ciphertext.
	         *
	         * @return {CipherParams} The unserialized ciphertext.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var ciphertextParams = CryptoJS.lib.SerializableCipher._parse(ciphertextStringOrParams, format);
	         */
	        _parse: function (ciphertext, format) {
	            if (typeof ciphertext == 'string') {
	                return format.parse(ciphertext, this);
	            } else {
	                return ciphertext;
	            }
	        }
	    });

	    /**
	     * Key derivation function namespace.
	     */
	    var C_kdf = C.kdf = {};

	    /**
	     * OpenSSL key derivation function.
	     */
	    var OpenSSLKdf = C_kdf.OpenSSL = {
	        /**
	         * Derives a key and IV from a password.
	         *
	         * @param {string} password The password to derive from.
	         * @param {number} keySize The size in words of the key to generate.
	         * @param {number} ivSize The size in words of the IV to generate.
	         * @param {WordArray|string} salt (Optional) A 64-bit salt to use. If omitted, a salt will be generated randomly.
	         *
	         * @return {CipherParams} A cipher params object with the key, IV, and salt.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var derivedParams = CryptoJS.kdf.OpenSSL.execute('Password', 256/32, 128/32);
	         *     var derivedParams = CryptoJS.kdf.OpenSSL.execute('Password', 256/32, 128/32, 'saltsalt');
	         */
	        execute: function (password, keySize, ivSize, salt) {
	            // Generate random salt
	            if (!salt) {
	                salt = WordArray.random(64/8);
	            }

	            // Derive key and IV
	            var key = EvpKDF.create({ keySize: keySize + ivSize }).compute(password, salt);

	            // Separate key and IV
	            var iv = WordArray.create(key.words.slice(keySize), ivSize * 4);
	            key.sigBytes = keySize * 4;

	            // Return params
	            return CipherParams.create({ key: key, iv: iv, salt: salt });
	        }
	    };

	    /**
	     * A serializable cipher wrapper that derives the key from a password,
	     * and returns ciphertext as a serializable cipher params object.
	     */
	    var PasswordBasedCipher = C_lib.PasswordBasedCipher = SerializableCipher.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {KDF} kdf The key derivation function to use to generate a key and IV from a password. Default: OpenSSL
	         */
	        cfg: SerializableCipher.cfg.extend({
	            kdf: OpenSSLKdf
	        }),

	        /**
	         * Encrypts a message using a password.
	         *
	         * @param {Cipher} cipher The cipher algorithm to use.
	         * @param {WordArray|string} message The message to encrypt.
	         * @param {string} password The password.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @return {CipherParams} A cipher params object.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var ciphertextParams = CryptoJS.lib.PasswordBasedCipher.encrypt(CryptoJS.algo.AES, message, 'password');
	         *     var ciphertextParams = CryptoJS.lib.PasswordBasedCipher.encrypt(CryptoJS.algo.AES, message, 'password', { format: CryptoJS.format.OpenSSL });
	         */
	        encrypt: function (cipher, message, password, cfg) {
	            // Apply config defaults
	            cfg = this.cfg.extend(cfg);

	            // Derive key and other params
	            var derivedParams = cfg.kdf.execute(password, cipher.keySize, cipher.ivSize);

	            // Add IV to config
	            cfg.iv = derivedParams.iv;

	            // Encrypt
	            var ciphertext = SerializableCipher.encrypt.call(this, cipher, message, derivedParams.key, cfg);

	            // Mix in derived params
	            ciphertext.mixIn(derivedParams);

	            return ciphertext;
	        },

	        /**
	         * Decrypts serialized ciphertext using a password.
	         *
	         * @param {Cipher} cipher The cipher algorithm to use.
	         * @param {CipherParams|string} ciphertext The ciphertext to decrypt.
	         * @param {string} password The password.
	         * @param {Object} cfg (Optional) The configuration options to use for this operation.
	         *
	         * @return {WordArray} The plaintext.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var plaintext = CryptoJS.lib.PasswordBasedCipher.decrypt(CryptoJS.algo.AES, formattedCiphertext, 'password', { format: CryptoJS.format.OpenSSL });
	         *     var plaintext = CryptoJS.lib.PasswordBasedCipher.decrypt(CryptoJS.algo.AES, ciphertextParams, 'password', { format: CryptoJS.format.OpenSSL });
	         */
	        decrypt: function (cipher, ciphertext, password, cfg) {
	            // Apply config defaults
	            cfg = this.cfg.extend(cfg);

	            // Convert string to CipherParams
	            ciphertext = this._parse(ciphertext, cfg.format);

	            // Derive key and other params
	            var derivedParams = cfg.kdf.execute(password, cipher.keySize, cipher.ivSize, ciphertext.salt);

	            // Add IV to config
	            cfg.iv = derivedParams.iv;

	            // Decrypt
	            var plaintext = SerializableCipher.decrypt.call(this, cipher, ciphertext, derivedParams.key, cfg);

	            return plaintext;
	        }
	    });
	}());


}));
}(cipherCore));

var modeCfb = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * Cipher Feedback block mode.
	 */
	CryptoJS.mode.CFB = (function () {
	    var CFB = CryptoJS.lib.BlockCipherMode.extend();

	    CFB.Encryptor = CFB.extend({
	        processBlock: function (words, offset) {
	            // Shortcuts
	            var cipher = this._cipher;
	            var blockSize = cipher.blockSize;

	            generateKeystreamAndEncrypt.call(this, words, offset, blockSize, cipher);

	            // Remember this block to use with next block
	            this._prevBlock = words.slice(offset, offset + blockSize);
	        }
	    });

	    CFB.Decryptor = CFB.extend({
	        processBlock: function (words, offset) {
	            // Shortcuts
	            var cipher = this._cipher;
	            var blockSize = cipher.blockSize;

	            // Remember this block to use with next block
	            var thisBlock = words.slice(offset, offset + blockSize);

	            generateKeystreamAndEncrypt.call(this, words, offset, blockSize, cipher);

	            // This block becomes the previous block
	            this._prevBlock = thisBlock;
	        }
	    });

	    function generateKeystreamAndEncrypt(words, offset, blockSize, cipher) {
	        var keystream;

	        // Shortcut
	        var iv = this._iv;

	        // Generate keystream
	        if (iv) {
	            keystream = iv.slice(0);

	            // Remove IV for subsequent blocks
	            this._iv = undefined;
	        } else {
	            keystream = this._prevBlock;
	        }
	        cipher.encryptBlock(keystream, 0);

	        // Encrypt
	        for (var i = 0; i < blockSize; i++) {
	            words[offset + i] ^= keystream[i];
	        }
	    }

	    return CFB;
	}());


	return CryptoJS.mode.CFB;

}));
}(modeCfb));

var modeCtr = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * Counter block mode.
	 */
	CryptoJS.mode.CTR = (function () {
	    var CTR = CryptoJS.lib.BlockCipherMode.extend();

	    var Encryptor = CTR.Encryptor = CTR.extend({
	        processBlock: function (words, offset) {
	            // Shortcuts
	            var cipher = this._cipher;
	            var blockSize = cipher.blockSize;
	            var iv = this._iv;
	            var counter = this._counter;

	            // Generate keystream
	            if (iv) {
	                counter = this._counter = iv.slice(0);

	                // Remove IV for subsequent blocks
	                this._iv = undefined;
	            }
	            var keystream = counter.slice(0);
	            cipher.encryptBlock(keystream, 0);

	            // Increment counter
	            counter[blockSize - 1] = (counter[blockSize - 1] + 1) | 0;

	            // Encrypt
	            for (var i = 0; i < blockSize; i++) {
	                words[offset + i] ^= keystream[i];
	            }
	        }
	    });

	    CTR.Decryptor = Encryptor;

	    return CTR;
	}());


	return CryptoJS.mode.CTR;

}));
}(modeCtr));

var modeCtrGladman = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/** @preserve
	 * Counter block mode compatible with  Dr Brian Gladman fileenc.c
	 * derived from CryptoJS.mode.CTR
	 * Jan Hruby jhruby.web@gmail.com
	 */
	CryptoJS.mode.CTRGladman = (function () {
	    var CTRGladman = CryptoJS.lib.BlockCipherMode.extend();

		function incWord(word)
		{
			if (((word >> 24) & 0xff) === 0xff) { //overflow
			var b1 = (word >> 16)&0xff;
			var b2 = (word >> 8)&0xff;
			var b3 = word & 0xff;

			if (b1 === 0xff) // overflow b1
			{
			b1 = 0;
			if (b2 === 0xff)
			{
				b2 = 0;
				if (b3 === 0xff)
				{
					b3 = 0;
				}
				else
				{
					++b3;
				}
			}
			else
			{
				++b2;
			}
			}
			else
			{
			++b1;
			}

			word = 0;
			word += (b1 << 16);
			word += (b2 << 8);
			word += b3;
			}
			else
			{
			word += (0x01 << 24);
			}
			return word;
		}

		function incCounter(counter)
		{
			if ((counter[0] = incWord(counter[0])) === 0)
			{
				// encr_data in fileenc.c from  Dr Brian Gladman's counts only with DWORD j < 8
				counter[1] = incWord(counter[1]);
			}
			return counter;
		}

	    var Encryptor = CTRGladman.Encryptor = CTRGladman.extend({
	        processBlock: function (words, offset) {
	            // Shortcuts
	            var cipher = this._cipher;
	            var blockSize = cipher.blockSize;
	            var iv = this._iv;
	            var counter = this._counter;

	            // Generate keystream
	            if (iv) {
	                counter = this._counter = iv.slice(0);

	                // Remove IV for subsequent blocks
	                this._iv = undefined;
	            }

				incCounter(counter);

				var keystream = counter.slice(0);
	            cipher.encryptBlock(keystream, 0);

	            // Encrypt
	            for (var i = 0; i < blockSize; i++) {
	                words[offset + i] ^= keystream[i];
	            }
	        }
	    });

	    CTRGladman.Decryptor = Encryptor;

	    return CTRGladman;
	}());




	return CryptoJS.mode.CTRGladman;

}));
}(modeCtrGladman));

var modeOfb = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * Output Feedback block mode.
	 */
	CryptoJS.mode.OFB = (function () {
	    var OFB = CryptoJS.lib.BlockCipherMode.extend();

	    var Encryptor = OFB.Encryptor = OFB.extend({
	        processBlock: function (words, offset) {
	            // Shortcuts
	            var cipher = this._cipher;
	            var blockSize = cipher.blockSize;
	            var iv = this._iv;
	            var keystream = this._keystream;

	            // Generate keystream
	            if (iv) {
	                keystream = this._keystream = iv.slice(0);

	                // Remove IV for subsequent blocks
	                this._iv = undefined;
	            }
	            cipher.encryptBlock(keystream, 0);

	            // Encrypt
	            for (var i = 0; i < blockSize; i++) {
	                words[offset + i] ^= keystream[i];
	            }
	        }
	    });

	    OFB.Decryptor = Encryptor;

	    return OFB;
	}());


	return CryptoJS.mode.OFB;

}));
}(modeOfb));

var modeEcb = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * Electronic Codebook block mode.
	 */
	CryptoJS.mode.ECB = (function () {
	    var ECB = CryptoJS.lib.BlockCipherMode.extend();

	    ECB.Encryptor = ECB.extend({
	        processBlock: function (words, offset) {
	            this._cipher.encryptBlock(words, offset);
	        }
	    });

	    ECB.Decryptor = ECB.extend({
	        processBlock: function (words, offset) {
	            this._cipher.decryptBlock(words, offset);
	        }
	    });

	    return ECB;
	}());


	return CryptoJS.mode.ECB;

}));
}(modeEcb));

var padAnsix923 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * ANSI X.923 padding strategy.
	 */
	CryptoJS.pad.AnsiX923 = {
	    pad: function (data, blockSize) {
	        // Shortcuts
	        var dataSigBytes = data.sigBytes;
	        var blockSizeBytes = blockSize * 4;

	        // Count padding bytes
	        var nPaddingBytes = blockSizeBytes - dataSigBytes % blockSizeBytes;

	        // Compute last byte position
	        var lastBytePos = dataSigBytes + nPaddingBytes - 1;

	        // Pad
	        data.clamp();
	        data.words[lastBytePos >>> 2] |= nPaddingBytes << (24 - (lastBytePos % 4) * 8);
	        data.sigBytes += nPaddingBytes;
	    },

	    unpad: function (data) {
	        // Get number of padding bytes from last byte
	        var nPaddingBytes = data.words[(data.sigBytes - 1) >>> 2] & 0xff;

	        // Remove padding
	        data.sigBytes -= nPaddingBytes;
	    }
	};


	return CryptoJS.pad.Ansix923;

}));
}(padAnsix923));

var padIso10126 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * ISO 10126 padding strategy.
	 */
	CryptoJS.pad.Iso10126 = {
	    pad: function (data, blockSize) {
	        // Shortcut
	        var blockSizeBytes = blockSize * 4;

	        // Count padding bytes
	        var nPaddingBytes = blockSizeBytes - data.sigBytes % blockSizeBytes;

	        // Pad
	        data.concat(CryptoJS.lib.WordArray.random(nPaddingBytes - 1)).
	             concat(CryptoJS.lib.WordArray.create([nPaddingBytes << 24], 1));
	    },

	    unpad: function (data) {
	        // Get number of padding bytes from last byte
	        var nPaddingBytes = data.words[(data.sigBytes - 1) >>> 2] & 0xff;

	        // Remove padding
	        data.sigBytes -= nPaddingBytes;
	    }
	};


	return CryptoJS.pad.Iso10126;

}));
}(padIso10126));

var padIso97971 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * ISO/IEC 9797-1 Padding Method 2.
	 */
	CryptoJS.pad.Iso97971 = {
	    pad: function (data, blockSize) {
	        // Add 0x80 byte
	        data.concat(CryptoJS.lib.WordArray.create([0x80000000], 1));

	        // Zero pad the rest
	        CryptoJS.pad.ZeroPadding.pad(data, blockSize);
	    },

	    unpad: function (data) {
	        // Remove zero padding
	        CryptoJS.pad.ZeroPadding.unpad(data);

	        // Remove one more byte -- the 0x80 byte
	        data.sigBytes--;
	    }
	};


	return CryptoJS.pad.Iso97971;

}));
}(padIso97971));

var padZeropadding = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * Zero padding strategy.
	 */
	CryptoJS.pad.ZeroPadding = {
	    pad: function (data, blockSize) {
	        // Shortcut
	        var blockSizeBytes = blockSize * 4;

	        // Pad
	        data.clamp();
	        data.sigBytes += blockSizeBytes - ((data.sigBytes % blockSizeBytes) || blockSizeBytes);
	    },

	    unpad: function (data) {
	        // Shortcut
	        var dataWords = data.words;

	        // Unpad
	        var i = data.sigBytes - 1;
	        for (var i = data.sigBytes - 1; i >= 0; i--) {
	            if (((dataWords[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff)) {
	                data.sigBytes = i + 1;
	                break;
	            }
	        }
	    }
	};


	return CryptoJS.pad.ZeroPadding;

}));
}(padZeropadding));

var padNopadding = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	/**
	 * A noop padding strategy.
	 */
	CryptoJS.pad.NoPadding = {
	    pad: function () {
	    },

	    unpad: function () {
	    }
	};


	return CryptoJS.pad.NoPadding;

}));
}(padNopadding));

var formatHex = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function (undefined$1) {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var CipherParams = C_lib.CipherParams;
	    var C_enc = C.enc;
	    var Hex = C_enc.Hex;
	    var C_format = C.format;

	    C_format.Hex = {
	        /**
	         * Converts the ciphertext of a cipher params object to a hexadecimally encoded string.
	         *
	         * @param {CipherParams} cipherParams The cipher params object.
	         *
	         * @return {string} The hexadecimally encoded string.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var hexString = CryptoJS.format.Hex.stringify(cipherParams);
	         */
	        stringify: function (cipherParams) {
	            return cipherParams.ciphertext.toString(Hex);
	        },

	        /**
	         * Converts a hexadecimally encoded ciphertext string to a cipher params object.
	         *
	         * @param {string} input The hexadecimally encoded string.
	         *
	         * @return {CipherParams} The cipher params object.
	         *
	         * @static
	         *
	         * @example
	         *
	         *     var cipherParams = CryptoJS.format.Hex.parse(hexString);
	         */
	        parse: function (input) {
	            var ciphertext = Hex.parse(input);
	            return CipherParams.create({ ciphertext: ciphertext });
	        }
	    };
	}());


	return CryptoJS.format.Hex;

}));
}(formatHex));

var aes = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, encBase64.exports, md5.exports, evpkdf.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var BlockCipher = C_lib.BlockCipher;
	    var C_algo = C.algo;

	    // Lookup tables
	    var SBOX = [];
	    var INV_SBOX = [];
	    var SUB_MIX_0 = [];
	    var SUB_MIX_1 = [];
	    var SUB_MIX_2 = [];
	    var SUB_MIX_3 = [];
	    var INV_SUB_MIX_0 = [];
	    var INV_SUB_MIX_1 = [];
	    var INV_SUB_MIX_2 = [];
	    var INV_SUB_MIX_3 = [];

	    // Compute lookup tables
	    (function () {
	        // Compute double table
	        var d = [];
	        for (var i = 0; i < 256; i++) {
	            if (i < 128) {
	                d[i] = i << 1;
	            } else {
	                d[i] = (i << 1) ^ 0x11b;
	            }
	        }

	        // Walk GF(2^8)
	        var x = 0;
	        var xi = 0;
	        for (var i = 0; i < 256; i++) {
	            // Compute sbox
	            var sx = xi ^ (xi << 1) ^ (xi << 2) ^ (xi << 3) ^ (xi << 4);
	            sx = (sx >>> 8) ^ (sx & 0xff) ^ 0x63;
	            SBOX[x] = sx;
	            INV_SBOX[sx] = x;

	            // Compute multiplication
	            var x2 = d[x];
	            var x4 = d[x2];
	            var x8 = d[x4];

	            // Compute sub bytes, mix columns tables
	            var t = (d[sx] * 0x101) ^ (sx * 0x1010100);
	            SUB_MIX_0[x] = (t << 24) | (t >>> 8);
	            SUB_MIX_1[x] = (t << 16) | (t >>> 16);
	            SUB_MIX_2[x] = (t << 8)  | (t >>> 24);
	            SUB_MIX_3[x] = t;

	            // Compute inv sub bytes, inv mix columns tables
	            var t = (x8 * 0x1010101) ^ (x4 * 0x10001) ^ (x2 * 0x101) ^ (x * 0x1010100);
	            INV_SUB_MIX_0[sx] = (t << 24) | (t >>> 8);
	            INV_SUB_MIX_1[sx] = (t << 16) | (t >>> 16);
	            INV_SUB_MIX_2[sx] = (t << 8)  | (t >>> 24);
	            INV_SUB_MIX_3[sx] = t;

	            // Compute next counter
	            if (!x) {
	                x = xi = 1;
	            } else {
	                x = x2 ^ d[d[d[x8 ^ x2]]];
	                xi ^= d[d[xi]];
	            }
	        }
	    }());

	    // Precomputed Rcon lookup
	    var RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

	    /**
	     * AES block cipher algorithm.
	     */
	    var AES = C_algo.AES = BlockCipher.extend({
	        _doReset: function () {
	            var t;

	            // Skip reset of nRounds has been set before and key did not change
	            if (this._nRounds && this._keyPriorReset === this._key) {
	                return;
	            }

	            // Shortcuts
	            var key = this._keyPriorReset = this._key;
	            var keyWords = key.words;
	            var keySize = key.sigBytes / 4;

	            // Compute number of rounds
	            var nRounds = this._nRounds = keySize + 6;

	            // Compute number of key schedule rows
	            var ksRows = (nRounds + 1) * 4;

	            // Compute key schedule
	            var keySchedule = this._keySchedule = [];
	            for (var ksRow = 0; ksRow < ksRows; ksRow++) {
	                if (ksRow < keySize) {
	                    keySchedule[ksRow] = keyWords[ksRow];
	                } else {
	                    t = keySchedule[ksRow - 1];

	                    if (!(ksRow % keySize)) {
	                        // Rot word
	                        t = (t << 8) | (t >>> 24);

	                        // Sub word
	                        t = (SBOX[t >>> 24] << 24) | (SBOX[(t >>> 16) & 0xff] << 16) | (SBOX[(t >>> 8) & 0xff] << 8) | SBOX[t & 0xff];

	                        // Mix Rcon
	                        t ^= RCON[(ksRow / keySize) | 0] << 24;
	                    } else if (keySize > 6 && ksRow % keySize == 4) {
	                        // Sub word
	                        t = (SBOX[t >>> 24] << 24) | (SBOX[(t >>> 16) & 0xff] << 16) | (SBOX[(t >>> 8) & 0xff] << 8) | SBOX[t & 0xff];
	                    }

	                    keySchedule[ksRow] = keySchedule[ksRow - keySize] ^ t;
	                }
	            }

	            // Compute inv key schedule
	            var invKeySchedule = this._invKeySchedule = [];
	            for (var invKsRow = 0; invKsRow < ksRows; invKsRow++) {
	                var ksRow = ksRows - invKsRow;

	                if (invKsRow % 4) {
	                    var t = keySchedule[ksRow];
	                } else {
	                    var t = keySchedule[ksRow - 4];
	                }

	                if (invKsRow < 4 || ksRow <= 4) {
	                    invKeySchedule[invKsRow] = t;
	                } else {
	                    invKeySchedule[invKsRow] = INV_SUB_MIX_0[SBOX[t >>> 24]] ^ INV_SUB_MIX_1[SBOX[(t >>> 16) & 0xff]] ^
	                                               INV_SUB_MIX_2[SBOX[(t >>> 8) & 0xff]] ^ INV_SUB_MIX_3[SBOX[t & 0xff]];
	                }
	            }
	        },

	        encryptBlock: function (M, offset) {
	            this._doCryptBlock(M, offset, this._keySchedule, SUB_MIX_0, SUB_MIX_1, SUB_MIX_2, SUB_MIX_3, SBOX);
	        },

	        decryptBlock: function (M, offset) {
	            // Swap 2nd and 4th rows
	            var t = M[offset + 1];
	            M[offset + 1] = M[offset + 3];
	            M[offset + 3] = t;

	            this._doCryptBlock(M, offset, this._invKeySchedule, INV_SUB_MIX_0, INV_SUB_MIX_1, INV_SUB_MIX_2, INV_SUB_MIX_3, INV_SBOX);

	            // Inv swap 2nd and 4th rows
	            var t = M[offset + 1];
	            M[offset + 1] = M[offset + 3];
	            M[offset + 3] = t;
	        },

	        _doCryptBlock: function (M, offset, keySchedule, SUB_MIX_0, SUB_MIX_1, SUB_MIX_2, SUB_MIX_3, SBOX) {
	            // Shortcut
	            var nRounds = this._nRounds;

	            // Get input, add round key
	            var s0 = M[offset]     ^ keySchedule[0];
	            var s1 = M[offset + 1] ^ keySchedule[1];
	            var s2 = M[offset + 2] ^ keySchedule[2];
	            var s3 = M[offset + 3] ^ keySchedule[3];

	            // Key schedule row counter
	            var ksRow = 4;

	            // Rounds
	            for (var round = 1; round < nRounds; round++) {
	                // Shift rows, sub bytes, mix columns, add round key
	                var t0 = SUB_MIX_0[s0 >>> 24] ^ SUB_MIX_1[(s1 >>> 16) & 0xff] ^ SUB_MIX_2[(s2 >>> 8) & 0xff] ^ SUB_MIX_3[s3 & 0xff] ^ keySchedule[ksRow++];
	                var t1 = SUB_MIX_0[s1 >>> 24] ^ SUB_MIX_1[(s2 >>> 16) & 0xff] ^ SUB_MIX_2[(s3 >>> 8) & 0xff] ^ SUB_MIX_3[s0 & 0xff] ^ keySchedule[ksRow++];
	                var t2 = SUB_MIX_0[s2 >>> 24] ^ SUB_MIX_1[(s3 >>> 16) & 0xff] ^ SUB_MIX_2[(s0 >>> 8) & 0xff] ^ SUB_MIX_3[s1 & 0xff] ^ keySchedule[ksRow++];
	                var t3 = SUB_MIX_0[s3 >>> 24] ^ SUB_MIX_1[(s0 >>> 16) & 0xff] ^ SUB_MIX_2[(s1 >>> 8) & 0xff] ^ SUB_MIX_3[s2 & 0xff] ^ keySchedule[ksRow++];

	                // Update state
	                s0 = t0;
	                s1 = t1;
	                s2 = t2;
	                s3 = t3;
	            }

	            // Shift rows, sub bytes, add round key
	            var t0 = ((SBOX[s0 >>> 24] << 24) | (SBOX[(s1 >>> 16) & 0xff] << 16) | (SBOX[(s2 >>> 8) & 0xff] << 8) | SBOX[s3 & 0xff]) ^ keySchedule[ksRow++];
	            var t1 = ((SBOX[s1 >>> 24] << 24) | (SBOX[(s2 >>> 16) & 0xff] << 16) | (SBOX[(s3 >>> 8) & 0xff] << 8) | SBOX[s0 & 0xff]) ^ keySchedule[ksRow++];
	            var t2 = ((SBOX[s2 >>> 24] << 24) | (SBOX[(s3 >>> 16) & 0xff] << 16) | (SBOX[(s0 >>> 8) & 0xff] << 8) | SBOX[s1 & 0xff]) ^ keySchedule[ksRow++];
	            var t3 = ((SBOX[s3 >>> 24] << 24) | (SBOX[(s0 >>> 16) & 0xff] << 16) | (SBOX[(s1 >>> 8) & 0xff] << 8) | SBOX[s2 & 0xff]) ^ keySchedule[ksRow++];

	            // Set output
	            M[offset]     = t0;
	            M[offset + 1] = t1;
	            M[offset + 2] = t2;
	            M[offset + 3] = t3;
	        },

	        keySize: 256/32
	    });

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.AES.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.AES.decrypt(ciphertext, key, cfg);
	     */
	    C.AES = BlockCipher._createHelper(AES);
	}());


	return CryptoJS.AES;

}));
}(aes));

var tripledes = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, encBase64.exports, md5.exports, evpkdf.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var WordArray = C_lib.WordArray;
	    var BlockCipher = C_lib.BlockCipher;
	    var C_algo = C.algo;

	    // Permuted Choice 1 constants
	    var PC1 = [
	        57, 49, 41, 33, 25, 17, 9,  1,
	        58, 50, 42, 34, 26, 18, 10, 2,
	        59, 51, 43, 35, 27, 19, 11, 3,
	        60, 52, 44, 36, 63, 55, 47, 39,
	        31, 23, 15, 7,  62, 54, 46, 38,
	        30, 22, 14, 6,  61, 53, 45, 37,
	        29, 21, 13, 5,  28, 20, 12, 4
	    ];

	    // Permuted Choice 2 constants
	    var PC2 = [
	        14, 17, 11, 24, 1,  5,
	        3,  28, 15, 6,  21, 10,
	        23, 19, 12, 4,  26, 8,
	        16, 7,  27, 20, 13, 2,
	        41, 52, 31, 37, 47, 55,
	        30, 40, 51, 45, 33, 48,
	        44, 49, 39, 56, 34, 53,
	        46, 42, 50, 36, 29, 32
	    ];

	    // Cumulative bit shift constants
	    var BIT_SHIFTS = [1,  2,  4,  6,  8,  10, 12, 14, 15, 17, 19, 21, 23, 25, 27, 28];

	    // SBOXes and round permutation constants
	    var SBOX_P = [
	        {
	            0x0: 0x808200,
	            0x10000000: 0x8000,
	            0x20000000: 0x808002,
	            0x30000000: 0x2,
	            0x40000000: 0x200,
	            0x50000000: 0x808202,
	            0x60000000: 0x800202,
	            0x70000000: 0x800000,
	            0x80000000: 0x202,
	            0x90000000: 0x800200,
	            0xa0000000: 0x8200,
	            0xb0000000: 0x808000,
	            0xc0000000: 0x8002,
	            0xd0000000: 0x800002,
	            0xe0000000: 0x0,
	            0xf0000000: 0x8202,
	            0x8000000: 0x0,
	            0x18000000: 0x808202,
	            0x28000000: 0x8202,
	            0x38000000: 0x8000,
	            0x48000000: 0x808200,
	            0x58000000: 0x200,
	            0x68000000: 0x808002,
	            0x78000000: 0x2,
	            0x88000000: 0x800200,
	            0x98000000: 0x8200,
	            0xa8000000: 0x808000,
	            0xb8000000: 0x800202,
	            0xc8000000: 0x800002,
	            0xd8000000: 0x8002,
	            0xe8000000: 0x202,
	            0xf8000000: 0x800000,
	            0x1: 0x8000,
	            0x10000001: 0x2,
	            0x20000001: 0x808200,
	            0x30000001: 0x800000,
	            0x40000001: 0x808002,
	            0x50000001: 0x8200,
	            0x60000001: 0x200,
	            0x70000001: 0x800202,
	            0x80000001: 0x808202,
	            0x90000001: 0x808000,
	            0xa0000001: 0x800002,
	            0xb0000001: 0x8202,
	            0xc0000001: 0x202,
	            0xd0000001: 0x800200,
	            0xe0000001: 0x8002,
	            0xf0000001: 0x0,
	            0x8000001: 0x808202,
	            0x18000001: 0x808000,
	            0x28000001: 0x800000,
	            0x38000001: 0x200,
	            0x48000001: 0x8000,
	            0x58000001: 0x800002,
	            0x68000001: 0x2,
	            0x78000001: 0x8202,
	            0x88000001: 0x8002,
	            0x98000001: 0x800202,
	            0xa8000001: 0x202,
	            0xb8000001: 0x808200,
	            0xc8000001: 0x800200,
	            0xd8000001: 0x0,
	            0xe8000001: 0x8200,
	            0xf8000001: 0x808002
	        },
	        {
	            0x0: 0x40084010,
	            0x1000000: 0x4000,
	            0x2000000: 0x80000,
	            0x3000000: 0x40080010,
	            0x4000000: 0x40000010,
	            0x5000000: 0x40084000,
	            0x6000000: 0x40004000,
	            0x7000000: 0x10,
	            0x8000000: 0x84000,
	            0x9000000: 0x40004010,
	            0xa000000: 0x40000000,
	            0xb000000: 0x84010,
	            0xc000000: 0x80010,
	            0xd000000: 0x0,
	            0xe000000: 0x4010,
	            0xf000000: 0x40080000,
	            0x800000: 0x40004000,
	            0x1800000: 0x84010,
	            0x2800000: 0x10,
	            0x3800000: 0x40004010,
	            0x4800000: 0x40084010,
	            0x5800000: 0x40000000,
	            0x6800000: 0x80000,
	            0x7800000: 0x40080010,
	            0x8800000: 0x80010,
	            0x9800000: 0x0,
	            0xa800000: 0x4000,
	            0xb800000: 0x40080000,
	            0xc800000: 0x40000010,
	            0xd800000: 0x84000,
	            0xe800000: 0x40084000,
	            0xf800000: 0x4010,
	            0x10000000: 0x0,
	            0x11000000: 0x40080010,
	            0x12000000: 0x40004010,
	            0x13000000: 0x40084000,
	            0x14000000: 0x40080000,
	            0x15000000: 0x10,
	            0x16000000: 0x84010,
	            0x17000000: 0x4000,
	            0x18000000: 0x4010,
	            0x19000000: 0x80000,
	            0x1a000000: 0x80010,
	            0x1b000000: 0x40000010,
	            0x1c000000: 0x84000,
	            0x1d000000: 0x40004000,
	            0x1e000000: 0x40000000,
	            0x1f000000: 0x40084010,
	            0x10800000: 0x84010,
	            0x11800000: 0x80000,
	            0x12800000: 0x40080000,
	            0x13800000: 0x4000,
	            0x14800000: 0x40004000,
	            0x15800000: 0x40084010,
	            0x16800000: 0x10,
	            0x17800000: 0x40000000,
	            0x18800000: 0x40084000,
	            0x19800000: 0x40000010,
	            0x1a800000: 0x40004010,
	            0x1b800000: 0x80010,
	            0x1c800000: 0x0,
	            0x1d800000: 0x4010,
	            0x1e800000: 0x40080010,
	            0x1f800000: 0x84000
	        },
	        {
	            0x0: 0x104,
	            0x100000: 0x0,
	            0x200000: 0x4000100,
	            0x300000: 0x10104,
	            0x400000: 0x10004,
	            0x500000: 0x4000004,
	            0x600000: 0x4010104,
	            0x700000: 0x4010000,
	            0x800000: 0x4000000,
	            0x900000: 0x4010100,
	            0xa00000: 0x10100,
	            0xb00000: 0x4010004,
	            0xc00000: 0x4000104,
	            0xd00000: 0x10000,
	            0xe00000: 0x4,
	            0xf00000: 0x100,
	            0x80000: 0x4010100,
	            0x180000: 0x4010004,
	            0x280000: 0x0,
	            0x380000: 0x4000100,
	            0x480000: 0x4000004,
	            0x580000: 0x10000,
	            0x680000: 0x10004,
	            0x780000: 0x104,
	            0x880000: 0x4,
	            0x980000: 0x100,
	            0xa80000: 0x4010000,
	            0xb80000: 0x10104,
	            0xc80000: 0x10100,
	            0xd80000: 0x4000104,
	            0xe80000: 0x4010104,
	            0xf80000: 0x4000000,
	            0x1000000: 0x4010100,
	            0x1100000: 0x10004,
	            0x1200000: 0x10000,
	            0x1300000: 0x4000100,
	            0x1400000: 0x100,
	            0x1500000: 0x4010104,
	            0x1600000: 0x4000004,
	            0x1700000: 0x0,
	            0x1800000: 0x4000104,
	            0x1900000: 0x4000000,
	            0x1a00000: 0x4,
	            0x1b00000: 0x10100,
	            0x1c00000: 0x4010000,
	            0x1d00000: 0x104,
	            0x1e00000: 0x10104,
	            0x1f00000: 0x4010004,
	            0x1080000: 0x4000000,
	            0x1180000: 0x104,
	            0x1280000: 0x4010100,
	            0x1380000: 0x0,
	            0x1480000: 0x10004,
	            0x1580000: 0x4000100,
	            0x1680000: 0x100,
	            0x1780000: 0x4010004,
	            0x1880000: 0x10000,
	            0x1980000: 0x4010104,
	            0x1a80000: 0x10104,
	            0x1b80000: 0x4000004,
	            0x1c80000: 0x4000104,
	            0x1d80000: 0x4010000,
	            0x1e80000: 0x4,
	            0x1f80000: 0x10100
	        },
	        {
	            0x0: 0x80401000,
	            0x10000: 0x80001040,
	            0x20000: 0x401040,
	            0x30000: 0x80400000,
	            0x40000: 0x0,
	            0x50000: 0x401000,
	            0x60000: 0x80000040,
	            0x70000: 0x400040,
	            0x80000: 0x80000000,
	            0x90000: 0x400000,
	            0xa0000: 0x40,
	            0xb0000: 0x80001000,
	            0xc0000: 0x80400040,
	            0xd0000: 0x1040,
	            0xe0000: 0x1000,
	            0xf0000: 0x80401040,
	            0x8000: 0x80001040,
	            0x18000: 0x40,
	            0x28000: 0x80400040,
	            0x38000: 0x80001000,
	            0x48000: 0x401000,
	            0x58000: 0x80401040,
	            0x68000: 0x0,
	            0x78000: 0x80400000,
	            0x88000: 0x1000,
	            0x98000: 0x80401000,
	            0xa8000: 0x400000,
	            0xb8000: 0x1040,
	            0xc8000: 0x80000000,
	            0xd8000: 0x400040,
	            0xe8000: 0x401040,
	            0xf8000: 0x80000040,
	            0x100000: 0x400040,
	            0x110000: 0x401000,
	            0x120000: 0x80000040,
	            0x130000: 0x0,
	            0x140000: 0x1040,
	            0x150000: 0x80400040,
	            0x160000: 0x80401000,
	            0x170000: 0x80001040,
	            0x180000: 0x80401040,
	            0x190000: 0x80000000,
	            0x1a0000: 0x80400000,
	            0x1b0000: 0x401040,
	            0x1c0000: 0x80001000,
	            0x1d0000: 0x400000,
	            0x1e0000: 0x40,
	            0x1f0000: 0x1000,
	            0x108000: 0x80400000,
	            0x118000: 0x80401040,
	            0x128000: 0x0,
	            0x138000: 0x401000,
	            0x148000: 0x400040,
	            0x158000: 0x80000000,
	            0x168000: 0x80001040,
	            0x178000: 0x40,
	            0x188000: 0x80000040,
	            0x198000: 0x1000,
	            0x1a8000: 0x80001000,
	            0x1b8000: 0x80400040,
	            0x1c8000: 0x1040,
	            0x1d8000: 0x80401000,
	            0x1e8000: 0x400000,
	            0x1f8000: 0x401040
	        },
	        {
	            0x0: 0x80,
	            0x1000: 0x1040000,
	            0x2000: 0x40000,
	            0x3000: 0x20000000,
	            0x4000: 0x20040080,
	            0x5000: 0x1000080,
	            0x6000: 0x21000080,
	            0x7000: 0x40080,
	            0x8000: 0x1000000,
	            0x9000: 0x20040000,
	            0xa000: 0x20000080,
	            0xb000: 0x21040080,
	            0xc000: 0x21040000,
	            0xd000: 0x0,
	            0xe000: 0x1040080,
	            0xf000: 0x21000000,
	            0x800: 0x1040080,
	            0x1800: 0x21000080,
	            0x2800: 0x80,
	            0x3800: 0x1040000,
	            0x4800: 0x40000,
	            0x5800: 0x20040080,
	            0x6800: 0x21040000,
	            0x7800: 0x20000000,
	            0x8800: 0x20040000,
	            0x9800: 0x0,
	            0xa800: 0x21040080,
	            0xb800: 0x1000080,
	            0xc800: 0x20000080,
	            0xd800: 0x21000000,
	            0xe800: 0x1000000,
	            0xf800: 0x40080,
	            0x10000: 0x40000,
	            0x11000: 0x80,
	            0x12000: 0x20000000,
	            0x13000: 0x21000080,
	            0x14000: 0x1000080,
	            0x15000: 0x21040000,
	            0x16000: 0x20040080,
	            0x17000: 0x1000000,
	            0x18000: 0x21040080,
	            0x19000: 0x21000000,
	            0x1a000: 0x1040000,
	            0x1b000: 0x20040000,
	            0x1c000: 0x40080,
	            0x1d000: 0x20000080,
	            0x1e000: 0x0,
	            0x1f000: 0x1040080,
	            0x10800: 0x21000080,
	            0x11800: 0x1000000,
	            0x12800: 0x1040000,
	            0x13800: 0x20040080,
	            0x14800: 0x20000000,
	            0x15800: 0x1040080,
	            0x16800: 0x80,
	            0x17800: 0x21040000,
	            0x18800: 0x40080,
	            0x19800: 0x21040080,
	            0x1a800: 0x0,
	            0x1b800: 0x21000000,
	            0x1c800: 0x1000080,
	            0x1d800: 0x40000,
	            0x1e800: 0x20040000,
	            0x1f800: 0x20000080
	        },
	        {
	            0x0: 0x10000008,
	            0x100: 0x2000,
	            0x200: 0x10200000,
	            0x300: 0x10202008,
	            0x400: 0x10002000,
	            0x500: 0x200000,
	            0x600: 0x200008,
	            0x700: 0x10000000,
	            0x800: 0x0,
	            0x900: 0x10002008,
	            0xa00: 0x202000,
	            0xb00: 0x8,
	            0xc00: 0x10200008,
	            0xd00: 0x202008,
	            0xe00: 0x2008,
	            0xf00: 0x10202000,
	            0x80: 0x10200000,
	            0x180: 0x10202008,
	            0x280: 0x8,
	            0x380: 0x200000,
	            0x480: 0x202008,
	            0x580: 0x10000008,
	            0x680: 0x10002000,
	            0x780: 0x2008,
	            0x880: 0x200008,
	            0x980: 0x2000,
	            0xa80: 0x10002008,
	            0xb80: 0x10200008,
	            0xc80: 0x0,
	            0xd80: 0x10202000,
	            0xe80: 0x202000,
	            0xf80: 0x10000000,
	            0x1000: 0x10002000,
	            0x1100: 0x10200008,
	            0x1200: 0x10202008,
	            0x1300: 0x2008,
	            0x1400: 0x200000,
	            0x1500: 0x10000000,
	            0x1600: 0x10000008,
	            0x1700: 0x202000,
	            0x1800: 0x202008,
	            0x1900: 0x0,
	            0x1a00: 0x8,
	            0x1b00: 0x10200000,
	            0x1c00: 0x2000,
	            0x1d00: 0x10002008,
	            0x1e00: 0x10202000,
	            0x1f00: 0x200008,
	            0x1080: 0x8,
	            0x1180: 0x202000,
	            0x1280: 0x200000,
	            0x1380: 0x10000008,
	            0x1480: 0x10002000,
	            0x1580: 0x2008,
	            0x1680: 0x10202008,
	            0x1780: 0x10200000,
	            0x1880: 0x10202000,
	            0x1980: 0x10200008,
	            0x1a80: 0x2000,
	            0x1b80: 0x202008,
	            0x1c80: 0x200008,
	            0x1d80: 0x0,
	            0x1e80: 0x10000000,
	            0x1f80: 0x10002008
	        },
	        {
	            0x0: 0x100000,
	            0x10: 0x2000401,
	            0x20: 0x400,
	            0x30: 0x100401,
	            0x40: 0x2100401,
	            0x50: 0x0,
	            0x60: 0x1,
	            0x70: 0x2100001,
	            0x80: 0x2000400,
	            0x90: 0x100001,
	            0xa0: 0x2000001,
	            0xb0: 0x2100400,
	            0xc0: 0x2100000,
	            0xd0: 0x401,
	            0xe0: 0x100400,
	            0xf0: 0x2000000,
	            0x8: 0x2100001,
	            0x18: 0x0,
	            0x28: 0x2000401,
	            0x38: 0x2100400,
	            0x48: 0x100000,
	            0x58: 0x2000001,
	            0x68: 0x2000000,
	            0x78: 0x401,
	            0x88: 0x100401,
	            0x98: 0x2000400,
	            0xa8: 0x2100000,
	            0xb8: 0x100001,
	            0xc8: 0x400,
	            0xd8: 0x2100401,
	            0xe8: 0x1,
	            0xf8: 0x100400,
	            0x100: 0x2000000,
	            0x110: 0x100000,
	            0x120: 0x2000401,
	            0x130: 0x2100001,
	            0x140: 0x100001,
	            0x150: 0x2000400,
	            0x160: 0x2100400,
	            0x170: 0x100401,
	            0x180: 0x401,
	            0x190: 0x2100401,
	            0x1a0: 0x100400,
	            0x1b0: 0x1,
	            0x1c0: 0x0,
	            0x1d0: 0x2100000,
	            0x1e0: 0x2000001,
	            0x1f0: 0x400,
	            0x108: 0x100400,
	            0x118: 0x2000401,
	            0x128: 0x2100001,
	            0x138: 0x1,
	            0x148: 0x2000000,
	            0x158: 0x100000,
	            0x168: 0x401,
	            0x178: 0x2100400,
	            0x188: 0x2000001,
	            0x198: 0x2100000,
	            0x1a8: 0x0,
	            0x1b8: 0x2100401,
	            0x1c8: 0x100401,
	            0x1d8: 0x400,
	            0x1e8: 0x2000400,
	            0x1f8: 0x100001
	        },
	        {
	            0x0: 0x8000820,
	            0x1: 0x20000,
	            0x2: 0x8000000,
	            0x3: 0x20,
	            0x4: 0x20020,
	            0x5: 0x8020820,
	            0x6: 0x8020800,
	            0x7: 0x800,
	            0x8: 0x8020000,
	            0x9: 0x8000800,
	            0xa: 0x20800,
	            0xb: 0x8020020,
	            0xc: 0x820,
	            0xd: 0x0,
	            0xe: 0x8000020,
	            0xf: 0x20820,
	            0x80000000: 0x800,
	            0x80000001: 0x8020820,
	            0x80000002: 0x8000820,
	            0x80000003: 0x8000000,
	            0x80000004: 0x8020000,
	            0x80000005: 0x20800,
	            0x80000006: 0x20820,
	            0x80000007: 0x20,
	            0x80000008: 0x8000020,
	            0x80000009: 0x820,
	            0x8000000a: 0x20020,
	            0x8000000b: 0x8020800,
	            0x8000000c: 0x0,
	            0x8000000d: 0x8020020,
	            0x8000000e: 0x8000800,
	            0x8000000f: 0x20000,
	            0x10: 0x20820,
	            0x11: 0x8020800,
	            0x12: 0x20,
	            0x13: 0x800,
	            0x14: 0x8000800,
	            0x15: 0x8000020,
	            0x16: 0x8020020,
	            0x17: 0x20000,
	            0x18: 0x0,
	            0x19: 0x20020,
	            0x1a: 0x8020000,
	            0x1b: 0x8000820,
	            0x1c: 0x8020820,
	            0x1d: 0x20800,
	            0x1e: 0x820,
	            0x1f: 0x8000000,
	            0x80000010: 0x20000,
	            0x80000011: 0x800,
	            0x80000012: 0x8020020,
	            0x80000013: 0x20820,
	            0x80000014: 0x20,
	            0x80000015: 0x8020000,
	            0x80000016: 0x8000000,
	            0x80000017: 0x8000820,
	            0x80000018: 0x8020820,
	            0x80000019: 0x8000020,
	            0x8000001a: 0x8000800,
	            0x8000001b: 0x0,
	            0x8000001c: 0x20800,
	            0x8000001d: 0x820,
	            0x8000001e: 0x20020,
	            0x8000001f: 0x8020800
	        }
	    ];

	    // Masks that select the SBOX input
	    var SBOX_MASK = [
	        0xf8000001, 0x1f800000, 0x01f80000, 0x001f8000,
	        0x0001f800, 0x00001f80, 0x000001f8, 0x8000001f
	    ];

	    /**
	     * DES block cipher algorithm.
	     */
	    var DES = C_algo.DES = BlockCipher.extend({
	        _doReset: function () {
	            // Shortcuts
	            var key = this._key;
	            var keyWords = key.words;

	            // Select 56 bits according to PC1
	            var keyBits = [];
	            for (var i = 0; i < 56; i++) {
	                var keyBitPos = PC1[i] - 1;
	                keyBits[i] = (keyWords[keyBitPos >>> 5] >>> (31 - keyBitPos % 32)) & 1;
	            }

	            // Assemble 16 subkeys
	            var subKeys = this._subKeys = [];
	            for (var nSubKey = 0; nSubKey < 16; nSubKey++) {
	                // Create subkey
	                var subKey = subKeys[nSubKey] = [];

	                // Shortcut
	                var bitShift = BIT_SHIFTS[nSubKey];

	                // Select 48 bits according to PC2
	                for (var i = 0; i < 24; i++) {
	                    // Select from the left 28 key bits
	                    subKey[(i / 6) | 0] |= keyBits[((PC2[i] - 1) + bitShift) % 28] << (31 - i % 6);

	                    // Select from the right 28 key bits
	                    subKey[4 + ((i / 6) | 0)] |= keyBits[28 + (((PC2[i + 24] - 1) + bitShift) % 28)] << (31 - i % 6);
	                }

	                // Since each subkey is applied to an expanded 32-bit input,
	                // the subkey can be broken into 8 values scaled to 32-bits,
	                // which allows the key to be used without expansion
	                subKey[0] = (subKey[0] << 1) | (subKey[0] >>> 31);
	                for (var i = 1; i < 7; i++) {
	                    subKey[i] = subKey[i] >>> ((i - 1) * 4 + 3);
	                }
	                subKey[7] = (subKey[7] << 5) | (subKey[7] >>> 27);
	            }

	            // Compute inverse subkeys
	            var invSubKeys = this._invSubKeys = [];
	            for (var i = 0; i < 16; i++) {
	                invSubKeys[i] = subKeys[15 - i];
	            }
	        },

	        encryptBlock: function (M, offset) {
	            this._doCryptBlock(M, offset, this._subKeys);
	        },

	        decryptBlock: function (M, offset) {
	            this._doCryptBlock(M, offset, this._invSubKeys);
	        },

	        _doCryptBlock: function (M, offset, subKeys) {
	            // Get input
	            this._lBlock = M[offset];
	            this._rBlock = M[offset + 1];

	            // Initial permutation
	            exchangeLR.call(this, 4,  0x0f0f0f0f);
	            exchangeLR.call(this, 16, 0x0000ffff);
	            exchangeRL.call(this, 2,  0x33333333);
	            exchangeRL.call(this, 8,  0x00ff00ff);
	            exchangeLR.call(this, 1,  0x55555555);

	            // Rounds
	            for (var round = 0; round < 16; round++) {
	                // Shortcuts
	                var subKey = subKeys[round];
	                var lBlock = this._lBlock;
	                var rBlock = this._rBlock;

	                // Feistel function
	                var f = 0;
	                for (var i = 0; i < 8; i++) {
	                    f |= SBOX_P[i][((rBlock ^ subKey[i]) & SBOX_MASK[i]) >>> 0];
	                }
	                this._lBlock = rBlock;
	                this._rBlock = lBlock ^ f;
	            }

	            // Undo swap from last round
	            var t = this._lBlock;
	            this._lBlock = this._rBlock;
	            this._rBlock = t;

	            // Final permutation
	            exchangeLR.call(this, 1,  0x55555555);
	            exchangeRL.call(this, 8,  0x00ff00ff);
	            exchangeRL.call(this, 2,  0x33333333);
	            exchangeLR.call(this, 16, 0x0000ffff);
	            exchangeLR.call(this, 4,  0x0f0f0f0f);

	            // Set output
	            M[offset] = this._lBlock;
	            M[offset + 1] = this._rBlock;
	        },

	        keySize: 64/32,

	        ivSize: 64/32,

	        blockSize: 64/32
	    });

	    // Swap bits across the left and right words
	    function exchangeLR(offset, mask) {
	        var t = ((this._lBlock >>> offset) ^ this._rBlock) & mask;
	        this._rBlock ^= t;
	        this._lBlock ^= t << offset;
	    }

	    function exchangeRL(offset, mask) {
	        var t = ((this._rBlock >>> offset) ^ this._lBlock) & mask;
	        this._lBlock ^= t;
	        this._rBlock ^= t << offset;
	    }

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.DES.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.DES.decrypt(ciphertext, key, cfg);
	     */
	    C.DES = BlockCipher._createHelper(DES);

	    /**
	     * Triple-DES block cipher algorithm.
	     */
	    var TripleDES = C_algo.TripleDES = BlockCipher.extend({
	        _doReset: function () {
	            // Shortcuts
	            var key = this._key;
	            var keyWords = key.words;
	            // Make sure the key length is valid (64, 128 or >= 192 bit)
	            if (keyWords.length !== 2 && keyWords.length !== 4 && keyWords.length < 6) {
	                throw new Error('Invalid key length - 3DES requires the key length to be 64, 128, 192 or >192.');
	            }

	            // Extend the key according to the keying options defined in 3DES standard
	            var key1 = keyWords.slice(0, 2);
	            var key2 = keyWords.length < 4 ? keyWords.slice(0, 2) : keyWords.slice(2, 4);
	            var key3 = keyWords.length < 6 ? keyWords.slice(0, 2) : keyWords.slice(4, 6);

	            // Create DES instances
	            this._des1 = DES.createEncryptor(WordArray.create(key1));
	            this._des2 = DES.createEncryptor(WordArray.create(key2));
	            this._des3 = DES.createEncryptor(WordArray.create(key3));
	        },

	        encryptBlock: function (M, offset) {
	            this._des1.encryptBlock(M, offset);
	            this._des2.decryptBlock(M, offset);
	            this._des3.encryptBlock(M, offset);
	        },

	        decryptBlock: function (M, offset) {
	            this._des3.decryptBlock(M, offset);
	            this._des2.encryptBlock(M, offset);
	            this._des1.decryptBlock(M, offset);
	        },

	        keySize: 192/32,

	        ivSize: 64/32,

	        blockSize: 64/32
	    });

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.TripleDES.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.TripleDES.decrypt(ciphertext, key, cfg);
	     */
	    C.TripleDES = BlockCipher._createHelper(TripleDES);
	}());


	return CryptoJS.TripleDES;

}));
}(tripledes));

var rc4 = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, encBase64.exports, md5.exports, evpkdf.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var StreamCipher = C_lib.StreamCipher;
	    var C_algo = C.algo;

	    /**
	     * RC4 stream cipher algorithm.
	     */
	    var RC4 = C_algo.RC4 = StreamCipher.extend({
	        _doReset: function () {
	            // Shortcuts
	            var key = this._key;
	            var keyWords = key.words;
	            var keySigBytes = key.sigBytes;

	            // Init sbox
	            var S = this._S = [];
	            for (var i = 0; i < 256; i++) {
	                S[i] = i;
	            }

	            // Key setup
	            for (var i = 0, j = 0; i < 256; i++) {
	                var keyByteIndex = i % keySigBytes;
	                var keyByte = (keyWords[keyByteIndex >>> 2] >>> (24 - (keyByteIndex % 4) * 8)) & 0xff;

	                j = (j + S[i] + keyByte) % 256;

	                // Swap
	                var t = S[i];
	                S[i] = S[j];
	                S[j] = t;
	            }

	            // Counters
	            this._i = this._j = 0;
	        },

	        _doProcessBlock: function (M, offset) {
	            M[offset] ^= generateKeystreamWord.call(this);
	        },

	        keySize: 256/32,

	        ivSize: 0
	    });

	    function generateKeystreamWord() {
	        // Shortcuts
	        var S = this._S;
	        var i = this._i;
	        var j = this._j;

	        // Generate keystream word
	        var keystreamWord = 0;
	        for (var n = 0; n < 4; n++) {
	            i = (i + 1) % 256;
	            j = (j + S[i]) % 256;

	            // Swap
	            var t = S[i];
	            S[i] = S[j];
	            S[j] = t;

	            keystreamWord |= S[(S[i] + S[j]) % 256] << (24 - n * 8);
	        }

	        // Update counters
	        this._i = i;
	        this._j = j;

	        return keystreamWord;
	    }

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.RC4.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.RC4.decrypt(ciphertext, key, cfg);
	     */
	    C.RC4 = StreamCipher._createHelper(RC4);

	    /**
	     * Modified RC4 stream cipher algorithm.
	     */
	    var RC4Drop = C_algo.RC4Drop = RC4.extend({
	        /**
	         * Configuration options.
	         *
	         * @property {number} drop The number of keystream words to drop. Default 192
	         */
	        cfg: RC4.cfg.extend({
	            drop: 192
	        }),

	        _doReset: function () {
	            RC4._doReset.call(this);

	            // Drop
	            for (var i = this.cfg.drop; i > 0; i--) {
	                generateKeystreamWord.call(this);
	            }
	        }
	    });

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.RC4Drop.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.RC4Drop.decrypt(ciphertext, key, cfg);
	     */
	    C.RC4Drop = StreamCipher._createHelper(RC4Drop);
	}());


	return CryptoJS.RC4;

}));
}(rc4));

var rabbit = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, encBase64.exports, md5.exports, evpkdf.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var StreamCipher = C_lib.StreamCipher;
	    var C_algo = C.algo;

	    // Reusable objects
	    var S  = [];
	    var C_ = [];
	    var G  = [];

	    /**
	     * Rabbit stream cipher algorithm
	     */
	    var Rabbit = C_algo.Rabbit = StreamCipher.extend({
	        _doReset: function () {
	            // Shortcuts
	            var K = this._key.words;
	            var iv = this.cfg.iv;

	            // Swap endian
	            for (var i = 0; i < 4; i++) {
	                K[i] = (((K[i] << 8)  | (K[i] >>> 24)) & 0x00ff00ff) |
	                       (((K[i] << 24) | (K[i] >>> 8))  & 0xff00ff00);
	            }

	            // Generate initial state values
	            var X = this._X = [
	                K[0], (K[3] << 16) | (K[2] >>> 16),
	                K[1], (K[0] << 16) | (K[3] >>> 16),
	                K[2], (K[1] << 16) | (K[0] >>> 16),
	                K[3], (K[2] << 16) | (K[1] >>> 16)
	            ];

	            // Generate initial counter values
	            var C = this._C = [
	                (K[2] << 16) | (K[2] >>> 16), (K[0] & 0xffff0000) | (K[1] & 0x0000ffff),
	                (K[3] << 16) | (K[3] >>> 16), (K[1] & 0xffff0000) | (K[2] & 0x0000ffff),
	                (K[0] << 16) | (K[0] >>> 16), (K[2] & 0xffff0000) | (K[3] & 0x0000ffff),
	                (K[1] << 16) | (K[1] >>> 16), (K[3] & 0xffff0000) | (K[0] & 0x0000ffff)
	            ];

	            // Carry bit
	            this._b = 0;

	            // Iterate the system four times
	            for (var i = 0; i < 4; i++) {
	                nextState.call(this);
	            }

	            // Modify the counters
	            for (var i = 0; i < 8; i++) {
	                C[i] ^= X[(i + 4) & 7];
	            }

	            // IV setup
	            if (iv) {
	                // Shortcuts
	                var IV = iv.words;
	                var IV_0 = IV[0];
	                var IV_1 = IV[1];

	                // Generate four subvectors
	                var i0 = (((IV_0 << 8) | (IV_0 >>> 24)) & 0x00ff00ff) | (((IV_0 << 24) | (IV_0 >>> 8)) & 0xff00ff00);
	                var i2 = (((IV_1 << 8) | (IV_1 >>> 24)) & 0x00ff00ff) | (((IV_1 << 24) | (IV_1 >>> 8)) & 0xff00ff00);
	                var i1 = (i0 >>> 16) | (i2 & 0xffff0000);
	                var i3 = (i2 << 16)  | (i0 & 0x0000ffff);

	                // Modify counter values
	                C[0] ^= i0;
	                C[1] ^= i1;
	                C[2] ^= i2;
	                C[3] ^= i3;
	                C[4] ^= i0;
	                C[5] ^= i1;
	                C[6] ^= i2;
	                C[7] ^= i3;

	                // Iterate the system four times
	                for (var i = 0; i < 4; i++) {
	                    nextState.call(this);
	                }
	            }
	        },

	        _doProcessBlock: function (M, offset) {
	            // Shortcut
	            var X = this._X;

	            // Iterate the system
	            nextState.call(this);

	            // Generate four keystream words
	            S[0] = X[0] ^ (X[5] >>> 16) ^ (X[3] << 16);
	            S[1] = X[2] ^ (X[7] >>> 16) ^ (X[5] << 16);
	            S[2] = X[4] ^ (X[1] >>> 16) ^ (X[7] << 16);
	            S[3] = X[6] ^ (X[3] >>> 16) ^ (X[1] << 16);

	            for (var i = 0; i < 4; i++) {
	                // Swap endian
	                S[i] = (((S[i] << 8)  | (S[i] >>> 24)) & 0x00ff00ff) |
	                       (((S[i] << 24) | (S[i] >>> 8))  & 0xff00ff00);

	                // Encrypt
	                M[offset + i] ^= S[i];
	            }
	        },

	        blockSize: 128/32,

	        ivSize: 64/32
	    });

	    function nextState() {
	        // Shortcuts
	        var X = this._X;
	        var C = this._C;

	        // Save old counter values
	        for (var i = 0; i < 8; i++) {
	            C_[i] = C[i];
	        }

	        // Calculate new counter values
	        C[0] = (C[0] + 0x4d34d34d + this._b) | 0;
	        C[1] = (C[1] + 0xd34d34d3 + ((C[0] >>> 0) < (C_[0] >>> 0) ? 1 : 0)) | 0;
	        C[2] = (C[2] + 0x34d34d34 + ((C[1] >>> 0) < (C_[1] >>> 0) ? 1 : 0)) | 0;
	        C[3] = (C[3] + 0x4d34d34d + ((C[2] >>> 0) < (C_[2] >>> 0) ? 1 : 0)) | 0;
	        C[4] = (C[4] + 0xd34d34d3 + ((C[3] >>> 0) < (C_[3] >>> 0) ? 1 : 0)) | 0;
	        C[5] = (C[5] + 0x34d34d34 + ((C[4] >>> 0) < (C_[4] >>> 0) ? 1 : 0)) | 0;
	        C[6] = (C[6] + 0x4d34d34d + ((C[5] >>> 0) < (C_[5] >>> 0) ? 1 : 0)) | 0;
	        C[7] = (C[7] + 0xd34d34d3 + ((C[6] >>> 0) < (C_[6] >>> 0) ? 1 : 0)) | 0;
	        this._b = (C[7] >>> 0) < (C_[7] >>> 0) ? 1 : 0;

	        // Calculate the g-values
	        for (var i = 0; i < 8; i++) {
	            var gx = X[i] + C[i];

	            // Construct high and low argument for squaring
	            var ga = gx & 0xffff;
	            var gb = gx >>> 16;

	            // Calculate high and low result of squaring
	            var gh = ((((ga * ga) >>> 17) + ga * gb) >>> 15) + gb * gb;
	            var gl = (((gx & 0xffff0000) * gx) | 0) + (((gx & 0x0000ffff) * gx) | 0);

	            // High XOR low
	            G[i] = gh ^ gl;
	        }

	        // Calculate new state values
	        X[0] = (G[0] + ((G[7] << 16) | (G[7] >>> 16)) + ((G[6] << 16) | (G[6] >>> 16))) | 0;
	        X[1] = (G[1] + ((G[0] << 8)  | (G[0] >>> 24)) + G[7]) | 0;
	        X[2] = (G[2] + ((G[1] << 16) | (G[1] >>> 16)) + ((G[0] << 16) | (G[0] >>> 16))) | 0;
	        X[3] = (G[3] + ((G[2] << 8)  | (G[2] >>> 24)) + G[1]) | 0;
	        X[4] = (G[4] + ((G[3] << 16) | (G[3] >>> 16)) + ((G[2] << 16) | (G[2] >>> 16))) | 0;
	        X[5] = (G[5] + ((G[4] << 8)  | (G[4] >>> 24)) + G[3]) | 0;
	        X[6] = (G[6] + ((G[5] << 16) | (G[5] >>> 16)) + ((G[4] << 16) | (G[4] >>> 16))) | 0;
	        X[7] = (G[7] + ((G[6] << 8)  | (G[6] >>> 24)) + G[5]) | 0;
	    }

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.Rabbit.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.Rabbit.decrypt(ciphertext, key, cfg);
	     */
	    C.Rabbit = StreamCipher._createHelper(Rabbit);
	}());


	return CryptoJS.Rabbit;

}));
}(rabbit));

var rabbitLegacy = {exports: {}};

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, encBase64.exports, md5.exports, evpkdf.exports, cipherCore.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	(function () {
	    // Shortcuts
	    var C = CryptoJS;
	    var C_lib = C.lib;
	    var StreamCipher = C_lib.StreamCipher;
	    var C_algo = C.algo;

	    // Reusable objects
	    var S  = [];
	    var C_ = [];
	    var G  = [];

	    /**
	     * Rabbit stream cipher algorithm.
	     *
	     * This is a legacy version that neglected to convert the key to little-endian.
	     * This error doesn't affect the cipher's security,
	     * but it does affect its compatibility with other implementations.
	     */
	    var RabbitLegacy = C_algo.RabbitLegacy = StreamCipher.extend({
	        _doReset: function () {
	            // Shortcuts
	            var K = this._key.words;
	            var iv = this.cfg.iv;

	            // Generate initial state values
	            var X = this._X = [
	                K[0], (K[3] << 16) | (K[2] >>> 16),
	                K[1], (K[0] << 16) | (K[3] >>> 16),
	                K[2], (K[1] << 16) | (K[0] >>> 16),
	                K[3], (K[2] << 16) | (K[1] >>> 16)
	            ];

	            // Generate initial counter values
	            var C = this._C = [
	                (K[2] << 16) | (K[2] >>> 16), (K[0] & 0xffff0000) | (K[1] & 0x0000ffff),
	                (K[3] << 16) | (K[3] >>> 16), (K[1] & 0xffff0000) | (K[2] & 0x0000ffff),
	                (K[0] << 16) | (K[0] >>> 16), (K[2] & 0xffff0000) | (K[3] & 0x0000ffff),
	                (K[1] << 16) | (K[1] >>> 16), (K[3] & 0xffff0000) | (K[0] & 0x0000ffff)
	            ];

	            // Carry bit
	            this._b = 0;

	            // Iterate the system four times
	            for (var i = 0; i < 4; i++) {
	                nextState.call(this);
	            }

	            // Modify the counters
	            for (var i = 0; i < 8; i++) {
	                C[i] ^= X[(i + 4) & 7];
	            }

	            // IV setup
	            if (iv) {
	                // Shortcuts
	                var IV = iv.words;
	                var IV_0 = IV[0];
	                var IV_1 = IV[1];

	                // Generate four subvectors
	                var i0 = (((IV_0 << 8) | (IV_0 >>> 24)) & 0x00ff00ff) | (((IV_0 << 24) | (IV_0 >>> 8)) & 0xff00ff00);
	                var i2 = (((IV_1 << 8) | (IV_1 >>> 24)) & 0x00ff00ff) | (((IV_1 << 24) | (IV_1 >>> 8)) & 0xff00ff00);
	                var i1 = (i0 >>> 16) | (i2 & 0xffff0000);
	                var i3 = (i2 << 16)  | (i0 & 0x0000ffff);

	                // Modify counter values
	                C[0] ^= i0;
	                C[1] ^= i1;
	                C[2] ^= i2;
	                C[3] ^= i3;
	                C[4] ^= i0;
	                C[5] ^= i1;
	                C[6] ^= i2;
	                C[7] ^= i3;

	                // Iterate the system four times
	                for (var i = 0; i < 4; i++) {
	                    nextState.call(this);
	                }
	            }
	        },

	        _doProcessBlock: function (M, offset) {
	            // Shortcut
	            var X = this._X;

	            // Iterate the system
	            nextState.call(this);

	            // Generate four keystream words
	            S[0] = X[0] ^ (X[5] >>> 16) ^ (X[3] << 16);
	            S[1] = X[2] ^ (X[7] >>> 16) ^ (X[5] << 16);
	            S[2] = X[4] ^ (X[1] >>> 16) ^ (X[7] << 16);
	            S[3] = X[6] ^ (X[3] >>> 16) ^ (X[1] << 16);

	            for (var i = 0; i < 4; i++) {
	                // Swap endian
	                S[i] = (((S[i] << 8)  | (S[i] >>> 24)) & 0x00ff00ff) |
	                       (((S[i] << 24) | (S[i] >>> 8))  & 0xff00ff00);

	                // Encrypt
	                M[offset + i] ^= S[i];
	            }
	        },

	        blockSize: 128/32,

	        ivSize: 64/32
	    });

	    function nextState() {
	        // Shortcuts
	        var X = this._X;
	        var C = this._C;

	        // Save old counter values
	        for (var i = 0; i < 8; i++) {
	            C_[i] = C[i];
	        }

	        // Calculate new counter values
	        C[0] = (C[0] + 0x4d34d34d + this._b) | 0;
	        C[1] = (C[1] + 0xd34d34d3 + ((C[0] >>> 0) < (C_[0] >>> 0) ? 1 : 0)) | 0;
	        C[2] = (C[2] + 0x34d34d34 + ((C[1] >>> 0) < (C_[1] >>> 0) ? 1 : 0)) | 0;
	        C[3] = (C[3] + 0x4d34d34d + ((C[2] >>> 0) < (C_[2] >>> 0) ? 1 : 0)) | 0;
	        C[4] = (C[4] + 0xd34d34d3 + ((C[3] >>> 0) < (C_[3] >>> 0) ? 1 : 0)) | 0;
	        C[5] = (C[5] + 0x34d34d34 + ((C[4] >>> 0) < (C_[4] >>> 0) ? 1 : 0)) | 0;
	        C[6] = (C[6] + 0x4d34d34d + ((C[5] >>> 0) < (C_[5] >>> 0) ? 1 : 0)) | 0;
	        C[7] = (C[7] + 0xd34d34d3 + ((C[6] >>> 0) < (C_[6] >>> 0) ? 1 : 0)) | 0;
	        this._b = (C[7] >>> 0) < (C_[7] >>> 0) ? 1 : 0;

	        // Calculate the g-values
	        for (var i = 0; i < 8; i++) {
	            var gx = X[i] + C[i];

	            // Construct high and low argument for squaring
	            var ga = gx & 0xffff;
	            var gb = gx >>> 16;

	            // Calculate high and low result of squaring
	            var gh = ((((ga * ga) >>> 17) + ga * gb) >>> 15) + gb * gb;
	            var gl = (((gx & 0xffff0000) * gx) | 0) + (((gx & 0x0000ffff) * gx) | 0);

	            // High XOR low
	            G[i] = gh ^ gl;
	        }

	        // Calculate new state values
	        X[0] = (G[0] + ((G[7] << 16) | (G[7] >>> 16)) + ((G[6] << 16) | (G[6] >>> 16))) | 0;
	        X[1] = (G[1] + ((G[0] << 8)  | (G[0] >>> 24)) + G[7]) | 0;
	        X[2] = (G[2] + ((G[1] << 16) | (G[1] >>> 16)) + ((G[0] << 16) | (G[0] >>> 16))) | 0;
	        X[3] = (G[3] + ((G[2] << 8)  | (G[2] >>> 24)) + G[1]) | 0;
	        X[4] = (G[4] + ((G[3] << 16) | (G[3] >>> 16)) + ((G[2] << 16) | (G[2] >>> 16))) | 0;
	        X[5] = (G[5] + ((G[4] << 8)  | (G[4] >>> 24)) + G[3]) | 0;
	        X[6] = (G[6] + ((G[5] << 16) | (G[5] >>> 16)) + ((G[4] << 16) | (G[4] >>> 16))) | 0;
	        X[7] = (G[7] + ((G[6] << 8)  | (G[6] >>> 24)) + G[5]) | 0;
	    }

	    /**
	     * Shortcut functions to the cipher's object interface.
	     *
	     * @example
	     *
	     *     var ciphertext = CryptoJS.RabbitLegacy.encrypt(message, key, cfg);
	     *     var plaintext  = CryptoJS.RabbitLegacy.decrypt(ciphertext, key, cfg);
	     */
	    C.RabbitLegacy = StreamCipher._createHelper(RabbitLegacy);
	}());


	return CryptoJS.RabbitLegacy;

}));
}(rabbitLegacy));

(function (module, exports) {
(function (root, factory, undef) {
	{
		// CommonJS
		module.exports = factory(core.exports, x64Core.exports, libTypedarrays.exports, encUtf16.exports, encBase64.exports, encBase64url.exports, md5.exports, sha1.exports, sha256.exports, sha224.exports, sha512.exports, sha384.exports, sha3.exports, ripemd160.exports, hmac.exports, pbkdf2.exports, evpkdf.exports, cipherCore.exports, modeCfb.exports, modeCtr.exports, modeCtrGladman.exports, modeOfb.exports, modeEcb.exports, padAnsix923.exports, padIso10126.exports, padIso97971.exports, padZeropadding.exports, padNopadding.exports, formatHex.exports, aes.exports, tripledes.exports, rc4.exports, rabbit.exports, rabbitLegacy.exports);
	}
}(commonjsGlobal, function (CryptoJS) {

	return CryptoJS;

}));
}(cryptoJs));

var CryptoJS = cryptoJs.exports;

class Cypher {

  constructor() {
    const self = this;
    self._registerKey = 'kduD^!r8sl5#Vb$OpsD4!xWY8z#QH#WWTc4mNpmzg*TnVnMCZ^';
  }

  get(info) {
    const self = this;
    try {
      const bytes = CryptoJS.AES.decrypt(info, self._registerKey);
      const bias = bytes.toString(CryptoJS.enc.Utf8);
      return JSON.parse(bias);
    } catch (ex) {
      return {};
    }
  }

  set(obj) {
    const self = this;
    let retData;
    try {
      const info = JSON.stringify(obj);
      retData = CryptoJS.AES.encrypt(info, self._registerKey).toString();
    } catch(ex) {
      retData = '';
    } finally {
      return retData;
    }
  }
}

const cypher = new Cypher();

/**
 * Class for user registration in a user
 * @class
 */
class Register {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @param {object} params.registerId The registerId that comes with the registration page context
   * @return {string} orgname The orgname of the organization in the registerId
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  registerId: 'U2FsdGVkX1+xEq+sV6OSBr4aEVoiE9H1b4xzLe+vqmXB+ShVNc/FvJGxnIz4tZv6jBJkk4aQzz24O5koH+rGmdl/DjqfyWfENe5NFuQ+6xXhuOSN24Z+Topo87+e+CrRO8ox...'
   * };
   * const orgname = await api.user.register.getOrgname(params);
   */
  getOrgname(registerId) {
    const { orgname = '' } = cypher.get(registerId) || {};
    return orgname;
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to find task by id
   * @param {object} params Params to get task
   * @param {string} params.registerId The registerId that comes with the registration page context
   * @param {object} params.email The email to validate
   * @returns {promise<object>} data
   * @returns {boolean} data.success If the operation was successfully done (true|false)
   * @returns {boolean} data.userAlreadyExists If the user already exists (true|false), if true, then the other information is not returned
   * @returns {string} data.registrationEmailInfoRaw The fully cryptographed registration information
   * @returns {object} data.registrationEmailInfo The registration information
   * @returns {string} data.registrationEmailInfo.orgname The orgname
   * @returns {string} data.registrationEmailInfo.orgId The orgId of the organization
   * @returns {string} data.registrationEmailInfo.guid The unique id for the registration
   * @returns {object} data.registrationEmailInfo.emailValidation The email validation information
   * @returns {string} data.registrationEmailInfo.emailValidation.email The email that the code was sent to
   * @returns {string} data.registrationEmailInfo.emailValidation.code The 4 digit code to validate the email
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  registerId: 'U2FsdGVkX1+xEq+sV6OSBr4aEVoiE9H1b4xzLe+vqmXB+ShVNc/FvJGxnIz4tZv6jBJkk4aQzz24O5koH+rGmdl/DjqfyWfENe5NFuQ+6xXhuOSN24Z+Topo87+e+CrRO8ox...',
   *  email: 'myemail@company.com'
   * };
   * const retData = await api.user.register.validateEmail(params);
   */
  async validateEmail(params = {}) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.registerId, Joi__default["default"].string().required(), ' RegisterId for registration');
      Joi__default["default"].assert(params.email, Joi__default["default"].string().required(), ' The emnail to register');

      const { registerId = '', email = '' } = params;
      const registerInfo = cypher.get(registerId) || {};
      const infoData = { ...registerInfo, email };
      const payload = { info: cypher.set(infoData) };
      const apiCall = self._client
        .post(`/users/validate/email`, payload);

      const { success = false, info = '', userAlreadyExists = false } = self._returnData(await apiCall);
      const retData = { success, userAlreadyExists, registrationEmailInfoRaw: info, registrationEmailInfo: cypher.get(info) };
      return retData;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to register a user
   * @param {object} params Params to get task
   * @param {string} params.registerId The registerId that comes with the registration page context
   * @param {string} params.type=sign The type of the registration. By defailt,
   * @param {boolean} params.login=false If we want to login the user directly after registering the user successfully. If you have a redirect, the best option is to login automatically.
   * @param {object} params.emailInfo The information for the email validation
   * @param {string} params.emailInfo.email The email validation information
   * @param {string} params.emailInfo.code The 4 digit code to validate the email
   * @param {object} params.registerData The registration data
   * @param {string} params.registerData.name The name if the user
   * @param {string} params.registerData.registerEmail The email of the user
   * @param {string} params.registerData.phone The phone of the user
   * @param {string} params.registerData.idcard The ID card of the user
   * @param {string} params.registerData.registerPassword The user password in open text
   * @param {string} params.registerData.emailValidationCode The code used to validate the email
   * @param {string} params.registerData.phoneValidationCode The code used to validate the phone
   * @param {string} params.registerData.language The defaulf navigator language (i.e.: navigator.language)
   * @param {string} params.registerData.timezone The defaulf navigator timezone (i.e.: Intl.DateTimeFormat().resolvedOptions().timeZone)
   * @returns {promise<object>} data
   * @returns {boolean} data.success If the operation was successfully done (true|false)
   * @returns {boolean} data.userAlreadyExists If the user already exists (true|false), if true, then the other information is not returned
   * @returns {object} auth The full authentication data with session, if login is true.
   * @returns {string} auth.redirectUrl The url to redirect.
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params ={
   *     "registerId": 'U2FsdGVkX1+xEq+sV6OSBr4aEVoiE9H1b4xzLe+vqmXB+ShVNc/FvJGxnIz4tZv6jBJkk4aQzz24O5koH+rGmdl/DjqfyWfENe5NFuQ+6xXhuOSN24Z+Topo87+e+CrRO8ox...',
   *     "type": 'sign',
   *     "login": false,
   *     "emailInfo": {
   *       "code": "5974",
   *       "email": "cbtoto_1@mailinator.com"
   *     },
   *     "registerData": {
   *       "name": "Augusto Totlo",
   *       "registerEmail": "cbtoto_1@mailinator.com",
   *       "phone": "",
   *       "idcard": "",
   *       "dob": "1978-01-12T03:00:00.000Z",
   *       "registerPassword": "123456",
   *       "emailValidationCode": "5974",
   *       "phoneValidationCode": "",
   *       "language": "en-US",
   *       "timezone": "Europe/Dublin"
   *     }
   *   };
   * const retData = await api.user.register.execute(params);
   */
  async execute(params = {}) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.registerId, Joi__default["default"].string().required(), ' RegisterId for registration');
      Joi__default["default"].assert(params.emailInfo, Joi__default["default"].object().required(), ' The email info');
      Joi__default["default"].assert(params.registerData, Joi__default["default"].object().required(), ' The registerData');

      const {
        type = 'sign',
        registerId = '',
        emailInfo = {},
        registerData = {},
        login = false
      } = params;
      const registerInfo = cypher.get(registerId) || {};
      const payload = { ...registerInfo, type, login, emailInfo, registerData };
      const payloadInfo = { info: cypher.set(payload) };
      const apiCall = self._client
          .put(`/users/register`, payloadInfo);

      const { success = false, userAlreadyExists = false, auth } = self._returnData(await apiCall);
      const retData = { success, userAlreadyExists, auth };
      return retData;
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for user registration in a user
 * @class
 */
class Notification {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * Notification token types
   * @return {{FCM_CAPACITOR: string, FCM_WEB: string}}
   */
  get tokenTypes () {
    return {
      FCM_WEB: 'FCM_WEB',
      FCM_CAPACITOR: 'FCM_CAPACITOR'
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to add a notification token
   * @param {object} params Params to add notification token
   * @param {obhect} params.token The token value
   * @param {object} params.type The token type
   * @param {string} session Is token JWT of user NOT allow SU
   * @returns {promise<object>} data
   * @returns {boolean} data._id the id of the added token
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const params = {
   *  token: 'V6OSBr4aEVoiE9H1b4xzLe+vqmXB+ShVNc/FvJGxnIz4tZv6jBJkk4aQzz2',
   *  type: 'FCM_CAPACITOR'
   * };
   * const retData = await api.user.notification.addToken(params, session);
   */
  async addToken(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.token, Joi__default["default"].string().required(), 'Token value');
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required(), 'The type of the token');

      const apiCall = self._client
        .put(`/notifications/token`, params, self._setHeader(session));

      const retData = self._returnData(await apiCall);
      return retData;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to remove a notification token
   * @param {object} params Params to add notification token
   * @param {obhect} params.token The token value
   * @param {string} session Is token JWT of user NOT allow SU
   * @returns {promise<object>} data
   * @returns {boolean} data._id the id of the added token
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const params = {
   *  token:'V6OSBr4aEVoiE9H1b4xzLe+vqmXB+ShVNc/FvJGxnIz4tZv6jBJkk4aQzz2'
   * };
   * const retData = await api.user.notification.removeToken(params, session);
   */
  async removeToken(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.token, Joi__default["default"].string().required(), 'Token is required');

      const apiCall = self._client
          .delete(`/notifications/token/${params.token}`, self._setHeader(session));

      const retData = self._returnData(await apiCall);
      return retData;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description get new notifications
   * @param {string} session JWT token
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.notification.getNew(session);
   */
  async getNew(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');

      const apiCall = self._client.get('/organizations/notifications/new', self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description get old notifications
   * @param {string} session JWT token
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.notification.getOld(session);
   */
  async getOld(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');

      const apiCall = self._client.get('/organizations/notifications/old', self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

   /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set notification as read
   * @param {object} params Params to update the notification
   * @param {string} params.id Notification Id
   * @param {string} session JWT Token
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '34c344c43c34c344c43c'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.notification.setRead(params, session);
   */
    async setRead(params = {}, session) {
      const self = this;

      try {
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const {id} = params;

        const apiCall = self._client.put(`/organizations/notifications/${id}/read`, {}, self._setHeader(session));
        return self._returnData(await apiCall);
      } catch (ex) {
        throw ex;
      }
    }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set all notification of the logged user as read
   * @param {string} session JWT Token
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.notification.setReadAll(session);
   */
  async setReadAll(session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {id} = params;

      const apiCall = self._client.put(`/organizations/notifications/read/all`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

    /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set notification as unreaded
   * @param {object} params Params to update the notification
   * @param {string} params.id Notification Id
   * @param {string} session JWT Token
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '34c344c43c34c344c43c'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.notification.setUnread(params, session);
   */
    async setUnread(params = {}, session) {
      const self = this;

      try {
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const {id} = params;

        const apiCall = self._client.put(`/organizations/notifications/${id}/unread`, {}, self._setHeader(session));
        return self._returnData(await apiCall);
      } catch (ex) {
        throw ex;
      }
    }
}

/**
 * Class for user registration in a user
 * @class
 */
class Updates {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description get updates
   * @param {string} session JWT token
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.updates.get(session);
   */
  async get(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');

      const apiCall = self._client.get('/updates', self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

}

/**
 * Class for user registration in a user
 * @class
 */
class Help {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description get help topics for a user. Either by organizaiton product or by supplied filter. But always only the user language.
   * @param {object} filter a filter to apply. if empty, null or undefined, than we will bring the help topics by organizaiton product.
   * @param {string} session JWT token
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.help.getTopics({}, session);
   */
  async getTopics(filter = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');
      let query = '';
      if(!___default["default"].isEmpty(filter)) {
        const queryFilter = JSON.stringify(filter);
        query = `?filter=${queryFilter.toString('base64')}`;
      }
      const apiCall = self._client.get(`/help/topics${query}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to find helps from a topic
   * @param {object} params Params to get helps from topic
   * @param {object} params.id Topic id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '5dadd01dc4af3941d42f8c5c'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.help.get(params, session);
   */
  async get(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to helps from a topic');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Topic id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {id} = params;
      const apiCall = self._client.get(`/help/topic/${id}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get list of external URL help pages available for the logged user.
   * Returns help pages where the user has permission based on their groups or user ID.
   * @param {string} session Session, token JWT
   * @returns {promise<Array>} Array of external URL help pages with permissions
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const externalUrls = await api.user.help.listExternalUrls(session);
   * // Returns:
   * // [
   * //   {
   * //     _id: '...',
   * //     title: 'Help Page Title',
   * //     permissions: ['VIEW', 'CREATE_EXTERNAL_URL'],
   * //     showPoweredBy: true,
   * //     showCreatedBy: false
   * //   }
   * // ]
   */
  async listExternalUrls(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const apiCall = self._client.get('/help/external-urls', self._setHeader(session));
      return self._returnData(await apiCall, []);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a schedule associated with a help page.
   * Allows partial updates (e.g., just the cron expression).
   * @param {object} params Params for update
   * @param {string} params.id Schedule id (_id database)
   * @param {object} params.data Partial update data (e.g., { schedule: { cron: '0 9 * * *' } })
   * @param {string} session Session, token JWT
   * @returns {promise<object>} Updated schedule document
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   id: '5dadd01dc4af3941d42f8c5c',
   *   data: {
   *     schedule: { cron: '0 9 * * *' }
   *   }
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.help.updateSchedule(params, session);
   */
  async updateSchedule(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to update schedule');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Schedule id (_id database)');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Data to update');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { id, data } = params;
      const apiCall = self._client.put(`/help/schedule/${id}`, data, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

}

/**
 * Class for user datasource access, to be used with when creating new documents
 * @class
 */
class Datasource {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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

  _cleanIdCard(idcard = '') {
    return idcard.replace(/\D+/g,'');
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Method to get autocomplete data from a datasource
   * @param {object} params Params to add notification token
   * @param {string} params.orgId The user organization _id
   * @param {array<object>} params.dataSources The document type data sources information
   * @param {string} params.dataSources._id The document type data sources _id
   * @param {array<object>} params.dataSources.fields The document type data sources list of fields
   * @param {array<object>} params.documents The document list
   * @param {string} params.documents._id The document _id
   * @param {string} session Is token JWT of user NOT allow SU
   * @returns {promise<array>} docs The returned documents field with autocomplete
   * @returns {string} docs._id the _id of the document
   * @returns {object} data.docTypeFieldsData the field values
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const params = {
   *  orgId: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
   *  dataSources: [{}],
   *  documents: [{}]
   * };
   * const retData = await api.user.datasource.autocomplete(params, session);
   */
  async autocomplete(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'The organization _id is required');
      Joi__default["default"].assert(params.dataSources, Joi__default["default"].array().required(), 'Datasources is required');
      Joi__default["default"].assert(params.documents, Joi__default["default"].array().required(), ' Documents is required');

      const {
        documents = [],
        dataSources = [],
        orgId
      } = params;
      const aDocs = [];

      for(const doc of documents) {
        const newDoc = { guid: doc._id, dataSources: [] };
        for(const dataSource of dataSources) {
          const clonedDataSource = { _id: dataSource._id, fields: [] };
          const dataSourceFields = dataSource?.fields || [];
          for(const field of dataSourceFields) {
            const newField = {
              associatedFieldName: field.associatedFieldName,
              type: field.type,
              isPK: field.isPK,
              name: field.name
            };
            if(field.isPK) {
              newField.value = ___default["default"].get(doc, `docTypeFieldsData.${field.associatedFieldName}`);
              if(newField.type === 'Número Inteiro') {
                newField.value = parseInt(newField.value, 10);
              } else if(newField.type === 'Número Duplo') {
                newField.value = parseFloat(newField.value);
              } else if(newField.type === 'CPF') {
                newField.value = self._cleanIdCard(newField.value);
              } else if(newField.type === 'CNPJ') {
                newField.value = self._cleanIdCard(newField.value);
              }
            }
            if(___default["default"].get(newField, 'value.docTypeFieldsData.docTypeFieldsData')) {
              delete newField.value.docTypeFieldsData.docTypeFieldsData;
            }
            clonedDataSource.fields.push(newField);
          }
          newDoc.dataSources.push(clonedDataSource);
        }
        aDocs.push(newDoc);
      }

      const url = `/organizations/${orgId}/documents/datasources/autocomplete`;
      const dataParams = { docs: aDocs };
      const apiCall = self._client
        .post(url, dataParams, self._setHeader(session));

      const retData = self._returnData(await apiCall);
      return retData;
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for Pages, permission user
 * @class
 */
class Page {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get the available page for an application inside an organization
   * @param {object} params Params to get task
   * @param {object} params.orgId Organization id (_id database)
   * @param {object} params.appId application id (_id database)
   * @param {object} params.pageId page id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '55e4a3bd6be6b45210833fae',
   *  appId: '57e4a3bd6be6b45210833fa7',
   *  pageId: '57e4a3bd6be6b45210833fab'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.application.page.get(params, session);
   */
  async get(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.appId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.pageId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, appId, pageId} = params;
      const apiCall = self._client
        .get(`/organizations/${orgId}/applications/${appId}/page/${pageId}`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for Applications, permission user
 * @class
 */
class Application {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();
    self.page = new Page(options);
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get the available applications for this user in this organizations
   * @param {object} params Params to get task
   * @param {object} params.orgId Organization id (_id database)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.application.list(params, session);
   */
  async list(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId} = params;
      const apiCall = self._client
        .get(`/organizations/${orgId}/applications`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Changes the application for a user in an organization
   * @param {object} params Params to get task
   * @param {object} params.applicationId The application id to change to
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  applicationId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.application.changeApplication(params, session);
   */
  async changeApplication(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.applicationId, Joi__default["default"].string().required(), 'The application id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId} = params;
      const apiCall = self._client
          .put('/organizations/applications/change', { applicationId: params.applicationId  }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Gets the application and pages to start the cache process
   * @param {object} params
   * @param {object} params.orgId the orgId of this application
   * @param {object} params.appId the application id
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '55e4a3bd6be6b45210833f78',
   *  appId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.application.getCache(params, session);
   */
  async getCache(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'The organizations id');
      Joi__default["default"].assert(params.appId, Joi__default["default"].string().required(), 'The application id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, appId} = params;
      const apiCall = self._client
          .get(`/organizations/${orgId}/applications/${appId}/cache`, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for user settings
 * @class
 */
class Settings {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self._parent = options.parent;
    self._client = self._parent.dispatch.getClient();
    self.gender = {
      male: 1,
      female: 2,
      nonBinary: 3
    };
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Adds/updates a user settings
   * @param {object} settings Full user settings
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const settings = {
   *  areaId: '55e4a3bd6be6b45210833fae'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.settings.upsert(settings, session);
   */
  async upsert(settings, session) {
    const self = this;

    try {
      Joi__default["default"].assert(settings, Joi__default["default"].object().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.put(`/users/settings`, settings, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Gets the user settings. Returns an array of settings.
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * ret settings = await api.user.settings.get(session);
   */
  async get(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.get(`/users/settings`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Removes the user settings
   * @param {string} session Is token JWT of user NOT allow SU
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.settings.remove(session);
   */
  async remove(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.del(`/users/settings`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class user access to charts
 * @class
 */
class Chart {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get the data for a chart
   * @param {object} params Params to get helps from topic
   * @param {object} params.type Type of the chart data
   * @param {object} params.query The query if any
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  type: 'heatmap_data'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.dashboard.chart.getData(params, session);
   */
  async getData(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to helps from a topic');
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required(), 'Type of graph');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { type, query = {} } = params;
      const apiCall = self._client.post(`/organizations/dashboard/chart/data/${type}`, query, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the question data from a chart data
   * @param {object} params Params to get helps from topic
   * @param {object} params.orgId The organization id of the question
   * @param {object} params.processId The process id of the question
   * @param {object} params.path The path of the question so we can retrieve it
   * @param {string} session Session, token JWT
   * @returns {promise} data the question data
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '637e7523f555fabdfb1ed7b6',
   *  processId: '123e7523f555fabdfb1ed7c6',
   *  path: 'Checklist.Group Name.Field Name'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.dashboard.chart.getQuestion(params, session);
   */
  async getQuestion(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to helps from a topic');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'The organization id of the question');
      Joi__default["default"].assert(params.processId, Joi__default["default"].string().required(), 'The process id of the question');
      Joi__default["default"].assert(params.path, Joi__default["default"].string().required(), 'The path of the field of the question');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const apiCall = self._client.post(`/organizations/dashboard/chart/question/data`, params, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class user access to reports
 * @class
 */
class Report {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get the data for a report
   * @param {object} params Params to get helps from topic
   * @param {object} params.type Type of the report data
   * @param {object} params.query The query if any (to search documents)
   * @param {string} session Session, token JWT
   * @returns {promise}
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  type: '[REPORTS] Myndie:vat_data',
   *  query: { ... } // the last query to search documents
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.dashboard.report.getData(params, session);
   */
  async getData(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to helps from a topic');
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required(), 'Type of graph');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { type, query = {} } = params;
      const apiCall = self._client.post(`/organizations/dashboard/report/data/${type}`, query, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class user access to dashboards
 * @class
 */
class Dashboard {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();
    self._chart = new Chart(options);
    self._report = new Report(options);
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
        authorization: session,
      }
    };
  }

  /**
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description return the chart
   * @public
   */
    get chart() {
      const self = this;
      return self._chart;
  }

  /**
   * @author Augusto Pissarra <abernardo.br@gmail.com>
   * @description return the report
   * @public
   */
  get report() {
    const self = this;
    return self._report;
  }
}

/**
 * Class for task, permission user
 * @class
 */
class Kanban {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();
    self.available = new TaskAvailable(options);
    self.mytasks = new MyTasks(options);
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Retrieves the Kanban board data for a specified organization process
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.orgProcessName - The name of the organization process
   * @param {string} params.flowId - Flow id for the specific kanban flow
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to Kanban board data
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {Array} returns.data.kanban - Array of status columns with their tasks
   * @returns {string} returns.data.kanban[].id - Unique identifier for the status column
   * @returns {string} returns.data.kanban[].title - Display title of the status column
   * @returns {boolean} returns.data.kanban[].isExpanded - Whether the status column is expanded or collapsed
   * @returns {Array} returns.data.kanban[].taskList - Array of tasks within this status column
   * @returns {Array} returns.data.kanban[].statusTagsList - List of status tags available for filtering
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   orgProcessName: 'employee-onboarding',
   *   flowId: 'Task_16888el'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const kanbanData = await api.user.kanban.get(params, session);
   *
   * Expected response structure:
   * {
   *   success: true,
   *   kanban: [
   *     {
   *       id: 'pending',
   *       title: 'Pending Tasks',
   *       isExpanded: true,
   *       taskList: [
   *         { taskId: '507f1f77bcf86cd799439011', title: 'Review Document', ... },
   *         { taskId: '507f1f77bcf86cd799439012', title: 'Approve Request', ... }
   *       ],
   *       statusTagsList: ['urgent', 'review', 'approved', 'rejected']
   *     },
   *     {
   *       id: 'in-progress',
   *       title: 'In Progress',
   *       isExpanded: true,
   *       taskList: [...],
   *       statusTagsList: ['urgent', 'review', 'approved', 'rejected']
   *     }
   *   ]
   * }
   */
  async get(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get task');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.orgProcessName, Joi__default["default"].string().required(), 'The organization process name');
      Joi__default["default"].assert(params.flowId, Joi__default["default"].string().required(), 'Flow id for the specific kanban flow');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, orgProcessName, flowId } = params;

      // Build API endpoint with flowId as part of the path
      const endpoint = `/organization/${orgId}/kanban/${orgProcessName}/flow/${flowId}`;

      const apiCall = self._client
          .get(endpoint, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates the tasks order and status
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {Array} params.tasks - Array of task objects containing taskId and order
   * @param {string} params.tasks[].taskId - The unique identifier of the task to update
   * @param {number} params.tasks[].order - The new order position for the task
   * @param {string} params.tasks[].status - The status of the task
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   tasks: [
   *     { taskId: '507f1f77bcf86cd799439011', order: 0, status: '507f1f77bcf86cd799439012' },
   *     { taskId: '507f1f77bcf86cd799439012', order: 1, status: '507f1f77bcf86cd799439012' },
   *     { taskId: '507f1f77bcf86cd799439013', order: 0, status: '507f1f77bcf86cd799439013' }
   *   ]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.updateTasksOrder(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "One or more tasks not found"
   * }
   */
  async update(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to update tasks order');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.tasks, Joi__default["default"].array().required(), 'Array of task objects containing taskId and order');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, tasks } = params;

      // Build API endpoint for updating multiple tasks order
      const endpoint = `/organization/${orgId}/kanban/tasks`;

      const apiCall = self._client
          .put(endpoint, { tasks }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates the order of a task in its status column on the Kanban board
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.taskId - The ID of the task to update
   * @param {number} params.order - The new order position of the task
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '507f1f77bcf86cd799439011',
   *   order: 3
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.updateTaskOrder(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "Task not found"
   * }
   */
  async updateTaskOrder(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to update task order');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'The ID of the task to update');
      Joi__default["default"].assert(params.order, Joi__default["default"].number().required(), 'The new order position of the task');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId, order } = params;

      // Build API endpoint for updating task order
      const endpoint = `/organization/${orgId}/kanban/task/${taskId}/order`;

      const apiCall = self._client
          .put(endpoint, { order }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates the order of multiple tasks in their status columns on the Kanban board
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {Array} params.tasks - Array of task objects containing taskId and order
   * @param {string} params.tasks[].taskId - The unique identifier of the task to update
   * @param {number} params.tasks[].order - The new order position for the task
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   tasks: [
   *     { taskId: '507f1f77bcf86cd799439011', order: 1 },
   *     { taskId: '507f1f77bcf86cd799439012', order: 2 },
   *     { taskId: '507f1f77bcf86cd799439013', order: 3 }
   *   ]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.updateTasksOrder(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "One or more tasks not found"
   * }
   */
  async updateTasksOrder(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to update tasks order');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.tasks, Joi__default["default"].array().required(), 'Array of task objects containing taskId and order');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, tasks } = params;

      // Build API endpoint for updating multiple tasks order
      const endpoint = `/organization/${orgId}/kanban/task/orders`;

      const apiCall = self._client
          .put(endpoint, { tasks }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates the status of a task on the Kanban board when moved between columns
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.taskId - The ID of the task to update
   * @param {string} params.status - The new status value for the task
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '507f1f77bcf86cd799439011',
   *   status: 'in-progress'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.updateTaskStatus(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "Task not found"
   * }
   */
  async updateTaskStatus(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to update task status');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'The ID of the task to update');
      Joi__default["default"].assert(params.status, Joi__default["default"].string().required(), 'The new status value for the task');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId, status } = params;

      // Build API endpoint for updating task status
      const endpoint = `/organization/${orgId}/kanban/task/${taskId}/status`;

      const apiCall = self._client
          .put(endpoint, { status }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Adds a tag to a task on the Kanban board without creating duplicates
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.taskId - The ID of the task to update
   * @param {string} params.tag - The tag to add to the task
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '507f1f77bcf86cd799439011',
   *   tag: 'urgent'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.addTaskTag(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "Task not found"
   * }
   */
  async addTaskTag(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to add task tag');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'The ID of the task to update');
      Joi__default["default"].assert(params.tag, Joi__default["default"].string().required(), 'The tag to add to the task');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId, tag } = params;

      // Build API endpoint for adding task tag
      const endpoint = `/organization/${orgId}/kanban/task/${taskId}/tag`;

      const apiCall = self._client
          .put(endpoint, { tag }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Removes a specific tag from a task on the Kanban board
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.taskId - The ID of the task to update
   * @param {string} params.tag - The tag to remove from the task
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   taskId: '507f1f77bcf86cd799439011',
   *   tag: 'urgent'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.removeTaskTag(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "Task not found"
   * }
   */
  async removeTaskTag(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to remove task tag');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.taskId, Joi__default["default"].string().required(), 'The ID of the task to update');
      Joi__default["default"].assert(params.tag, Joi__default["default"].string().required(), 'The tag to remove from the task');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, taskId, tag } = params;

      // Build API endpoint for removing task tag
      const endpoint = `/organization/${orgId}/kanban/task/${taskId}/tag/${tag}`;

      const apiCall = self._client
          .delete(endpoint, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Updates the status list order for a specific flow in an organization process on the Kanban board
   *  Can also be used to update the name, expanded and or the color value of an status of the status list
   *  That is: updates the whole status list
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.orgProcessName - The name of the organization process
   * @param {string} params.flowId - The id of the organization process step flowId
   * @param {Array} params.statusList - The status list with new order
   * @param {Object} params.statusList[] - Status object configuration
   * @param {string} params.statusList[].guid - The guid of the status (the id)
   * @param {string} params.statusList[].value - The title of the status
   * @param {boolean} params.statusList[].expanded - If the status column is expanded or not
   * @param {string} params.statusList[].color - The hexadecimal color code for the status
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   orgProcessName: 'employee-onboarding',
   *   flowId: 'Task_16888el',
   *   statusList: [
   *     { value: 'Pending', expanded: true, color: '#FF6B6B' },
   *     { value: 'In Progress', expanded: true, color: '#4ECDC4' },
   *     { value: 'Under Review', expanded: false, color: '#45B7D1' },
   *     { value: 'Completed', expanded: true, color: '#96CEB4' }
   *   ]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.updateStatusList(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "Organization process not found"
   * }
   */
  async updateStatusList(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to update status list');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.orgProcessName, Joi__default["default"].string().required(), 'The name of the organization process');
      Joi__default["default"].assert(params.flowId, Joi__default["default"].string().required(), 'The id of the organization process step flowId');
      Joi__default["default"].assert(params.statusList, Joi__default["default"].array().required(), 'The status list with new order');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const { orgId, orgProcessName, flowId, statusList } = params;

      // Build API endpoint for updating status list
      const endpoint = `/organization/${orgId}/kanban/${orgProcessName}/flow/${flowId}`;

      const apiCall = self._client
          .put(endpoint, { statusList }, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Starts a new task in the Kanban board for a specific organization process
   * @description It will create the task, set the new order for all tasks (if you send them) and return the the task
   * @description The new task is the full object of the task, like when you search the task
   * @param {Object} params - Parameters object
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} params.orgProcessName - The name of the organization process
   * @param {string} [params.title=''] - The title of the new task (optional, may be empty)
   * @param {string} params.status - The status id of the new task
   * @param {Array} [params.tags] - Array of tag ids for the new task (optional)
   * @param {Array} [params.tasks] - The task ids, in their current order, of each task inside the same status (optional)
   * @param {string} session - Session, token JWT
   * @returns {promise} Promise that resolves to operation status
   * @returns {Object} returns.data - The response data containing:
   * @returns {boolean} returns.data.success - Indicates if the operation was successful
   * @returns {string} [returns.data.task] - The created task and its properties
   * @returns {string} [returns.data.error] - Error message if operation failed
   * @public
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '55e4a3bd6be6b45210833fae',
   *   orgProcessName: 'employee-onboarding',
   *   title: 'Complete employee documentation',
   *   status: '507f1f77bcf86cd799439014',
   *   tags: ['507f1f77bcf86cd799439015', '507f1f77bcf86cd799439016'],
   *   tasks: ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012']
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const result = await api.user.kanban.startTask(params, session);
   *
   * Expected response structure (success):
   * {
   *   success: true,
   *   task: { _id: '507f1f77bcf86cd799439013', ... }
   * }
   *
   * Expected response structure (error):
   * {
   *   success: false,
   *   error: "Organization process not found"
   * }
   */
  async startTask(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to start task');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.orgProcessName, Joi__default["default"].string().required(), 'The name of the organization process');
      // Optional and may be empty: a board that hides the title of its "+" creator starts an untitled task.
      Joi__default["default"].assert(params.title, Joi__default["default"].string().allow('').optional(), 'The title of the new task');
      Joi__default["default"].assert(params.status, Joi__default["default"].string().required(), 'The status id of the new task');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token JWT');

      const {
        orgId,
        orgProcessName,
        title,
        status,
        tags = [],
        tasks = []
      } = params;

      // Build API endpoint for starting a new task
      const endpoint = `/organization/${orgId}/kanban/${orgProcessName}/tasks`;

      const payload = {
        title: title || '',
        status,
        tags,
        tasks
      };

      const apiCall = self._client
          .put(endpoint, payload, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

// The Site's own objectId rule: ids go into the URL, so only 24 hex characters pass
const OBJECT_ID = Joi__default["default"].string().regex(/^[0-9a-f]{24}$/i).required();

// The OAuth providers the Site starts a flow for
const PROVIDERS = ['google', 'microsoft'];

// The kinds the test step tests (gdrive and sharepoint get their draft from the OAuth step)
const TEST_KINDS = ['ftp', 'url'];

// The secret a client sends (the Site's secretSchema): FTP {password}, or (sftp) {privateKey, passphrase?};
// never a plain string. '', null or absent keeps the stored one.
const SECRET = Joi__default["default"].object({
  password: Joi__default["default"].string().min(1),
  privateKey: Joi__default["default"].string().min(1),
  passphrase: Joi__default["default"].string().min(1),
}).xor('password', 'privateKey').with('passphrase', 'privateKey').allow(null, '');

// Boom needs a 4xx/5xx status; anything else falls back to 400 (the bad request the non-200 branch always threw)
const errorStatus = (status) => (Number.isInteger(status) && status >= 400 && status <= 599 ? status : 400);

/**
 * @class Document connections of an organization (Google Drive, SharePoint, FTP and open URLs that bring files
 *  into a document area + document type)
 */
class UserDocumentConnections {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw new Boom__default["default"].Boom(___default["default"].get(retData, 'message', 'No error message reported!'), { statusCode: errorStatus(retData.status) });
    } else {
      return ___default["default"].get(retData, 'data', def);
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
        const message = ___default["default"].get(ex, 'response.data.message') || ex.message || 'No error message reported!';
        throw new Boom__default["default"].Boom(message, { statusCode: errorStatus(ex.response.status) });
      }
      throw Boom__default["default"].badGateway('The Site could not be reached');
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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.docAreaName, Joi__default["default"].string(), 'Document area name');
      Joi__default["default"].assert(params.docTypeName, Joi__default["default"].string(), 'Document type name');
      Joi__default["default"].assert(params.kind, Joi__default["default"].string(), 'Connection kind');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string(), 'User id');
      Joi__default["default"].assert(params.page, Joi__default["default"].number().integer().min(1), 'Page');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number().integer().min(1).max(50), 'Items per page');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, docAreaName, docTypeName, kind, userId, page = 1, perPage = 50 } = params;
      const payload = ___default["default"].omitBy({ docAreaName, docTypeName, kind, userId, page, perPage }, ___default["default"].isUndefined);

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Connection data');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Connection data');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(params.removeDocuments, Joi__default["default"].boolean(), 'Remove the documents too');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.id, OBJECT_ID, 'Connection id');
      Joi__default["default"].assert(params.page, Joi__default["default"].number().integer().min(1), 'Page');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number().integer().min(1).max(20), 'Items per page');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.provider, Joi__default["default"].string().valid(...PROVIDERS).required(), 'Provider');
      Joi__default["default"].assert(params.draftId, OBJECT_ID.optional(), 'Draft id');
      Joi__default["default"].assert(params.connectionId, OBJECT_ID.optional(), 'Connection id');
      Joi__default["default"].assert(___default["default"].pick(params, ['draftId', 'connectionId']), Joi__default["default"].object().oxor('draftId', 'connectionId'), 'Draft id or connection id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, provider, draftId, connectionId } = params;
      const payload = ___default["default"].omitBy({ draftId, connectionId }, ___default["default"].isUndefined);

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.kind, Joi__default["default"].string().valid(...TEST_KINDS).required(), 'Connection kind');
      Joi__default["default"].assert(params.source, Joi__default["default"].object().required(), 'Connection source');
      // never Joi.assert the secret: its error would print the value
      if (SECRET.validate(params.secret).error) {
        throw Boom__default["default"].badRequest('Secret must be { password } or { privateKey, passphrase? }');
      }
      Joi__default["default"].assert(params.draftId, OBJECT_ID.optional(), 'Draft id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, kind, source, secret, draftId } = params;
      const payload = ___default["default"].omitBy({ kind, source, secret, draftId }, ___default["default"].isUndefined);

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, OBJECT_ID, 'Organization id');
      Joi__default["default"].assert(params.draftId, OBJECT_ID.optional(), 'Draft id');
      Joi__default["default"].assert(params.connectionId, OBJECT_ID.optional(), 'Connection id');
      Joi__default["default"].assert(___default["default"].pick(params, ['draftId', 'connectionId']), Joi__default["default"].object().xor('draftId', 'connectionId'), 'Draft id or connection id');
      Joi__default["default"].assert(params.parentId, Joi__default["default"].string().allow('', null), 'Parent folder id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, draftId, connectionId, parentId } = params;
      const payload = ___default["default"].omitBy({ draftId, connectionId, parentId }, ___default["default"].isUndefined);

      const apiCall = self._client.post(`/organizations/${orgId}/documentconnections/browse`, payload, self._setHeader(session));
      return self._returnData(await self._call(apiCall));
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class API request, user permission level
 */
class Users {
  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @constructor
   * @param {object} options Params of the constructor
   * @param {object} options.parent This of the pararent
   */
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.document = new Documents(options);
    self.datasource = new Datasource(options);
    self.organization = new Organization$1(options);
    self.process = new Process(options);
    self.task = new Task(options);
    self.user = self.profile = new User(options);
    self.settings = new Settings(options);
    self.register = new Register(options);
    self.notification = new Notification(options);
    self.updates = new Updates(options);
    self.help = new Help(options);
    self.application = new Application(options);
    self.dashboard = new Dashboard(options);
    self.kanban = new Kanban(options);
    self.documentconnections = new UserDocumentConnections(options);
  }
}

/**
 * Admin Class for documents, permission admin
 * @class
 */
class AdminDocuments {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Advanced search of document in elastic search ussing system manager
   * @param {!object} params - Params to search document
   * @param {!string} params.docId - Document id (_id database)
   * @param {!object} params.query - Query to search in elastic search
   * @param {!string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   docId: '5edd11c46b6ce9729c2c297c',
   *   query: {
   *      "query": {
   *        "bool": {
   *          "minimum_should_match": 1,
   *          "should": [
   *            {
   *              "match": {
   *                "locationText.keyword": {
   *                  "query": "sao pau"
   *                }
   *              }
   *            },
   *            {
   *              "wildcard": {
   *                "locationText.normalized": "*sao pau*"
   *              }
   *            }
   *          ]
   *        }
   *      }
   *    }
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.document.advancedSearch(params, session);
   */
  async advancedSearch(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to search document');
      Joi__default["default"].assert(params.docId, Joi__default["default"].string().required(), 'Document ID');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'eQuery, query to search document in elastic search');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session is token JWT');

      const {docId: docTypeId, query} = params;
      const payload = {docTypeId, query};

      const apiCall = self._client.post(`/admin/documents/search`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get document by id
   * @param {object} params - Params to get document by id
   * @param {string} params.docId - Document id (_id database)
   * @param {string} params.orgId - Organization id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  docId: '5edd11c46b6ce9729c2c297c',
   *  orgId: '55e4a3bd6be6b45210833fae'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.document.findById(params, session);
   */
  async findById(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get document by id');
      Joi__default["default"].assert(params.docId, Joi__default["default"].string().required(), 'Document id (_id database)');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session is token JWT');

      const {docId, orgId} = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/documents/${docId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Request signed url url to put or get
   * @param {object} params Params to request signed url
   * @param {string} params.methodType Method type HTTP get or put
   * @param {string} params.docId The unique id of the document
   * @param {string} apiKey Api Key as permission to use this functionality
   * @return {Promise<object>} doc Returned document data with the signed url
   * @return {string} doc.docId Document id
   * @return {string} doc.name The name of the document, which is the fileName
   * @return {string} doc.areaId docAreaId of the document
   * @return {string} doc.type the document mimi type
   * @return {string} doc.signedUrl the signed URL to upload
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  methodType: 'put',
   *  docId: '5dadd01dc4af3941d42f8c5c'
   * };
   * const apiKey: '...';
   * const { docId, name, areaId, type, signedUrl } = await api.admin.document.signedUrl(params, apiKey);
   *
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  methodType: 'get',
   *  docId: '5dadd01dc4af3941d42f8c5c'
   * };
   * const apiKey: '...';
   * const { signedUrl, imageType } = await api.admin.document.signedUrl(params, apiKey);
   */
  async signedUrl(params = {}, apiKey) {
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.methodType, Joi__default["default"].string().required());
    Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
    Joi__default["default"].assert(apiKey, Joi__default["default"].string().required());

    const self = this;
    const { methodType, docId } = params;
    const url = `/api/documents/signedurl?apiKey=${apiKey}&methodType=${methodType}&docId=${docId}`;
    const apiCall = self._client
        .get(url);

    return self._returnData(await apiCall);
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a document content
   * @param {object} params Params to request signed url
   * @param {string} params.content The content text
   * @param {string} params.docId The unique id of the document
   * @param {string} apiKey Api Key as permission to use this functionality
   * @return {Promise<object>} doc Returned document data with the signed url
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  content: 'some text...',
   *  docId: '5dadd01dc4af3941d42f8c5c'
   * };
   * const apiKey: '...';
   * await api.admin.document.updateContent(params, apiKey);
   */
  async updateContent(params = {}, apiKey) {
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.content, Joi__default["default"].string().required());
    Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
    Joi__default["default"].assert(apiKey, Joi__default["default"].string().required());

    const self = this;
    const { content, docId } = params;
    const url = `/api/documents/${docId}/content?apiKey=${apiKey}`;
    const data = { content };
    const apiCall = self._client
        .put(url, data, {
          maxContentLength: Infinity,
          maxBodyLength: Infinity
        });
    return self._returnData(await apiCall);
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a document content
   * @param {object} params Params to request signed url
   * @param {string} params.content The content text
   * @param {string} params.docId The unique id of the document
   * @param {string} params.searchablePDFURL The searchable PDF Url
   * @param {object} params.overlay The overlay information
   * @param {array} params.entities The list of entities extracted from the text
   * @param {object} params.language The language detected
   * @param {string} params.language.name The language name detected
   * @param {string} params.language.confidence The confidence that it is the language
   * @param {string} apiKey Api Key as permission to use this functionality
   * @return {Promise<object>} doc Returned document data with the signed url
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  content: 'some text...',
   *  docId: '5dadd01dc4af3941d42f8c5c'
   * };
   * const apiKey: '...';
   * await api.admin.document.updateContent(params, apiKey);
   */
  async updateAI(params = {}, apiKey) {
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
    Joi__default["default"].assert(apiKey, Joi__default["default"].string().required());

    const self = this;
    const { docId } = params;
    delete params.docId;
    const url = `/api/documents/${docId}/ai?apiKey=${apiKey}`;
    const apiCall = self._client
        .put(url, params, {
          maxContentLength: Infinity,
          maxBodyLength: Infinity
        });
    return self._returnData(await apiCall);
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the content of a document
   * @param {object} params Params to request signed url
   * @param {string} params.docId The unique id of the document
   * @param {string} params.page The page, from 0, or 'all' if all pages (the full content)
   * @param {string} apiKey Api Key as permission to use this functionality
   * @return {Promise<object>} data the document content
   * @return {string} data._id the _id of the document
   * @return {string} data.content all the pages or if asked by page, just one page, the one requested
   * @return {string} data.content.TextOverlay the overlay text if requested
   * @return {string} data.content.ParsedText the page text content
   * @return {number} data.total the total number of pages
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  page: '0',
   *  docId: '5dadd01dc4af3941d42f8c5c'
   * };
   * const apiKey: '...';
   * await api.admin.document.getContent(params, apiKey);
   */
  async getContent(params = {}, apiKey) {
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.docId, Joi__default["default"].string().required());
    Joi__default["default"].assert(params.page, Joi__default["default"].string().required());
    Joi__default["default"].assert(apiKey, Joi__default["default"].string().required());

    const self = this;
    const { page, docId } = params;
    const url = `/api/documents/${docId}/content/${page}?apiKey=${apiKey}`;
    const apiCall = self._client
        .get(url);
    return self._returnData(await apiCall);
  }

  /**
   *
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get the data of a document
   * @param {object} params Params to request signed url
   * @param {string} params.id The unique id of the document
   * @param {string} apiKey Api Key as permission to use this functionality
   * @return {Promise<object>} data the document data
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  id: '5dadd01dc4af3941d42f8c5c'
   * };
   * const apiKey: '...';
   * await api.admin.document.getDocumentData(params, apiKey);
   */
  async getDocumentData(params = {}, apiKey) {
    Joi__default["default"].assert(params, Joi__default["default"].object().required());
    Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
    Joi__default["default"].assert(apiKey, Joi__default["default"].string().required());

    const self = this;
    const { id } = params;
    const url = `/api/documents/${id}?apiKey=${apiKey}`;
    const apiCall = self._client
        .get(url);
    return self._returnData(await apiCall);
  }

}

/**
 * Admin Class for forms, permission admin
 * @class
 */
class AdminForm {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get the types for forms
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '55e4a3bd6be6b45210833fae',
   *  orgId: '5edd11c46b6ce9729c2c297c',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.form.findById(params, session);
   */
   get types() {
    return {
       BUSINESS: 1,
       ADVANCED: 2,
       CHECKLIST: 3,
       EXTERNAL: 4
    };
   }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get advance form by ID
   * @param {object} params Params to find form by id
   * @param {string} params.id Formulary Id (_id database)
   * @param {string} params.orgId Organization Id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '55e4a3bd6be6b45210833fae',
   *  orgId: '5edd11c46b6ce9729c2c297c',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.form.findById(params, session);
   */
  async findById(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {id, orgId} = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgforms/${id}/form`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

   /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Request signed url url to put or get
   * @param {object} params - Params to get form list
   * @param {string} params.orgId - Organization id (_id database)
   * @param {number} params.page=1 - Page of pagination
   * @param {number} params.perPage=200 - Items per page
   * @param {object} params.type=2 - Form type (1 to Business or 2 to Advanced)
   * @param {object} params.project={_id: 1, name: 1} - Fields to project
   * @param {object} params.sort={name: 1} - Sort fields
   * @param {string} session - Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  orgId: '5dadd01dc4af3941d42f8c5c',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.form.getFormList(params, session);
   */
  async getFormList(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get form list');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id (_id database)');
      Joi__default["default"].assert(params.page, Joi__default["default"].number(), 'Page of pagination');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number(), 'Items per page');
      Joi__default["default"].assert(params.type, Joi__default["default"].number(), 'Form type (1 to Business or 2 to Advanced)');
      Joi__default["default"].assert(params.project, Joi__default["default"].object(), 'Fields to project');
      Joi__default["default"].assert(params.sort, Joi__default["default"].object(), 'Sort fields for');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const PROJECTION_DEFAULT = {_id: 1, name: 1};
      const SORT_DEFAULT = {name: 1};

      const {
        orgId,
        page = 1,
        perPage = 200,
        type = self.types.ADVANCED,
        project = PROJECTION_DEFAULT,
        sort = SORT_DEFAULT
      } = params;

      const payloadToSend = { orgId, type, $project: project, sort };

      const apiCall = self._client
        .post(`/admin/organizations/${orgId}/orgforms?page=${page}&perPage=${perPage}`, payloadToSend, self._setHeader(session));

      return self._returnData(await apiCall);

    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for notification, permission admin
 * @class
 */
class AdminNotification {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self.client = self.parent.dispatch.getClient();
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Send real time notification
   * @param {object} params Params to send notification
   * @param {string} params.userIds Users to send notification
   * @param {object} params.message Object with data to send user
   * @param {object} session Session, token JWT
   * @returns {Promise<*>}
   */
  async realTime(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Object with params to add notifications');
      Joi__default["default"].assert(params.userIds, Joi__default["default"].array().required(), 'OrgId of the user SU');
      Joi__default["default"].assert(params.message, Joi__default["default"].object().required(), 'Object with data to send user');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const apiCall = self.client.post(`/admin/send/notifications`, params, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create notification
   * @param {object} params Params to create notification
   * @param {string} params.orgId OrgId of the user SU
   * @param {string} params.userId User to create notification
   * @param {object} params.message Object with data to send user
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '5edd11c46b6ce9729c2c297c',
   *  userId: '55e4a3bd6be6b45210833fae',
   *  message: 'Olá como vai tudo bem?'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.notifications.add(params, session);
   */
  async add(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Object with params to add notifications');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'OrgId of the user SU');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User to create notification');
      Joi__default["default"].assert(params.message, Joi__default["default"].object().required(), 'Object with data to send user');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const {orgId, ...notificationPayload} = params;
      const apiCall = self.client.post(`/admin/organizations/${orgId}/notifications`, notificationPayload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Search notification using (notificationId or userId)
   * @param {object} params Params to create notification
   * @param {string} params.orgId OrgId of the user SU
   * @param {string} params.id ALERT! Id is userId or id is notificationId
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '5edd11c46b6ce9729c2c297c',
   *  id: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.notifications.findById(params, session);
   */
  async findById(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Object with params to add notifications');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'OrgId of the user SU');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'ALERT! Id is userId or id is notificationId');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const {orgId, id} = params;
      const apiCall = self.client.get(`/admin/organizations/${orgId}/notifications/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update notification using (notificationId or userId)
   * @param {object} params Params to create notification
   * @param {string} params.orgId OrgId of the user SU
   * @param {string} params.id ALERT! Id is userId or id is notificationId
   * @param {boolean} params.read If message is read true or false
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '5edd11c46b6ce9729c2c297c',
   *  id: '55e4a3bd6be6b45210833fae',
   *  read: true
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.notifications.findByIdAndUpdate(params, session);
   */
  async findByIdAndUpdate(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Object with params to add notifications');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'OrgId of the user SU');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'ALERT! Id is userId or id is notificationId');
      Joi__default["default"].assert(params.read, Joi__default["default"].boolean().required(), 'If message is read true or false');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const {orgId, id, ...statusPayload} = params;
      const apiCall = self.client.put(`/admin/organizations/${orgId}/notifications/${id}`, statusPayload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Delete notification using (notificationId or userId)
   * @param {object} params Params to create notification
   * @param {string} params.orgId OrgId of the user SU
   * @param {string} params.id ALERT! Id is userId or id is notificationId
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '5edd11c46b6ce9729c2c297c',
   *  id: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.notifications.findByIdAndDelete(params, session);
   */
  async findByIdAndRemove(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Object with params to add notifications');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'OrgId of the user SU');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'ALERT! Id is userId or id is notificationId');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const {orgId, id} = params;
      const apiCall = self.client.delete(`/admin/organizations/${orgId}/notifications/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for lists, permission admin
 * @class
 */
class AdminLists {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get list by ID
   * @param {object} params Params to find list by id
   * @param {string} params.id List Id (_id database)
   * @param {string} params.orgId Organization Id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '55e4a3bd6be6b45210833fae',
   *  orgId: '5edd11c46b6ce9729c2c297c',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.list.findById(params, session);
   */
  async findById(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const {id, orgId} = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgtags/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get all lists
   * @param {object} params={} Params to pagination and orgId
   * @param {number} [params.page=0] Current page to pagination
   * @param {number} [params.perPage=200] Qnt itens per page
   * @param {string} params.orgId Organization Id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '55e4a3bd6be6b45210833fae'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.list.find(params, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {

      Joi__default["default"].assert(params, Joi__default["default"].object());
      Joi__default["default"].assert(params.page, Joi__default["default"].number());
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const orgId = ___default["default"].get(params, 'orgId');
      const page = ___default["default"].get(params, 'page', 0);
      const perPage = ___default["default"].get(params, 'perPage', 200);
      const apiCall = self._client
        .post(`/admin/organizations/${orgId}/orgtags?page=${page}&perPage=${perPage}`, {}, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Filter organization lists by name
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {array} [params.names=[]] Array of list names to filter (empty = all)
   * @param {string} session JWT session token
   * @return {Promise<array>} Array of matching org lists sorted by name
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { orgId: '5edd11c46b6ce9729c2c297c', names: ['Tags', 'Categorias'] };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const lists = await api.admin.list.filterByName(params, session);
   */
  async filterByName(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const { orgId, names = [] } = params;
      const payload = { names };

      const apiCall = self._client.post(
        `/admin/organizations/${orgId}/orgtags/filter`,
        payload,
        self._setHeader(session)
      );

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a new organization list
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {string} params.name List name (required)
   * @param {array} [params.list=[]] Initial list items
   * @param {string} session JWT session token
   * @return {Promise<object>} Created list document
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { orgId: '5edd11c46b6ce9729c2c297c', name: 'My List', list: [] };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const list = await api.admin.list.create(params, session);
   */
  async create(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const { orgId, name, list = [] } = params;
      const payload = { orgId, name, list };

      const apiCall = self._client.put(
        `/admin/organizations/${orgId}/orgtags`,
        payload,
        self._setHeader(session)
      );

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update an organization list
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {string} params.id List ID (required)
   * @param {object} params.data Fields to update (name, list, etc.)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated list document
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { orgId: '5edd11c46b6ce9729c2c297c', id: '55e4a3bd6be6b45210833fae', data: { name: 'Renamed' } };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const list = await api.admin.list.update(params, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const { orgId, id, data } = params;

      const apiCall = self._client.put(
        `/admin/organizations/${orgId}/orgtags/${id}`,
        data,
        self._setHeader(session)
      );

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove an organization list
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {string} params.id List ID to remove (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Removal confirmation
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { orgId: '5edd11c46b6ce9729c2c297c', id: '55e4a3bd6be6b45210833fae' };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.list.remove(params, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const { orgId, id } = params;

      const apiCall = self._client.delete(
        `/admin/organizations/${orgId}/orgtags/${id}`,
        self._setHeader(session)
      );

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update list items of an organization list
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {string} params.id List ID (required)
   * @param {array} params.list Updated list items array (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated list document
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   id: '55e4a3bd6be6b45210833fae',
   *   list: [{ _id: '1', value: 'Item 1', filter: '', order: 0 }]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const list = await api.admin.list.updateListItems(params, session);
   */
  async updateListItems(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.list, Joi__default["default"].array().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const { orgId, id, list } = params;

      const apiCall = self._client.put(
        `/admin/organizations/${orgId}/orgtags/${id}`,
        { list },
        self._setHeader(session)
      );

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The names and ids of every list of an organization (sorted by name)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<Array<{_id: string, name: string}>>} the lists, names only
   * @public
   * @async
   * @example
   *
   * const lists = await api.admin.list.names({ orgId }, session);
   */
  async names(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgtags/list`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One list of an organization by its exact name, with its items
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name List name (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const list = await api.admin.list.findByName({ orgId, name: 'Categorias' }, session);
   */
  async findByName(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'List name');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, name } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgtags/list/${encodeURIComponent(name)}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for plugin, permission admin
 * @class
 */
class AdminPlugin {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Find plugins
   * @param {object} params - Params to search plugins
   * @param {number} params.page - Start page to pagination
   * @param {number} params.perPage - Items per page
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {page: 1, perPage: 200};
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.organization.findById(params, session);
   */
  async find(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to search plugins');
      Joi__default["default"].assert(params.page, Joi__default["default"].number(), 'Start page to pagination');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number(), 'Items per page');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'SM session (JWT) to call API');

      const {page = 1, perPage = 300} = params;
      const queryString = `page=${page}&perPage=${perPage}`;

      const apiCall = self._client.post(`/admin/plugins?${queryString}`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get plugin by ID
   * @param {string} id Plugin Id (_id database)
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const id ='55e4a3bd6be6b45210833fae',
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.plugin.findById(id, session);
   */
  async findById(id, session) {
    const self = this;

    try {
      Joi__default["default"].assert(id, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.get(`/admin/plugins/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for policy, permission admin
 * @class
 */
class AdminPolicy {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
        authorization: session,
      }
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Find all policies
   * @param {string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.policy.find(session);
   */
  async find(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self._client.get('/admin/policies', self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for task, permission admin
 * @class
 */
class AdminTask {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Get filter to search tasks
   * @param {string} filter Filter type
   * @return {*}
   * @private
   */
  _taskFilters(filter) {
    const taskFilters = {
      CLEAN: 1,
      EXECUTED: 2,
      PENDING: 3,
      LATE: 4,
      NOT_DONE: 5,
      DONE: 6
    };
    return ___default["default"].get(taskFilters, filter, 'NOT_DONE');
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get task by user Id
   * @param {object} params Params to get task
   * @param {string} params.userId User id (_id database)
   * @param {string} [params.filter=NOT_DONE] Filter type CLEAN | EXECUTED | PENDING | LATE | NOT_DONE | DONE

   * @param {object} params.project Project to return
   * @param {boolean} params.project.returnProcessProperties Return process properties
   * @param {boolean} params.project.returnInitParams Return init params

   * @param {string} params.userId User id (_id database)
   * @param {boolean} [params.includeOwner=false] Include owner true | false
   * @param {string} session Session, token JWT
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  userId: '55e4a3bd6be6b45210833fae',
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.task.find(params, session);
   */
  async find(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.filter, Joi__default["default"].string());
      Joi__default["default"].assert(params.project, Joi__default["default"].object());
      Joi__default["default"].assert(params.includeOwner, Joi__default["default"].boolean());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const filterType = ___default["default"].get(params, 'filter', 'NOT_DONE') || 'NOT_DONE';
      const includeOwner = ___default["default"].get(params, 'includeOwner', false) || false;
      const {userId} = params;
      const filter = self._taskFilters(filterType);
      const { returnProcessProperties, returnInitParams } = params?.project ?? {};

      let queryString = `taskFilter=${filter}&includeOwner=${includeOwner}`;

      if (returnProcessProperties) queryString = `${queryString}&returnProcessProperties=${returnProcessProperties}`;
      if (returnInitParams) queryString = `${queryString}&returnInitParams=${returnInitParams}`;

      const apiCall = self._client.get(`/admin/users/${userId}/tasks?${queryString}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for user, permission admin
 * @class
 */
class AdminUser {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self.client = self.parent.dispatch.getClient();
    self._orgId = null;
  }

  /**
   * @description Set the organization ID for org-scoped API calls
   * @param {string} orgId - Organization ID
   * @return {AdminUser} this instance for chaining
   * @public
   */
  setOrgId(orgId) {
    this._orgId = orgId;
    return this;
  }

  /**
   * @description Get the base path for user admin API calls.
   * When orgId is set, uses org-scoped endpoints.
   * When orgId is not set, falls back to legacy admin endpoints.
   * @return {string} base path
   * @private
   */
  _basePath() {
    if (this._orgId) {
      return `/organizations/${this._orgId}/adminusers`;
    }
    return '/admin/users';
  }

  /**
   * @description Get the base path for org-specific operations (groups, orgchart).
   * When orgId is set, uses org-scoped endpoints.
   * @param {string} orgId - Organization ID for the operation
   * @return {string} base path
   * @private
   */
  _orgPath(orgId) {
    if (this._orgId) {
      return `/organizations/${orgId}/adminusers`;
    }
    return `/admin/organizations/${orgId}`;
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'));
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Request profile by userId
   * @param {string} userId User identifier (_id database)
   * @param {string} session Is token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const userId = '55e4a3bd6be6b45210833fae';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.findById(userId, session);
   */
  async findById(userId, session) {
    const self = this;

    try {

      Joi__default["default"].assert(userId, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const apiCall = self.client.get(`${self._basePath()}/${userId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Request profile by userId
   * @param {string} userIds Users identifier (_id database)
   * @param {string} apiKey Api to use to search users
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const userIds = ['55e4a3bd6be6b45210833fae', '55e4a3bd6be6b45210833fae'];
   * const apiKey = 'c9bbd652-d112-454e-8595-f1669f49dde0';
   * await api.admin.user.findByIds(userIds, apiKey);
   */
  async findByIds(userIds, apiKey) {
    const self = this;

    try {
      Joi__default["default"].assert(userIds, Joi__default["default"].array().items(Joi__default["default"].string()).required(), 'Users identifier (_id database)');
      Joi__default["default"].assert(apiKey, Joi__default["default"].string().required(), 'Api to use to search users');

      const apiCall = self.client.post(`/api/admin/users?apiKey=${apiKey}`, { userIds });
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update password by userId
   * @param {object} params Params to update password
   * @param {string} params.userId Id of the user
   * @param {string} params.oldPassword Old password
   * @param {string} params.newPassword New password
   * @param {string} session Is token JWT
   * @return {Promise<unknown>}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  userId: '55e4a3bd6be6b45210833fae',
   *  oldPassword: '123456',
   *  newPassword: '123456789'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.findByIdAndUpdatePassword(params, session);
   */
  async findByIdAndUpdatePassword(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.oldPassword, Joi__default["default"].string().required());
      Joi__default["default"].assert(params.newPassword, Joi__default["default"].string().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const { userId, ...payload } = params;
      const apiCall = self.client.put(`${self._basePath()}/${userId}/password`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Check if email is unique
   * @param {string} email Check if email is unique
   * @param {string} session Is token JWT
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const email = 'ana.silva@gmail.com';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.emailExist(email, session);
   */
  async emailExist(email, session) {
    const self = this;

    try {
      Joi__default["default"].assert(email, Joi__default["default"].string().email().required());
      Joi__default["default"].assert(session, Joi__default["default"].string().required());

      const payload = { email };
      const apiCall = self.client.post(`${self._basePath()}/email/exist`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description update userData by userSMId
   * @param {string} userId - User SM Id
   * @param {object} payload - Payload to update
   * @param {string} session - Is token JWT
   * @returns {Promise<*>}
   * @async
   * @public
   * @example
   *
   * const userId = '55e4a3bd6be6b45210833fae';
   * const payload = {
   *   name: 'Maria joaquina',
   *   email: 'maria@gmail.com'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   */
  async findByIdAndUpdate(userId, payload, session) {
    const self = this;

    try {
      Joi__default["default"].assert(userId, Joi__default["default"].string().required(), 'User id of SM');
      Joi__default["default"].assert(payload, Joi__default["default"].object().required(), 'Payload to update');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session user admin');

      const apiCall = self.client.put(`${self._basePath()}/${userId}`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a new user
   * @param {object} payload User data to create
   * @param {string} payload.name Full name (required)
   * @param {string} payload.username Username (required)
   * @param {string} payload.email Email (required)
   * @param {string} payload.orgId Primary organization ID (required)
   * @param {array} [payload.orgIds] Organization IDs
   * @param {array} [payload.role=[2]] Security roles
   * @param {string} [payload.password] Initial password
   * @param {string} session JWT session token
   * @return {Promise<object>} Created user document
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const payload = {
   *   name: 'Maria Silva',
   *   username: 'maria.silva',
   *   email: 'maria@example.com',
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   role: [2]
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.create(payload, session);
   */
  async create(payload, session) {
    const self = this;

    try {
      Joi__default["default"].assert(payload, Joi__default["default"].object().required(), 'User data to create');
      Joi__default["default"].assert(payload.name, Joi__default["default"].string().required(), 'Full name');
      Joi__default["default"].assert(payload.username, Joi__default["default"].string().required(), 'Username');
      Joi__default["default"].assert(payload.email, Joi__default["default"].string().email().required(), 'Email');
      Joi__default["default"].assert(payload.orgId, Joi__default["default"].string().required(), 'Primary organization ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.put(self._basePath(), payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Batch-create users from an uploaded Excel (.xlsx) or CSV file.
   *
   * Uploads the file as multipart/form-data. The server parses it, validates
   * headers, de-duplicates emails, admits rows FIFO against the organization's
   * user cap, and delegates the actual creation to the existing registration
   * chain. Response is a per-row result array (created / existing / skipped).
   *
   * Status codes:
   *   - 200 when at least one row was created or matched an existing user.
   *   - 422 (same JSON body shape) when EVERY row was skipped — callers
   *     should promote the 422 response body to a completed result, not an
   *     error. Axios throws on 422 by default, so catch and inspect
   *     `ex.response.data.results`.
   *   - 400 for structural failures (invalid_file, missing_columns, empty_file,
   *     too_many_rows) — `response.data.code` carries the machine-readable code.
   *   - 403 when the caller does not belong to the target organization or lacks
   *     user-admin role (code: 'forbidden').
   *   - 413 when the uploaded file exceeds 2 MB.
   *
   * @param {FormData} formData A browser FormData instance with a single field
   *   named `file` whose value is the .xlsx or .csv File/Blob. Must be
   *   FormData so the browser/axios can set the multipart boundary.
   * @param {string} session JWT session token
   * @return {Promise<object>} Batch result:
   *   {
   *     total: number,
   *     created: number,
   *     existing: number,
   *     skipped: number,
   *     results: Array<{
   *       row: number,                      // spreadsheet row (1-based, header = 1)
   *       email: string,
   *       status: 'created' | 'existing' | 'skipped',
   *       userId: string | null,
   *       message: string | null            // snake_case code, optionally `code:detail`
   *     }>
   *   }
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const fd = new FormData();
   * fd.append('file', fileInput.files[0]);   // .xlsx or .csv
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * // Ensure the client is scoped to the caller's org:
   * api.admin.user.setOrgId(myOrgId);
   * try {
   *   const result = await api.admin.user.batchCreate(fd, session);
   *   console.log(`${result.created} created, ${result.skipped} skipped`);
   * } catch (ex) {
   *   if (ex?.response?.status === 422 && ex.response.data?.results) {
   *     // All-skipped batch — still a valid result to render.
   *     console.warn('All rows skipped:', ex.response.data.results);
   *   } else {
   *     throw ex;
   *   }
   * }
   */
  async batchCreate(formData, session) {
    const self = this;

    try {
      Joi__default["default"].assert(formData, Joi__default["default"].any().required(), 'Multipart FormData with a `file` field');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      // Do NOT force Content-Type — let the browser/axios set it with the
      // correct multipart boundary. Raise the axios body-size caps to 5 MB
      // (server enforces its own 2 MB cap via Hapi `maxBytes`).
      const cfg = {
        ...self._setHeader(session),
        maxContentLength: 5 * 1024 * 1024,
        maxBodyLength:    5 * 1024 * 1024
      };
      const apiCall = self.client.put(`${self._basePath()}/batch`, formData, cfg);
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a user
   * @param {string} userId User ID to remove (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Removal confirmation
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const userId = '55e4a3bd6be6b45210833fae';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.remove(userId, session);
   */
  async remove(userId, session) {
    const self = this;

    try {
      Joi__default["default"].assert(userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.delete(`${self._basePath()}/${userId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description Request GUID to change the password
   * @param {string} email - User email
   * @returns {Promise<*>}
   * @async
   * @public
   * @example
   *
   * const payload = {
   *   email: 'maria@gmail.com'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   */
  async getChangePasswordGuid(email, session) {
    const self = this;

    try {
      Joi__default["default"].assert(email, Joi__default["default"].string().required(), 'User email');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session user admin');

      const payload = { email };
      const apiCall = self.client.post(`${self._basePath()}/change/password`, payload, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description Change password guid
   * @param {object} Payload - Payload to change password
   * @param {string} Payload.guid - GUID
   * @param {string} Payload.newPassword - New password
   * @returns {Promise<*>}
   * @async
   * @public
   * @example
   *
   * const payload = {
   *   guid: '5b3c049c-4861-4353-a423-5e3f14242642',
   *   newPassword: '123456789'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   */
  async changePasswordGuid(payload, session) {
    const self = this;

    try {
      Joi__default["default"].assert(payload, Joi__default["default"].object().required(), 'Payload to change password');
      Joi__default["default"].assert(payload.guid, Joi__default["default"].string().required(), 'GUID');
      Joi__default["default"].assert(payload.newPassword, Joi__default["default"].string().required(), 'New password');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session user admin');

      const apiCall = self.client.put(`${self._basePath()}/change/password`, payload, self._setHeader(session));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Request signed url url to put or get
   * @param {object} params - Params to get form list
   * @param {number} params.page=1 - Page of pagination
   * @param {number} params.perPage=200 - Items per page
   * @param {object} params.project={_id: 1, name: 1} - Fields to project
   * @param {object} params.sort={name: 1} - Sort fields
   * @param {string} session - Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params - {
   *  project: {_id: 1, name: 1, orgId: 1, orgIds: 1},
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.user.form.getUserList(params, session);
   */
  async getUserList(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to get form list');
      Joi__default["default"].assert(params.page, Joi__default["default"].number(), 'Page of pagination');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number(), 'Items per page');
      Joi__default["default"].assert(params.project, Joi__default["default"].object(), 'Fields to project');
      Joi__default["default"].assert(params.sort, Joi__default["default"].object(), 'Sort fields for');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const PROJECTION_DEFAULT = {_id: 1, name: 1};
      const SORT_DEFAULT = {name: 1};

      const {
        page = 1,
        perPage = 200,
        project = PROJECTION_DEFAULT,
        sort = SORT_DEFAULT,
        filter = {}
      } = params;

      const payloadToSend = {$project: project, sort, ...filter};

      const apiCall = self.client
          .post(`${self._basePath()}?page=${page}&perPage=${perPage}`, payloadToSend, self._setHeader(session));

      return self._returnData(await apiCall);

    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Block a user (prevent login)
   * @param {string} userId User ID to block (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const userId = '55e4a3bd6be6b45210833fae';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.block(userId, session);
   */
  async block(userId, session) {
    const self = this;

    try {
      Joi__default["default"].assert(userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.put(`${self._basePath()}/${userId}/block`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Unblock a user (allow login)
   * @param {string} userId User ID to unblock (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const userId = '55e4a3bd6be6b45210833fae';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.unblock(userId, session);
   */
  async unblock(userId, session) {
    const self = this;

    try {
      Joi__default["default"].assert(userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.put(`${self._basePath()}/${userId}/unblock`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Block email notifications for a user
   * @param {string} userId User ID (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated user
   * @public
   * @async
   */
  async blockEmail(userId, session) {
    const self = this;

    try {
      Joi__default["default"].assert(userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.put(`${self._basePath()}/${userId}/blockemail`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Unblock email notifications for a user
   * @param {string} userId User ID (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated user
   * @public
   * @async
   */
  async unblockEmail(userId, session) {
    const self = this;

    try {
      Joi__default["default"].assert(userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.put(`${self._basePath()}/${userId}/unblockemail`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update user type classification
   * @param {object} params Parameters
   * @param {string} params.userId User ID (required)
   * @param {string} params.userType New user type (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated user
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { userId: '55e4a3bd6be6b45210833fae', userType: 'USER' };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.updateUserType(params, session);
   */
  async updateUserType(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Parameters');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(params.userType, Joi__default["default"].string().required(), 'User type');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const { userId, userType } = params;
      const apiCall = self.client.put(`${self._basePath()}/${userId}/type/${userType}`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get organization groups with their permissions
   * @param {string} orgId Organization ID (required)
   * @param {string} session JWT session token
   * @return {Promise<array>} Array of groups with permissions
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const orgId = '5edd11c46b6ce9729c2c297c';
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const groups = await api.admin.user.getGroupsPermissions(orgId, session);
   */
  async getGroupsPermissions(orgId, session) {
    const self = this;

    try {
      Joi__default["default"].assert(orgId, Joi__default["default"].string().required(), 'Organization ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.get(
        `${self._orgPath(orgId)}/groups/permissions`,
        self._setHeader(session)
      );
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update user's group memberships in an organization
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {string} params.userId User ID (required)
   * @param {array} params.groups Array of group IDs (required)
   * @param {string} session JWT session token
   * @return {Promise<object>} Updated groups
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgId: '5edd11c46b6ce9729c2c297c',
   *   userId: '55e4a3bd6be6b45210833fae',
   *   groups: ['groupId1', 'groupId2']
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.user.updateUserGroups(params, session);
   */
  async updateUserGroups(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Parameters');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization ID');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User ID');
      Joi__default["default"].assert(params.groups, Joi__default["default"].array().required(), 'Group IDs');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const { orgId, userId, groups } = params;
      const apiCall = self.client.put(
        `${self._orgPath(orgId)}/groups/${userId}`,
        { groups },
        self._setHeader(session)
      );
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get organizations the admin user can manage
   * @param {string} session JWT session token
   * @return {Promise<array>} Array of organizations
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const orgs = await api.admin.user.getOrganizations(session);
   */
  async getOrganizations(session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const apiCall = self.client.get(`${self._basePath()}/organizations`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get users belonging to an organization
   * @param {object} params Parameters
   * @param {string} params.orgId Organization ID (required)
   * @param {array} [params.userIds] Optional array of user IDs to filter
   * @param {string} session JWT session token
   * @return {Promise<array>} Array of users with id, name, email, title
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = { orgId: '5edd11c46b6ce9729c2c297c' };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const users = await api.admin.user.getOrgUsers(params, session);
   */
  async getOrgUsers(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Parameters');
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization ID');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session token');

      const { orgId, userIds } = params;
      let url = this._orgId ? `${self._orgPath(orgId)}/orgusers` : `/admin/organizations/${orgId}/orgusers`;
      if (userIds && userIds.length > 0) {
        url += `?userIds=${JSON.stringify(userIds)}`;
      }

      const apiCall = self.client.get(url, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for processes, permission admin
 * @class
 */
class AdminProcesses {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self._client = self.parent.dispatch.getClient();

    self._operatorsType = ['string', 'date', 'datetime', 'idcard', 'orgidcard', 'number', 'currency'];
    self._operatorOfString = ['=', '*', '*=', '=*', '*?', '~'];

    /**
     * @description Operator of string, format is: DD/MM/YYY -> Exemple: 22/10/2000
     * @type {string[]}
     * @private
     */
    self._operatorOfDate = ['=', '>', '>=', '<', '<=', '...'];

    /**
     * @description Operator of string, format is: DD/MM/YYY HH:mm -> Exemple: 22/10/2000 14:32
     * @type {string[]}
     * @private
     */
    self._operatorOfDateTime = ['=', '>', '>=', '<', '<=', '...'];
    self._operatorOfIdCard = ['=', '*', '*=', '=*'];
    self._operatorOfOrgICard = ['=', '*', '*=', '=*'];
    self._operatorOfNumber = ['=', '>', '>=', '<', '<='];
    self._operatorOfCurrency = ['=', '>', '>=', '<', '<='];

    self.allOperators = new Set([
      ...self._operatorOfString,  ...self._operatorOfDate, ...self._operatorOfDateTime,
      ...self._operatorOfIdCard, ...self._operatorOfOrgICard, ...self._operatorOfNumber,
      ...self._operatorOfCurrency
    ]);

    self._status = ['FINISHED', 'NOT_FINISHED'];

    //
    // SCHEMAS
    //
    self._schemaOrgId = Joi__default["default"].string().required().label('Organization id'),

    self._schemaProcessId = Joi__default["default"].object({
      value: Joi__default["default"].array().items(Joi__default["default"].string()).min(1).label('Numbers of processId'),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
      name: Joi__default["default"].string().default('processId').label('Propertie name'),
    });

    self._schemaProtocol = Joi__default["default"].object({
      value: Joi__default["default"].string().required().label('Number of protocol'),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
    });

    self._schemaHistoryBegin = Joi__default["default"].object({
      value: Joi__default["default"].string().required().label('History begin'),
      type: Joi__default["default"].string().default('date').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
    });

    self._schemaHistoryEnd = Joi__default["default"].object({
      value: Joi__default["default"].string().required().label('History end'),
      type: Joi__default["default"].string().default('date').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
    });

    self._schemaStatus = Joi__default["default"].object({
      value: Joi__default["default"].string().default('FINISHED').valid(self._status.toString()).label('Process Status'),
      type: Joi__default["default"].string().default('string').valid('string').label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid('=').label('Type of condition'),
    });

    self._schemaOrgProcessId = Joi__default["default"].object({
      value: Joi__default["default"].string().required().label('Organization process id'),
      type: Joi__default["default"].string().default('string').valid('string').label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid('=').label('Type of condition'),
    }).required().label('Organization process id');

    self._schemaFormData = Joi__default["default"].array().items(
      Joi__default["default"].object({
        value: Joi__default["default"].string().required().label('Text to search'),
        type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
        oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
        name: Joi__default["default"].string().required().label('Property name'),
      })
    );

    self._schemaAdvFormData = Joi__default["default"].array().items(
      Joi__default["default"].object({
        value: Joi__default["default"].any().required().label('Value to search'),
        type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
        oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
        name: Joi__default["default"].string().required().label('Property name'),
      })
    );

    self._schemaProcessProperties = Joi__default["default"].array().items(
      Joi__default["default"].object({
        value: Joi__default["default"].any().required().label('Value to search'),
        type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
        oper: Joi__default["default"].string().default('=').label('Type of condition'),
        name: Joi__default["default"].string().required().label('Property name'),
      })
    );

    self._schemaInitParams = Joi__default["default"].array().items(
      Joi__default["default"].object({
        value: Joi__default["default"].any().required().label('Value to search'),
        type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
        oper: Joi__default["default"].string().default('=').label('Type of condition'),
        name: Joi__default["default"].string().required().label('Property name'),
      })
    );

    self._schemaParticipants = Joi__default["default"].object({
      value: Joi__default["default"].array().items(
        Joi__default["default"].string().label('Value to search')
      ),
      type: Joi__default["default"].string().default('string').valid('string').label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid('=').label('Type of condition'),
      name: Joi__default["default"].string().required().label('Process participant group'),
    });

    self._schemaProcessParticipantsGroup = Joi__default["default"].object({
      value: Joi__default["default"].string().label('Value to search'),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
      name: Joi__default["default"].string().required().label('Process participant group'),
    });

    self._schemaUserId = Joi__default["default"].object({
      value: Joi__default["default"].string().label('Value to search'),
      type: Joi__default["default"].string().default('string').valid('string').label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid('=').label('Type of condition'),
      name: Joi__default["default"].string().required().label('User id'),
    });

    self._schemaUserGroups = Joi__default["default"].object({
      value: Joi__default["default"].array().items(
        Joi__default["default"].string().label('Value to search')
      ),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
      name: Joi__default["default"].string().required().label('User groups'),
    });

    self._schemaUserName = Joi__default["default"].object({
      value: Joi__default["default"].string().label('Value to search'),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
      name: Joi__default["default"].string().required().label('User name'),
    });

    self._schemaUserDepartment = Joi__default["default"].object({
      value: Joi__default["default"].string().label('Value to search'),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
      name: Joi__default["default"].string().required().label('User department'),
    });

    self._schemaUserSubDepartment = Joi__default["default"].object({
      value: Joi__default["default"].string().label('Value to search'),
      type: Joi__default["default"].string().default('string').valid(...self._operatorsType).label('Operation type'),
      oper: Joi__default["default"].string().default('=').valid(...self.allOperators).label('Type of condition'),
      name: Joi__default["default"].string().required().label('User sub department'),
    });

    self._schemaNp = Joi__default["default"].number().default(0).label('Enable or disable pagination'); // 1 disable pagination, 0 enable pagination

    self._schemaPj = Joi__default["default"].array().items(
      Joi__default["default"].string().label('Value to projection')
    ).default([
      'processId', 'orgId', 'protocol', 'historyBegin', 'historyEnd', 'status',
      'orgProcessId', 'processProperties', 'userId', 'userName', 'initParams'
    ]);

    self._schemaSort = Joi__default["default"].object().label('Sort data');
    self._schemaPerPage = Joi__default["default"].number().default(20).label('Item per page');
    self._schemaPage = Joi__default["default"].number().default(1).label('Start page in pagination');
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Mount query string to send in URL
   * @param {object} params Params to mount query string
   * @private
   * @example
   *
   * const params = {name: 'Thiago', lastname: 'anselmo'};
   * self._mountQueryString(params);
   * // output name=Thiago&lastname=anselmo
   */
  async _mountQueryString(params) {
    try {
      const allowTypeForQueryString = ['string', 'boolean', 'number'];

      Joi__default["default"].assert(params, Joi__default["default"].object(), 'Params to mount query string');

      params = Object.keys(params).reduce((newParams, field) => {
        const fieldData = params[field];
        return ___default["default"].isArray(fieldData) || ___default["default"].isObject(fieldData)
          ? {...newParams, [field]: JSON.stringify(fieldData)}
          : {...newParams, [field]: fieldData}
      }, {});

      const queryString = Object.entries(params)
        .map(filter => filter.join('='))
        .join('&');

      return queryString;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @see https://confluence.external-share.com/content/7450b014-52c6-4d9e-b30e-a062b57453b5/17104899/17694721/532545537
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Advanced search of processes, check documentation, to verify all params, pass to method search
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  orgId: '5edd11c46b6ce9729c2c297c',
   *  ...
   *  ...
   *  ...
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.processes.search(params, session);
   */
  async search(params, session) {
    const self = this;

    try {
      const paramsAfterValidation = Joi__default["default"].attempt(params,
        Joi__default["default"].object({
          orgId: self._schemaOrgId,
          processId: self._schemaProcessId,
          protocol: self._schemaProtocol,
          historyBegin: self._schemaHistoryBegin,
          historyEnd: self._schemaHistoryEnd,
          status: self._schemaStatus,
          orgProcessId: self._schemaOrgProcessId,
          formData: self._schemaFormData,
          advFormData: self._schemaAdvFormData,
          processProperties: self._schemaProcessProperties,
          initParams: self._schemaInitParams,
          participants: self._schemaParticipants,
          processParticipantsGroup: self._schemaProcessParticipantsGroup,
          userId: self._schemaUserId,
          userGroups: self._schemaUserGroups,
          userName: self._schemaUserName,
          userDepartment: self._schemaUserDepartment,
          userSubDepartment: self._schemaUserSubDepartment,
          np: self._schemaNp,
          pj: self._schemaPj,
          s: self._schemaSort,
          p: self._schemaPerPage,
          i: self._schemaPage
        }).options({abortEarly: false, stripUnknown: true})
      );

      const setParams = {...paramsAfterValidation, pj: paramsAfterValidation.pj.toString()};
      const {orgId, ...payload} = setParams;
      const queryString = JSON.stringify(payload);

      const apiCall = self._client.get(`/admin/organizations/${orgId}/processes/search?query=${queryString}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Advanced search of process in elastic search ussing system manager
   * @param {!object} params - Params to search document
   * @param {!string} params.orgProcessId - Document id (_id database) of the process
   * @param {!object} params.query - Query to search in elastic search
   * @param {!string} session Session, token JWT
   * @return {Promise}
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *   orgProcessId: '5edd11c46b6ce9729c2c297c',
   *   query: {
   *      "_source": "processData.properties.processProperties",
   *      "query": {
   *        "term": {
   *          "initParams.email.keyword": {
   *            "value": "clintes001@gmail.com"
   *          }
   *        }
   *      }
   *   }
   * }
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.processes.advancedSearch(params, session);
   */
  async advancedSearch(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to search document');
      Joi__default["default"].assert(params.orgProcessId, Joi__default["default"].string().required(), 'Document id (_id database) of the process');
      Joi__default["default"].assert(params.query, Joi__default["default"].object().required(), 'eQuery, query to search document in elastic search');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session is token JWT');

      const {orgProcessId, query} = params;
      const payload = {orgProcessId, query};

      const apiCall = self._client.post(`/admin/processes/search`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Admin Class for user, permission admin
 * @class
 */
class AdminMessage {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
    self.client = self.parent.dispatch.getClient();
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
      return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description Pagination SMS texts
   * @param {!object} params - Params to pagintion SMS
   * @param {!string} params.message - Message to pagination
   * @param {!number} params.limitSize=130 - Limit of the start pagination
   * @param {!number} params.continueText=continua... - Text to continue other SMS
   */
  _paginationOfTheSMS(params) {
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to paginate SMS');
      Joi__default["default"].assert(params.message, Joi__default["default"].string(), 'Message to pagination');
      Joi__default["default"].assert(params.limitSize, Joi__default["default"].number(), 'Limit of the start pagination');
      Joi__default["default"].assert(params.continueText, Joi__default["default"].string(), 'Text to continue other SMS');

      const defaultSize = 130;
      const defaultContinue = 'continua...';
      const { message, limitSize = defaultSize, continueText = defaultContinue } = params;

      const size = limitSize - continueText.length;
      const regex = new RegExp(`.{1,${size}}`, 'g');
      const smsData = message.match(regex).map(item => item.trim());
      const smsDataWithContinue = smsData.map((message, index, arr) => {
        return index !== (arr.length - 1)
          ? `${message} ${continueText}`
          : message;
      });

      return smsDataWithContinue;

    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description Validation struct to send email
   * @param {!object} params - Params to send email
   * @param {!string} params.subject - Subject of the email
   * @param {!string} params.message - Body of the email
   * @param {!string} params.to - Destination email
   * @param {?string} params.from - Source email
   */
  _validItemToSendEmail(params) {
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to send email');
      Joi__default["default"].assert(params.subject, Joi__default["default"].string().required(), 'Subject of the email');
      Joi__default["default"].assert(params.message, Joi__default["default"].string().required(), 'Body of the email');
      Joi__default["default"].assert(params.to, Joi__default["default"].string().required(), 'Destination email');
      Joi__default["default"].assert(params.from, Joi__default["default"].string(), 'Source email');

      return true;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description Send an SMS message
   * @param {!object} params - Params to send SMS
   * @param {!string} params.apiKey - Organization API key
   * @param {!string} params.message - The text message to send
   * @param {!string} params.recipient - The telephone number without with only numbers
   * @param {?number} params.limitSize=130 - Size limit to send SMS
   * @return {Promise<{}>}
   */
  async sendSMS(params) {
    const self = this;
    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required(), 'Params to send SMS');
      Joi__default["default"].assert(params.apiKey, Joi__default["default"].string().required(), 'Organization API key');
      Joi__default["default"].assert(params.message, Joi__default["default"].string().required(), 'The text message to send');
      Joi__default["default"].assert(params.recipient, Joi__default["default"].string().required(), 'The telephone number without with only numbers');
      Joi__default["default"].assert(params.limitSize, Joi__default["default"].number(), 'Size limit to send SMS');

      const defaultSize = 130;
      const { apiKey, message, recipient, limitSize = defaultSize } = params;

      const paramsOfThePagination = { message, limitSize };
      const smsData = self._paginationOfTheSMS(paramsOfThePagination);

      for await (const smsText of smsData) {
        const payload = { apiKey, data: { message: smsText }, recipient };
        await self.client.post('/sms/send', payload);
      }

      return { success: true, send: smsData.length };

    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @description Send email, array with email list or send one email
   * @param {!object} params - Params to send email
   * @param {!string} params.subject - Subject of the email
   * @param {!string} params.message - Body of the email
   * @param {!string} params.to - Destination email
   * @param {?string} params.from - Source email
   * @param {string} session - Session, token JWT
   * @return {Promise<{success: boolean, sent: object[]}>} - Success and email sent
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  subject: 'Test email',
   *  message: '<h1>Hi!</h1>',
   *  to: 'destination@gmail.com'
   * };
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * await api.admin.message.sendEmail(params, session);
   */
  async sendEmail(params, session) {
    const self = this;

    try {
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      let emailList = [];
      const emailSent = [];

      if (Array.isArray(params)) {
        params.forEach(element => self._validItemToSendEmail(element));
        emailList = [...params];
      } else {
        self._validItemToSendEmail(params);
        emailList = [params];
      }

      for await (const email of emailList) {
        await self.client.post('/admin/email', email, self._setHeader(session));
        emailSent.push(email);
      }

      return { success: true, sent: emailSent };

    } catch (ex) {
      throw ex;
    }
  }
}

class AdminDocTypes {
    constructor(options) {
        Joi__default["default"].assert(options, Joi__default["default"].object().required());
        Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
            return Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
        } else {
            return ___default["default"].get(retData, 'data', def);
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
     * @description Request profile by userId
     * @param {object} params The params
     * @param {string} params.id The organization document type id (_id database)
     * @param {string} params.orgId The organization id (_id database)
     * @param {string} session The JWT token
     * @return {Promise<object>} The document
     * @public
     * @async
     * @example
     *
     * const API = require('@docbrasil/api-systemmanager');
     * const api = new API();
     * const id = '55e4a3bd6be6b45210833fae';
     * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
     * const retDocType = await api.admin.doctypes.findById(id, session);
     */
    async findById(params, session) {
        const self = this;
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const {id, orgId} = params;
        const apiCall = self._client.get(`/admin/organizations/${orgId}/orgdoctypes/${id}`, self._setHeader(session));
        return self._returnData(await apiCall);
    }

    /**
     * @author Myndware <augusto.pissarra@myndware.com>
     * @description The document types of an organization (the admin page's list)
     * @param {object} params Parameters
     * @param {string} params.orgId Organization id (required)
     * @param {object} [params.query] Filter by fields, sent at the top level of the body as the Site reads it (e.g. { name: 'Suporte · Artigo' })
     * @param {object} [params.sort={ name: 1 }] Sort
     * @param {object} [params.project] Fields to return
     * @param {string} session Session, token JWT
     * @return {Promise<object>} the Site's list answer
     * @public
     * @async
     * @example
     *
     * const docTypes = await api.admin.doctypes.find({ orgId }, session);
     */
    async find(params, session) {
        const self = this;
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const { orgId, query, sort = { name: 1 }, project } = params;
        const payload = { ...(query || {}), sort };
        if (project) payload.$project = project;
        const apiCall = self._client.post(`/admin/organizations/${orgId}/orgdoctypes`, payload, self._setHeader(session));
        return self._returnData(await apiCall);
    }

    /**
     * @author Myndware <augusto.pissarra@myndware.com>
     * @description One document type by its exact name, or null
     * @param {object} params Parameters
     * @param {string} params.orgId Organization id (required)
     * @param {string} params.name Name (required, exact)
     * @param {string} session Session, token JWT
     * @return {Promise<object|null>} the document type or null
     * @public
     * @async
     * @example
     *
     * const docType = await api.admin.doctypes.findByName({ orgId, name: 'Suporte · Artigo' }, session);
     */
    async findByName(params, session) {
        const self = this;
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.name, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const retData = await self.find({ orgId: params.orgId, query: { name: params.name } }, session);
        if (retData instanceof Error) throw retData;
        const items = ___default["default"].isArray(retData) ? retData : ___default["default"].get(retData, 'items', ___default["default"].get(retData, 'docs', []));
        return ___default["default"].find(items, (d) => d && d.name === params.name) || null;
    }

    /**
     * @author Myndware <augusto.pissarra@myndware.com>
     * @description Create a document type. The Site's create route takes only name, description and extraInfo;
     *  every other field given (fields, aiModel, collectNLU, aiPrompt, aiOptions, ocrDocumentBackend,
     *  createSearcheablePDF, lifeCycle...) is written by an update right after, in the same call.
     *  A document added to a type with aiModel and collectNLU is sent to the AI (Akamai) agent named by aiModel.
     * @param {object} params Parameters
     * @param {string} params.orgId Organization id (required)
     * @param {string} params.name Name (required)
     * @param {string} params.description Description (required)
     * @param {object} [params.extraInfo] Extra information
     * @param {object} [params.data] Any other field of the document type, set after the creation
     * @param {string} session Session, token JWT
     * @return {Promise<object>} the document type
     * @public
     * @async
     * @example
     *
     * const docType = await api.admin.doctypes.create({ orgId, name: 'Suporte · Artigo', description: 'Artigo da base', data: { aiModel: 'support-ingest', collectNLU: true } }, session);
     */
    async create(params, session) {
        const self = this;
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.name, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.description, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.extraInfo, Joi__default["default"].object());
        Joi__default["default"].assert(params.data, Joi__default["default"].object());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const { orgId, name, description, extraInfo, data } = params;
        const payload = { name, description };
        if (extraInfo) payload.extraInfo = extraInfo;
        const apiCall = self._client.put(`/admin/organizations/${orgId}/orgdoctypes`, payload, self._setHeader(session));
        const docType = self._returnData(await apiCall);
        if (docType instanceof Error) throw docType;
        if (data && !___default["default"].isEmpty(data) && docType && docType._id) {
            const updated = await self.update({ orgId, id: String(docType._id), data }, session);
            if (updated instanceof Error) throw updated;
            return { ...docType, ...data };
        }
        return docType;
    }

    /**
     * @author Myndware <augusto.pissarra@myndware.com>
     * @description Update a document type (any of its fields: name, description, fields, aiModel, collectNLU...)
     * @param {object} params Parameters
     * @param {string} params.orgId Organization id (required)
     * @param {string} params.id Document type id (required)
     * @param {object} params.data Fields to update (required)
     * @param {string} session Session, token JWT
     * @return {Promise<object>} the Site's answer
     * @public
     * @async
     * @example
     *
     * await api.admin.doctypes.update({ orgId, id, data: { aiModel: 'support-ingest', collectNLU: true } }, session);
     */
    async update(params, session) {
        const self = this;
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.data, Joi__default["default"].object().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const { orgId, id, data } = params;
        const apiCall = self._client.put(`/admin/organizations/${orgId}/orgdoctypes/${id}`, data, self._setHeader(session));
        return self._returnData(await apiCall);
    }

    /**
     * @author Myndware <augusto.pissarra@myndware.com>
     * @description Remove a document type
     * @param {object} params Parameters
     * @param {string} params.orgId Organization id (required)
     * @param {string} params.id Document type id (required)
     * @param {string} session Session, token JWT
     * @return {Promise<object>} the Site's answer
     * @public
     * @async
     * @example
     *
     * await api.admin.doctypes.remove({ orgId, id }, session);
     */
    async remove(params, session) {
        const self = this;
        Joi__default["default"].assert(params, Joi__default["default"].object().required());
        Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required());
        Joi__default["default"].assert(params.id, Joi__default["default"].string().required());
        Joi__default["default"].assert(session, Joi__default["default"].string().required());

        const { orgId, id } = params;
        const apiCall = self._client.delete(`/admin/organizations/${orgId}/orgdoctypes/${id}`, self._setHeader(session));
        return self._returnData(await apiCall);
    }
}

/**
 * Class for organizations, permission user
 * @class
 */
class Organization {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.avatar, Joi__default["default"].string().required(), 'Image in base64 to update');
      Joi__default["default"].assert(params.type, Joi__default["default"].string().required(), 'MimeType (image/png)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Is token JWT of user SU');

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
      Joi__default["default"].assert(orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Is token JWT of user SU');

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
      Joi__default["default"].assert(orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.apiKey, Joi__default["default"].string().required(), 'The organization integration key');
      Joi__default["default"].assert(params.plugin, Joi__default["default"].string().required(), 'The plugin');
      Joi__default["default"].assert(params.extra, Joi__default["default"].object(), 'Further fields');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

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
      Joi__default["default"].assert(token, Joi__default["default"].string().required(), 'The token');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const apiCall = self._client.delete(`/admin/organizations/query/token/${token}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class Document areas of an organization (admin: the session needs the organization's ECM permission)
 */
class AdminDocAreas {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description The status of a document area (the Site's docareasStatus)
   * @return {object} { CREATED: 1, IN_REVIEW: 2, APPROVED: 3, REJECTED: 4, BLOCKED: 5, UNPUBLISHED: 6, CLOSED: 7 }
   * @public
   */
  get status() {
    return { CREATED: 1, IN_REVIEW: 2, APPROVED: 3, REJECTED: 4, BLOCKED: 5, UNPUBLISHED: 6, CLOSED: 7 };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The document areas of an organization (the admin page's list)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {object} [params.query] Filter by fields, sent at the top level of the body as the Site reads it (e.g. { name: 'Suporte' })
   * @param {object} [params.sort={ name: 1 }] Sort
   * @param {object} [params.project] Fields to return (e.g. { name: 1, associatedDocTypes: 1 })
   * @param {number} [params.page=0] Page
   * @param {number} [params.perPage=200] Items per page
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's list answer (items and count)
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const session = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...';
   * const areas = await api.admin.docareas.find({ orgId: '5edd11c46b6ce9729c2c297c' }, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, query, sort = { name: 1 }, project, page = 0, perPage = 200 } = params;
      const payload = { ...(query || {}), sort };
      if (project) payload.$project = project;

      const apiCall = self._client.post(`/admin/organizations/${orgId}/docareas?page=${page}&perPage=${perPage}`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One document area by its exact name, or null (an integration finds what it created before
   *  creating it again)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name Area name (required, exact, case sensitive)
   * @param {string} session Session, token JWT
   * @return {Promise<object|null>} the area or null
   * @public
   * @async
   * @example
   *
   * const area = await api.admin.docareas.findByName({ orgId, name: 'MyMynd Suporte' }, session);
   */
  async findByName(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Area name');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const retData = await self.find({ orgId: params.orgId, query: { name: params.name } }, session);
      const items = ___default["default"].isArray(retData) ? retData : ___default["default"].get(retData, 'items', ___default["default"].get(retData, 'docs', []));
      return ___default["default"].find(items, (a) => a && a.name === params.name) || null;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One document area by id
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Area id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the area
   * @public
   * @async
   * @example
   *
   * const area = await api.admin.docareas.findById({ orgId, id }, session);
   */
  async findById(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/docareas/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a document area
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name Name (required)
   * @param {string} params.description Description (required)
   * @param {number} [params.size=50] Size in MB (at least 50)
   * @param {number} [params.status=1] Status (see status; default CREATED, the Site's default)
   * @param {boolean} [params.enforceAccess] Enforce the area's access rows on its documents
   * @param {array<string>} [params.associatedDocTypes] Document type ids of the area (set by an update after the creation)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the created area
   * @public
   * @async
   * @example
   *
   * const area = await api.admin.docareas.create({ orgId, name: 'MyMynd Suporte', description: 'Suporte', associatedDocTypes: [docTypeId] }, session);
   */
  async create(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Name');
      Joi__default["default"].assert(params.description, Joi__default["default"].string().required(), 'Description');
      Joi__default["default"].assert(params.size, Joi__default["default"].number().min(50), 'Size in MB');
      Joi__default["default"].assert(params.status, Joi__default["default"].number().min(1).max(7), 'Status');
      Joi__default["default"].assert(params.enforceAccess, Joi__default["default"].boolean(), 'Enforce access');
      Joi__default["default"].assert(params.associatedDocTypes, Joi__default["default"].array().items(Joi__default["default"].string()), 'Document type ids');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, name, description, size = 50, status = self.status.CREATED, enforceAccess, associatedDocTypes } = params;
      const payload = { name, description, size, status };
      if (!___default["default"].isUndefined(enforceAccess)) payload.enforceAccess = enforceAccess;

      const apiCall = self._client.put(`/admin/organizations/${orgId}/docareas`, payload, self._setHeader(session));
      const area = self._returnData(await apiCall);
      if (___default["default"].isArray(associatedDocTypes) && associatedDocTypes.length && area && area._id) {
        return await self.update({ orgId, id: String(area._id), data: { associatedDocTypes } }, session);
      }
      return area;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a document area (name, description, size, status, enforceAccess, associatedDocTypes...)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Area id (required)
   * @param {object} params.data Fields to update (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.docareas.update({ orgId, id, data: { associatedDocTypes: [docTypeA, docTypeB] } }, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Fields to update');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, id, data } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/docareas/${id}`, data, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a document area
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Area id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.docareas.remove({ orgId, id }, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/docareas/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove every document of a document area (the area stays). Irreversible.
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Area id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer ({ success })
   * @public
   * @async
   * @example
   *
   * await api.admin.docareas.clean({ orgId, id }, session);
   */
  async clean(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/docareas/${id}/clean`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class Access rows of a document area: who (a user or a group) may do what (a, c, r, u, d, download, link, process, attach) on which document type
 */
class AdminAreaPermissions {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description The access rows of a document area
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.areaId Area id (required)
   * @param {object} [params.query] Filter by fields, sent at the top level of the body as the Site reads it (e.g. { groupId })
   * @param {object} [params.sort={ order: 1 }] Sort
   * @param {number} [params.page=0] Page
   * @param {number} [params.perPage=200] Items per page
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's list answer
   * @public
   * @async
   * @example
   *
   * const rows = await api.admin.areapermissions.find({ orgId, areaId }, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, areaId, query, sort = { order: 1 }, page = 0, perPage = 200 } = params;
      const payload = { ...(query || {}), sort };

      const apiCall = self._client.post(`/admin/organizations/${orgId}/docareas/${areaId}/areapermissions?page=${page}&perPage=${perPage}`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One access row
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.areaId Area id (required)
   * @param {string} params.id Access row id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object|null>} the row, or null
   * @public
   * @async
   * @example
   *
   * const row = await api.admin.areapermissions.findById({ orgId, areaId, id }, session);
   */
  async findById(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Access row id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      // The Site's GET .../areapermissions/{id} reads the id from the document areas, not from the access rows
      // (admin controller internals.areapermissions.get calls Domains.docareas().get), so it never finds a row:
      // the row is taken from the area's list instead.
      const { orgId, areaId, id } = params;
      const retData = await self.find({ orgId, areaId }, session);
      const items = ___default["default"].isArray(retData) ? retData : ___default["default"].get(retData, 'items', ___default["default"].get(retData, 'docs', []));
      return ___default["default"].find(items, (r) => r && String(r._id) === String(id)) || null;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Add an access row for a user or a group (the Site creates it with no access; set the access,
   *  the document type and the rest with update). A row needs exactly one of userId or groupId.
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.areaId Area id (required)
   * @param {string} [params.userId] User id
   * @param {string} [params.groupId] Group id
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the created row
   * @public
   * @async
   * @example
   *
   * const row = await api.admin.areapermissions.add({ orgId, areaId, groupId }, session);
   */
  async add(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string(), 'User id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string(), 'Group id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      if (!params.userId === !params.groupId) throw Boom__default["default"].badRequest('Give exactly one of userId or groupId');

      const { orgId, areaId, userId, groupId } = params;
      const payload = userId ? { userId } : { groupId };
      const apiCall = self._client.put(`/admin/organizations/${orgId}/docareas/${areaId}/areapermissions`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update an access row: its access ({ a, c, r, u, d, download, link, process, attach }), the
   *  document type it applies to (docTypeId), categories, tags, fields or status
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.areaId Area id (required)
   * @param {string} params.id Access row id (required)
   * @param {object} params.data Fields to update (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.areapermissions.update({ orgId, areaId, id, data: { docTypeId, access: { c: true, r: true, u: true, d: true } } }, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Access row id');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Fields to update');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, areaId, id, data } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/docareas/${areaId}/areapermissions/${id}`, data, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Reorder the access rows of an area
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.areaId Area id (required)
   * @param {array<object>} params.orders The new order, as the admin page sends it (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer ({ success })
   * @public
   * @async
   * @example
   *
   * await api.admin.areapermissions.updateOrders({ orgId, areaId, orders: [{ _id: rowA, order: 0 }, { _id: rowB, order: 1 }] }, session);
   */
  async updateOrders(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(params.orders, Joi__default["default"].array().required(), 'The new order');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, areaId, orders } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/docareas/${areaId}/areapermissions/orders`, { orders }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove an access row
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.areaId Area id (required)
   * @param {string} params.id Access row id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.areapermissions.remove({ orgId, areaId, id }, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.areaId, Joi__default["default"].string().required(), 'Area id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Access row id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');

      const { orgId, areaId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/docareas/${areaId}/areapermissions/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class Organization charts, their groups and members (admin: the session needs the organization's BPM permission)
 */
class AdminOrgChart {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description The status of an organization chart (the Site's orgchartStatus)
   * @return {object} { CREATED: 1, IN_REVIEW: 2, APPROVED: 3, PUBLISHED: 4, UNPUBLISHED: 5 }
   * @public
   */
  get status() {
    return { CREATED: 1, IN_REVIEW: 2, APPROVED: 3, PUBLISHED: 4, UNPUBLISHED: 5 };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The organization charts of an organization (the admin page's list). Filters go at the top level of the body, as the Site reads them.
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {object} [params.query] Filter by fields (e.g. { status: 4 })
   * @param {object} [params.sort] Sort (default { name: 1 })
   * @param {object} [params.project] Fields to return
   * @param {number} [params.page] Page (default 0)
   * @param {number} [params.perPage] Items per page (default 200)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const charts = await api.admin.orgchart.find({ orgId }, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.query, Joi__default["default"].object(), 'Filter by fields (e.g. { status: 4 })');
      Joi__default["default"].assert(params.sort, Joi__default["default"].object(), 'Sort (default { name: 1 })');
      Joi__default["default"].assert(params.project, Joi__default["default"].object(), 'Fields to return');
      Joi__default["default"].assert(params.page, Joi__default["default"].number(), 'Page (default 0)');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number(), 'Items per page (default 200)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, query, sort, project, page, perPage } = params;
      const payload = { ...(query || {}), sort: sort || { name: 1 } };
      if (project) payload.$project = project;
      const apiCall = self._client.post(`/admin/organizations/${orgId}/orgchart?page=${page || 0}&perPage=${perPage || 200}`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The published organization chart of an organization (status PUBLISHED), or null
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object|null>} the chart or null
   * @public
   * @async
   * @example
   *
   * const chart = await api.admin.orgchart.findPublished({ orgId }, session);
   */
  async findPublished(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const retData = await self.find({ orgId, query: { status: self.status.PUBLISHED } }, session);
      const items = ___default["default"].isArray(retData) ? retData : ___default["default"].get(retData, 'items', ___default["default"].get(retData, 'docs', []));
      return ___default["default"].find(items, (c) => c && c.status === self.status.PUBLISHED) || null;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One organization chart (with chart.flat: the groups as nodes { id, parent, text })
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const chart = await api.admin.orgchart.findById({ orgId, id }, session);
   */
  async findById(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgchart/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create an organization chart (status CREATED); publish it with setStatus
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name Name (required)
   * @param {string} params.description Description (required)
   * @param {object} [params.chart] The chart (as the admin page saves it)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const chart = await api.admin.orgchart.create({ orgId, name: 'Organograma', description: 'Organograma', chart }, session);
   */
  async create(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Name');
      Joi__default["default"].assert(params.description, Joi__default["default"].string().required(), 'Description');
      Joi__default["default"].assert(params.chart, Joi__default["default"].object(), 'The chart (as the admin page saves it)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, name, description, chart } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart`, ___default["default"].omitBy({ name, description, chart }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update an organization chart (the route requires the name)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} params.name Name (required)
   * @param {string} [params.description] Description
   * @param {object} [params.chart] The chart
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.update({ orgId, id, name: 'Organograma', chart }, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Name');
      Joi__default["default"].assert(params.description, Joi__default["default"].string(), 'Description');
      Joi__default["default"].assert(params.chart, Joi__default["default"].object(), 'The chart');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, name, description, chart } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}`, ___default["default"].omitBy({ name, description, chart }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Save an organization chart as a new one
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id to copy (required)
   * @param {string} params.name Name of the new chart (required)
   * @param {string} params.description Description (required)
   * @param {object} [params.chart] The chart
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const copy = await api.admin.orgchart.saveAs({ orgId, id, name: 'Organograma v2', description: 'v2' }, session);
   */
  async saveAs(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id to copy');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Name of the new chart');
      Joi__default["default"].assert(params.description, Joi__default["default"].string().required(), 'Description');
      Joi__default["default"].assert(params.chart, Joi__default["default"].object(), 'The chart');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, name, description, chart } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/save-as`, ___default["default"].omitBy({ name, description, chart }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Change the status of an organization chart (see status; PUBLISHED = 4 makes it the organization's chart)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {number} params.status Status (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.setStatus({ orgId, id, status: api.admin.orgchart.status.PUBLISHED }, session);
   */
  async setStatus(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.status, Joi__default["default"].number().min(1).max(5).required(), 'Status');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, status } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/status`, { status }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove an organization chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.remove({ orgId, id }, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/orgchart/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Synchronize the users' groups with an organization chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.syncUsers({ orgId, id }, session);
   */
  async syncUsers(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/sync`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Apply group changes of an organization chart to the open tasks (actions as the admin page sends them)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {array} params.actions Actions (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.updateTasks({ orgId, id, actions }, session);
   */
  async updateTasks(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.actions, Joi__default["default"].array().required(), 'Actions');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, actions } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/updatetasks`, { actions }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The groups of the organization's published chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const groups = await api.admin.orgchart.getGroups({ orgId }, session);
   */
  async getGroups(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgchart/groups`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The groups of the organization with their roles
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const groups = await api.admin.orgchart.getGroupsAndRoles({ orgId }, session);
   */
  async getGroupsAndRoles(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgchart/groups/roles`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Save the roles of the organization's groups
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {array} params.groups Groups with their roles (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.saveGroupsAndRoles({ orgId, groups }, session);
   */
  async saveGroupsAndRoles(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.groups, Joi__default["default"].array().required(), 'Groups with their roles');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, groups } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/groups/roles`, { groups }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The members of a group of a chart (paged, with an optional search)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} params.groupId Group id (the chart node id) (required)
   * @param {number} [params.page] Page
   * @param {number} [params.perPage] Items per page
   * @param {string} [params.search] Search text
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const members = await api.admin.orgchart.getMembers({ orgId, id, groupId, page: 0, perPage: 50 }, session);
   */
  async getMembers(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id (the chart node id)');
      Joi__default["default"].assert(params.page, Joi__default["default"].number(), 'Page');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number(), 'Items per page');
      Joi__default["default"].assert(params.search, Joi__default["default"].string().allow(''), 'Search text');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, groupId, page, perPage, search } = params;
      const qs = (q) => Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
      const query = qs({ page, perPage, search });
      const apiCall = self._client.get(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/members${query ? `?${query}` : ''}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Add a user to a group of a chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} params.userId User id (required)
   * @param {number} [params.order] Order
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.addMember({ orgId, id, groupId, userId }, session);
   */
  async addMember(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User id');
      Joi__default["default"].assert(params.order, Joi__default["default"].number(), 'Order');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, groupId, userId, order } = params;
      const apiCall = self._client.post(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/members`, ___default["default"].omitBy({ userId, order }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a user from a group of a chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} params.userId User id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.removeMember({ orgId, id, groupId, userId }, session);
   */
  async removeMember(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, groupId, userId } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/members/${userId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set the boss of a group of a chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} params.userId User id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.setBoss({ orgId, id, groupId, userId }, session);
   */
  async setBoss(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.userId, Joi__default["default"].string().required(), 'User id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, groupId, userId } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/boss`, { userId }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Reorder the members of a group of a chart
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Chart id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} params.userIds User ids in the new order (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgchart.reorderMembers({ orgId, id, groupId, userIds }, session);
   */
  async reorderMembers(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Chart id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.userIds, Joi__default["default"].array().items(Joi__default["default"].string()).required(), 'User ids in the new order');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, groupId, userIds } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/members/order`, { userIds }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class Groups of an organization (admin: the session needs the organization's BPM permission)
 */
class AdminGroups {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description The groups of an organization (the organization groups registry)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const groups = await api.admin.groups.find({ orgId }, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/groups`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The groups of an organization as a short list (for a picker)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const groups = await api.admin.groups.dropdown({ orgId }, session);
   */
  async dropdown(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/groups/dropdown`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a group
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name Name (required)
   * @param {string} [params.description] Description
   * @param {string} [params.status] Status (default ACTIVE)
   * @param {boolean} [params.crossOrgEnabled] Cross-organization access
   * @param {array} [params.associatedOrgs] Associated organizations
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const group = await api.admin.groups.create({ orgId, name: 'Suporte' }, session);
   */
  async create(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().max(255).required(), 'Name');
      Joi__default["default"].assert(params.description, Joi__default["default"].string().allow('').max(1000), 'Description');
      Joi__default["default"].assert(params.status, Joi__default["default"].string().valid('ACTIVE', 'INACTIVE', 'ARCHIVED'), 'Status (default ACTIVE)');
      Joi__default["default"].assert(params.crossOrgEnabled, Joi__default["default"].boolean(), 'Cross-organization access');
      Joi__default["default"].assert(params.associatedOrgs, Joi__default["default"].array(), 'Associated organizations');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, name, description, status, crossOrgEnabled, associatedOrgs } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/groups`, ___default["default"].omitBy({ name, description, status, crossOrgEnabled, associatedOrgs }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a group (name, description, status, crossOrgEnabled...)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.groupId Group id (required)
   * @param {object} params.data Fields to update (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.groups.update({ orgId, groupId, data: { status: 'INACTIVE' } }, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Fields to update');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, groupId, data } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/groups/${groupId}`, data, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a group
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.groups.remove({ orgId, groupId }, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, groupId } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/groups/${groupId}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Associate a group with another organization (cross-organization access)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} params.associatedOrgId Organization to associate (required)
   * @param {string} [params.associatedOrgName] Its name
   * @param {string} [params.permissions] Permissions (default [view])
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.groups.addAssociation({ orgId, groupId, associatedOrgId, permissions: ['view'] }, session);
   */
  async addAssociation(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.associatedOrgId, Joi__default["default"].string().required(), 'Organization to associate');
      Joi__default["default"].assert(params.associatedOrgName, Joi__default["default"].string(), 'Its name');
      Joi__default["default"].assert(params.permissions, Joi__default["default"].array().items(Joi__default["default"].string().valid('view', 'use', 'manage')), 'Permissions (default [view])');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, groupId, associatedOrgId, associatedOrgName, permissions } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/groups/${groupId}/associations`, ___default["default"].omitBy({ associatedOrgId, associatedOrgName, permissions }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove the association of a group with another organization
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.groupId Group id (required)
   * @param {string} params.associatedOrgId Organization to remove (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.groups.removeAssociation({ orgId, groupId, associatedOrgId }, session);
   */
  async removeAssociation(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.groupId, Joi__default["default"].string().required(), 'Group id');
      Joi__default["default"].assert(params.associatedOrgId, Joi__default["default"].string().required(), 'Organization to remove');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, groupId, associatedOrgId } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/groups/${groupId}/associations`, { ...self._setHeader(session), data: { associatedOrgId } });
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class Process definitions (org processes) of an organization (admin: the session needs the organization's BPM permission)
 */
class AdminOrgProcesses {
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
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
   * @description The process definitions (org processes) of an organization. Filters go at the top level of the body, as the Site reads them.
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {object} [params.query] Filter by fields (e.g. { name })
   * @param {object} [params.sort] Sort (default { name: 1 })
   * @param {object} [params.project] Fields to return (e.g. { name: 1, description: 1 }; the definitions are large)
   * @param {number} [params.page] Page (default 0)
   * @param {number} [params.perPage] Items per page (default 200)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const processes = await api.admin.orgprocesses.find({ orgId, project: { name: 1 } }, session);
   */
  async find(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.query, Joi__default["default"].object(), 'Filter by fields (e.g. { name })');
      Joi__default["default"].assert(params.sort, Joi__default["default"].object(), 'Sort (default { name: 1 })');
      Joi__default["default"].assert(params.project, Joi__default["default"].object(), 'Fields to return (e.g. { name: 1, description: 1 }; the definitions are large)');
      Joi__default["default"].assert(params.page, Joi__default["default"].number(), 'Page (default 0)');
      Joi__default["default"].assert(params.perPage, Joi__default["default"].number(), 'Items per page (default 200)');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, query, sort, project, page, perPage } = params;
      const payload = { ...(query || {}), sort: sort || { name: 1 } };
      if (project) payload.$project = project;
      const apiCall = self._client.post(`/admin/organizations/${orgId}/processes?page=${page || 0}&perPage=${perPage || 200}`, payload, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One process definition by its exact name, or null
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name Name (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object|null>} the definition or null
   * @public
   * @async
   * @example
   *
   * const proc = await api.admin.orgprocesses.findByName({ orgId, name: 'Atendimento' }, session);
   */
  async findByName(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Name');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, name } = params;
      const retData = await self.find({ orgId, query: { name } }, session);
      const items = ___default["default"].isArray(retData) ? retData : ___default["default"].get(retData, 'items', ___default["default"].get(retData, 'docs', []));
      return ___default["default"].find(items, (p) => p && p.name === name) || null;
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description One process definition
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Org process id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const proc = await api.admin.orgprocesses.findById({ orgId, id }, session);
   */
  async findById(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Org process id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/processes/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a process definition (the route takes only name, description and extraInfo; the definition itself is set by update)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.name Name (required)
   * @param {string} [params.description] Description
   * @param {object} [params.extraInfo] Extra information
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const proc = await api.admin.orgprocesses.create({ orgId, name: 'Atendimento' }, session);
   */
  async create(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.name, Joi__default["default"].string().required(), 'Name');
      Joi__default["default"].assert(params.description, Joi__default["default"].string().allow(''), 'Description');
      Joi__default["default"].assert(params.extraInfo, Joi__default["default"].object(), 'Extra information');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, name, description, extraInfo } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/processes`, ___default["default"].omitBy({ name, description, extraInfo }, ___default["default"].isUndefined), self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update a process definition (any of its fields, as the process designer saves them)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Org process id (required)
   * @param {object} params.data Fields to update (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgprocesses.update({ orgId, id, data: { description: 'Novo' } }, session);
   */
  async update(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Org process id');
      Joi__default["default"].assert(params.data, Joi__default["default"].object().required(), 'Fields to update');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id, data } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/processes/${id}`, data, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove a process definition
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Org process id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgprocesses.remove({ orgId, id }, session);
   */
  async remove(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Org process id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/processes/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove the process instances of the given ids (validating: only the validation runs)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.ids Ids (required)
   * @param {boolean} params.validating Only the validation runs (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * await api.admin.orgprocesses.removeSelected({ orgId, ids, validating: false }, session);
   */
  async removeSelected(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.ids, Joi__default["default"].array().items(Joi__default["default"].string()).required(), 'Ids');
      Joi__default["default"].assert(params.validating, Joi__default["default"].boolean().required(), 'Only the validation runs');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, ids, validating } = params;
      const apiCall = self._client.post(`/admin/organizations/${orgId}/processes/remove`, { ids, validating }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Validate a process definition (the designer's check)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} params.id Org process id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const result = await api.admin.orgprocesses.validate({ orgId, id }, session);
   */
  async validate(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required(), 'Org process id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId, id } = params;
      const apiCall = self._client.post(`/admin/organizations/processes/${id}/validate`, {}, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description The lists the process admin page uses (groups, doc types, forms...)
   * @param {object} params Parameters
   * @param {string} params.orgId Organization id (required)
   * @param {string} session Session, token JWT
   * @return {Promise<object>} the Site's answer
   * @public
   * @async
   * @example
   *
   * const lists = await api.admin.orgprocesses.lists({ orgId }, session);
   */
  async lists(params = {}, session) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string().required(), 'Organization id');
      Joi__default["default"].assert(session, Joi__default["default"].string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/processes/lists`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * @class API request, admin permission level
 */
class Admin {
  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @constructor
   * @param {object} options Params of the constructor
   * @param {object} options.parent This of the pararent
   */
  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.areapermissions = new AdminAreaPermissions(options);
    self.docareas = new AdminDocAreas(options);
    self.orgchart = new AdminOrgChart(options);
    self.groups = new AdminGroups(options);
    self.orgprocesses = new AdminOrgProcesses(options);
    self.doctypes = new AdminDocTypes(options);
    self.document = new AdminDocuments(options);
    self.form = new AdminForm(options);
    self.list = new AdminLists(options);
    self.message = new AdminMessage(options);
    self.organizations = new Organization(options);
    self.notification = new AdminNotification(options);
    self.plugin = new AdminPlugin(options);
    self.policy = new AdminPolicy(options);
    self.processes = new AdminProcesses(options);
    self.task = new AdminTask(options);
    self.user = new AdminUser(options);
  }
}

/**
 * Class for documents, permission user
 * @class
 */
class External {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    } else {
      return ___default["default"].get(retData, 'data', def);
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set header with new session
   * @param {string} session Session, token JWT
   * @return {object} header with new session
   * @private
   */
  _setHeader(authorization) {
    return {
      headers: {
        Authorization: authorization,
      }
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create new document
   * @param {object} params Object for add new document
   * @param {string} params.id Organization form id
   * @return {Promise<object>} data
   * @return {string} _id the id of the form
   * @return {string} orgId the organization id of the form
   * @return {string} authorization the unique token registered internally by the system for all the next calls to the external form APIs
   *      The authorization is unique and is ONLY valid for this session.
   * @return {array<object>} groups the form groups to render
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const params = {
   *  id: '611e679741cc63168c26d7ee'
   * };
   * const retForm = await api.external.context(params);
   */
  async context(params) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.id, Joi__default["default"].string().required().error(new Error('organization form id is required')));

      const { id } = params;
      const apiCall = self._client
          .get(`/component/external/forms/${id}`);

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get an upload signed url, so it will be possible to upload documents temporarily during the use of the external form
   * @param {string} mime the mime type of the document
   * @param {string} authorization a legal authorization
   * @returns {Promise<object>} doc
   * @returns {string}  doc.mime the original mime type of the document
   * @returns {string} doc.signedUrl the signed url to upload the document
   * @returns {string} doc.filename  the filename of the uploaded file
   * @returns {string} doc.extension  the extension of the filename, obtained from the mime type
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const doc = {
   *  mime: 'application/pdf'
   * };
   * const retDoc = await api.external.getUploadDocumentSignedUrl(doc, authorization);
   */
  async getUploadDocumentSignedUrl(mime, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(mime, Joi__default["default"].string().required().error(new Error('mime type is required')));
      Joi__default["default"].assert(authorization, Joi__default["default"].string().required().error(new Error('authorization is required')));

      const apiCall = self._client
          .get(`/external/forms/upload/signedurl?mime=${encodeURIComponent(mime)}`, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get an upload signed url, for many documents. So it will be possible to upload documents temporarily during the use of the external form
   * @param {array<object>} docs the list of documents
   * @param {string} docs.mime the mime type of the document
   * @param {string} authorization a legal authorization
   * @returns {Promise<array>} docs
   * @returns {string}  docs.mime the original mime type of the document
   * @returns {string} docs.signedUrl the signed url to upload the document
   * @returns {string} docs.filename  the filename of the uploaded file
   * @returns {string} docs.extension  the extension of the filename, obtained from the mime type
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const docs = [
   *    {
   *      mime: 'application/pdf'
   *    }
   * ];
   * const retDocs = await api.external.getUploadDocumentsSignedUrl(docs, authorization);
   */
  async getUploadDocumentsSignedUrl(docs, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(docs, Joi__default["default"].array().required().error(new Error('docs is required')));
      Joi__default["default"].assert(authorization, Joi__default["default"].string().required().error(new Error('authorization is required')));

      const apiCall = self._client
          .post(`/external/forms/upload/signedurls`, docs, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Handles the execution of an external form
   * @param {string} authorization a legal authorization
   * @param {object} params the parameters to handle the execution of an external form
   * @param {array<object>} params.payload the payload of the external form. It should represent the form groups of the external form
   * @param {string} params.payload.name the name of the group
   * @param {array<object>} params.payload.fields the fields that belong to each group
   * @param {*|{}} params.payload.fields.value besides all the data inside a field, it should have the value of the the field
   * @returns {Promise<boolean>} true|false if success
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *  payload: [
   *      {
   *          name: 'My Group One',
   *          fields: [
   *              {}
   *          ]
   *      }
   *  ]
   * };
   * const success = await api.external.handle(params, authorization);
   */
  async handle(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.payload, Joi__default["default"].array().required().error(new Error('form payload is required')));
      Joi__default["default"].assert(authorization, Joi__default["default"].string().required().error(new Error('authorization is required')));

      const apiCall = self._client
          .put('/external/forms', params, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }


  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Call a plugin of an organization through its integration (POST /app/connectors), with no
   *  session: either the organization id, its secret key (api.admin.organizations.secretKey) and the plugin
   *  name, or a connector token (api.admin.organizations.createConnectorToken). The plugin receives the payload.
   * @param {object} params Parameters
   * @param {string} [params.orgId] Organization id (with secretKey and plugin)
   * @param {string} [params.secretKey] The organization's secret key
   * @param {string} [params.plugin] The plugin name
   * @param {string} [params.token] A connector token (instead of the three above)
   * @param {object} [params.payload={}] What the plugin receives
   * @return {Promise<object>} the plugin's answer
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API({ uri: 'https://myndware.io' });
   * const result = await api.external.connector({ orgId, secretKey, plugin: '[APP] MyPlugin', payload: { hello: 'world' } });
   */
  async connector(params = {}) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required());
      Joi__default["default"].assert(params.orgId, Joi__default["default"].string(), 'Organization id');
      Joi__default["default"].assert(params.secretKey, Joi__default["default"].string(), 'The organization secret key');
      Joi__default["default"].assert(params.plugin, Joi__default["default"].string(), 'The plugin name');
      Joi__default["default"].assert(params.token, Joi__default["default"].string(), 'A connector token');
      Joi__default["default"].assert(params.payload, Joi__default["default"].object(), 'What the plugin receives');

      const { orgId, secretKey, plugin, token, payload = {} } = params;
      if (!token && !(orgId && secretKey && plugin)) {
        throw Boom__default["default"].badRequest('Give a connector token, or orgId, secretKey and plugin');
      }
      const apiCall = token
        ? self._client.post(`/app/connectors?d=${encodeURIComponent(token)}`, payload)
        : self._client.post('/app/connectors', payload, { headers: { orgid: orgId, 'api-key': secretKey, plugin } });
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class for AI Session management
 * @class
 */
class AISession {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;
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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    }
    const body = ___default["default"].get(retData, 'data', def);
    // Unwrap Akamai response envelope { statusCode, message, data }
    if (body && typeof body === 'object' && body.statusCode !== undefined && body.data !== undefined) {
      return body.data;
    }
    return body;
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set header with new session
   * @param {string} session Session, token JWT
   * @return {object} header with new session
   * @private
   */
  _setHeader(authorization) {
    return {
      headers: {
        Authorization: authorization,
      }
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Get full session data by document ID.
   * Returns session, execution, activities, pages, triples and summary.
   * @param {object} params Parameters
   * @param {string} params.documentId The document ID to look up the session for
   * @param {string} authorization Authorization token
   * @return {Promise<object>} data The full session data
   * @return {object} data.session The session object
   * @return {object} data.execution The latest execution or null
   * @return {array<object>} data.activities Activity log entries
   * @return {array<object>} data.pages Extracted page objects
   * @return {array<object>} data.triples Ontology triple objects
   * @return {object} data.summary Document summary or null
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = { documentId: 'doc-123' };
   * const retData = await api.ai.sessions.getByDocument(params, authorization);
   */
  async getByDocument(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.documentId, Joi__default["default"].string().required().error(new Error('documentId is required')));

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
        .get(`/agents/session/document/${params.documentId}`, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Update session document data (pages, triples, summary).
   * Used by Scarface to push corrections or enrichments for a document.
   * @param {object} params Parameters
   * @param {string} params.documentId The document ID
   * @param {array<object>} [params.pages] Page updates
   * @param {number} params.pages.pageNumber 1-based page number
   * @param {string} [params.pages.markdown] Updated markdown text
   * @param {array<object>} [params.pages.entities] Updated entities
   * @param {array<object>} [params.triples] New triples to add
   * @param {number} params.triples.pageNumber Source page number
   * @param {string} params.triples.subject Subject entity text
   * @param {string} params.triples.predicate Relationship predicate
   * @param {string} params.triples.object Object entity text
   * @param {object} [params.summary] Summary field updates
   * @param {string} [params.summary.documentName] Document name
   * @param {number} [params.summary.entityCount] Total entity count
   * @param {number} [params.summary.tripleCount] Total triple count
   * @param {string} authorization Authorization token
   * @return {Promise<object>} data The update results
   * @return {array<object>} data.pages Page update results [{pageNumber, updated}]
   * @return {object} data.triples Triple insert results {added: number}
   * @return {object} data.summary Applied summary updates
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *   documentId: 'doc-123',
   *   pages: [
   *     { pageNumber: 1, markdown: '# Updated page content' }
   *   ],
   *   summary: {
   *     documentName: 'Patient Report.pdf',
   *     entityCount: 42,
   *     tripleCount: 15
   *   }
   * };
   * const retData = await api.ai.sessions.updateData(params, authorization);
   */
  async updateData(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.documentId, Joi__default["default"].string().required().error(new Error('documentId is required')));

      const { documentId, ...payload } = params;

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
        .patch(`/agents/session/document/${documentId}`, payload, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create a new agent session.
   * Use this to create a session with full metadata before triggering execution.
   * @param {object} params Parameters
   * @param {string} params.agentType The agent type (e.g., 'doc-rlm-ingest')
   * @param {object} [params.config] Agent configuration options
   * @param {object} [params.metadata] Session metadata (documentId, pipelineVariant, analysisMode, etc.)
   * @param {string} authorization Authorization token
   * @return {Promise<object>} data The created session
   * @return {string} data.sessionId The session ID
   * @return {string} data.status The session status
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *   agentType: 'doc-rlm-ingest',
   *   metadata: {
   *     documentId: 'doc-123',
   *     documentName: 'Patient Report.pdf',
   *     pipelineVariant: 'A',
   *     analysisMode: 'full'
   *   }
   * };
   * const retData = await api.ai.sessions.create(params, authorization);
   */
  async create(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.agentType, Joi__default["default"].string().required().error(new Error('agentType is required')));

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
        .post('/agents/create', params, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Start execution on an existing agent session.
   * @param {object} params Parameters
   * @param {string} params.sessionId The session ID to execute
   * @param {object} [params.input] Execution input (documentId, options, etc.)
   * @param {string} authorization Authorization token
   * @return {Promise<object>} data The execution data
   * @return {string} data.executionId The execution ID
   * @return {string} data.status The execution status
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *   sessionId: 'session-abc-123',
   *   input: {
   *     documentId: 'doc-123',
   *     options: { pipelineVariant: 'A', analysisMode: 'full' }
   *   }
   * };
   * const retData = await api.ai.sessions.execute(params, authorization);
   */
  async execute(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.sessionId, Joi__default["default"].string().required().error(new Error('sessionId is required')));

      const { sessionId, ...payload } = params;

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
        .post(`/agents/${sessionId}/execute`, payload, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Add documents to an existing agent session.
   * The agent will handle the documentIds accordingly.
   * @param {object} params Parameters
   * @param {string} params.sessionId The session ID
   * @param {array<string>} params.documentIds Array of document IDs to add
   * @param {string} authorization Authorization token
   * @return {Promise<object>} data The result from the agent
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *   sessionId: 'session-abc-123',
   *   documentIds: ['doc-123', 'doc-456']
   * };
   * const retData = await api.ai.sessions.addDocuments(params, authorization);
   */
  async addDocuments(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.sessionId, Joi__default["default"].string().required().error(new Error('sessionId is required')));
      Joi__default["default"].assert(params.documentIds, Joi__default["default"].array().items(Joi__default["default"].string()).min(1).required().error(new Error('documentIds is required and must be a non-empty array')));

      const { sessionId, documentIds } = params;

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
        .post(`/agents/${sessionId}/documents/add`, { documentIds }, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Remove documents from an existing agent session.
   * The agent will handle the documentIds accordingly.
   * @param {object} params Parameters
   * @param {string} params.sessionId The session ID
   * @param {array<string>} params.documentIds Array of document IDs to remove
   * @param {string} authorization Authorization token
   * @return {Promise<object>} data The result from the agent
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *   sessionId: 'session-abc-123',
   *   documentIds: ['doc-123', 'doc-456']
   * };
   * const retData = await api.ai.sessions.removeDocuments(params, authorization);
   */
  async removeDocuments(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.sessionId, Joi__default["default"].string().required().error(new Error('sessionId is required')));
      Joi__default["default"].assert(params.documentIds, Joi__default["default"].array().items(Joi__default["default"].string()).min(1).required().error(new Error('documentIds is required and must be a non-empty array')));

      const { sessionId, documentIds } = params;

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
        .post(`/agents/${sessionId}/documents/remove`, { documentIds }, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class using AI
 * @class
 */
class MyndAI {

  constructor(options) {
    Joi__default["default"].assert(options, Joi__default["default"].object().required());
    Joi__default["default"].assert(options.parent, Joi__default["default"].object().required());

    const self = this;
    self.parent = options.parent;

    self.sessions = new AISession(options);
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
      throw Boom__default["default"].badRequest(___default["default"].get(retData, 'message', 'No error message reported!'))
    }
    const body = ___default["default"].get(retData, 'data', def);
    // Unwrap Akamai response envelope { statusCode, message, data }
    if (body && typeof body === 'object' && body.statusCode !== undefined && body.data !== undefined) {
      return body.data;
    }
    return body;
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Set header with new session
   * @param {string} session Session, token JWT
   * @return {object} header with new session
   * @private
   */
  _setHeader(authorization) {
    return {
      headers: {
        Authorization: authorization,
      }
    };
  }

  /**
   * @author Myndware <augusto.pissarra@myndware.com>
   * @description Create new document
   * @param {object} params Object for add new document
   * @param {string} params.model The model to use for the explain
   * @param {object} params.context The context to apply to a prompt
   * @param {string} params.text The text to add to the prompt
   * @param {array<object>} params.medias Medias to add (PDF, Image, Video, Audio)
   * @param {string} params.medias.type can be base64 | document
   * @param {string} params.medias.mime the mime type of the media
   * @param {string} params.medias.base64 the base64 of the image (in the case the type is base64)
   * @param {string} params.medias.document the document path for the image (in the case the type is document)
   * @param {string} params.prompt The actual prompt with context and text to apply to
   * @param {boolean} params.json=false If we return in json format or not
   * @return {Promise<object>} data
   * @return {boolean} data.success true|false for success
   * @return {object} data.result the result of the AI call
   * @return {string} data.result.response The actual text response according the prompt
   * @return {number} data.result.tokens The quantity of token used in this request
   * @public
   * @async
   * @example
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API();
   * const authorization = '...';
   * const params = {
   *  model: 'model-name',
   *  context: { name: 'Some name' },
   *  text: 'Say hello to the world',
   *  medias: ['...'],
   *  prompt: 'Write a story about {{name}} with the following theme: {{text}}',
   * };
   * const retData = await api.ai.explain(params, authorization);
   */
  async explain(params, authorization) {
    const self = this;

    try {
      Joi__default["default"].assert(params, Joi__default["default"].object().required().error(new Error('params is required')));
      Joi__default["default"].assert(params.prompt, Joi__default["default"].string().required().error(new Error('Provide a prompt')));

      const client = self.parent.dispatch.getAkamaiClient();
      const apiCall = client
          .post('/agents/explain', params, self._setHeader(authorization));

      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

/**
 * Class API
 */
class API {

  /**
   * @constructor
   * @description Options for constructor
   * @param {object=} options Options to new instance
   * @param {object=} options.auth Options to authentication
   * @param {string} options.auth.type=null Type (apikey or userpassword)
   * @param {object=} options.auth.credentials Credentials to login SM
   * @param {string} options.auth.credentials.username=null Credentials to login SM
   * @param {string} options.auth.credentials.password=null Credentials to login SM
   * @param {string} options.auth.credentials.session=null Session started by social login
   * @param {string} options.auth.credentials.apikey=null Session started by social login
   * @param {string} options.attemptsRetry=3 Number of login attempts
   * @param {array} [options.httpStatusToRetry=[401]] HTTP status to retry login
   * @param {string} options.uri=http://127.0.0.1:8080 Address of the server
   * @param {object=} options.debug Enable debug of requisitions
   * @param {boolean} options.debug.success=true Enable debug success
   * @param {boolean} options.debug.error=true Enable debug error
   * @example
   *
   * const params = {
   *   auth: {
   *     type: 'apikey',
   *     credentials: {
   *       key: '36371923-27dc-4d30-b666-7fc4ecead925'
   *     }
   *   },
   *   url: 'http://cloudbrasil.com.br'
   * };
   *
   * const API = require('@docbrasil/api-systemmanager');
   * const api = new API(params);
   */
  constructor(options = {}) {

    if (!___default["default"].isUndefined(options)) {
      Joi__default["default"].assert(options, Joi__default["default"].object());
      Joi__default["default"].assert(options.uri, Joi__default["default"].string());
      Joi__default["default"].assert(options.debug, Joi__default["default"].object());
    }
    const self = this;

    self.options = ___default["default"].defaultsDeep({}, options, {
      auth: {
        type: null,
        credentials: {
          username: null,
          password: null,
          session: null,
          key: null
        }
      },
      uri: 'http://localhost:8080',
      akamaiUri: null,
      attemptsRetry: 3,
      httpStatusToRetry: [401],
      debug: {success: true, error: true}
    });

    // API CALL
    self.dispatch = new Dispatch({parent: self});
    self.session = new Session({parent: self});
    self.login = new Login({parent: self});

    self.general = new Users$1({parent: self});
    self.user = new Users({parent: self});
    self.admin = new Admin({parent: self});
    self.external = new External({parent: self});
    self.ai = new MyndAI({parent: self});

    // If akamaiUri was provided in options, configure the Akamai client
    if (self.options.akamaiUri) {
      self.dispatch.setAkamaiBaseUrl(self.options.akamaiUri, { headerBuilder: self.options.akamaiHeaderBuilder });
    }
  }

  /**
   * @description Set the Akamai base URL for agent/AI routes.
   * @param {string} url The Akamai base URL.
   * @param {object} [options] Optional configuration
   * @param {function} [options.headerBuilder] Function returning Akamai headers.
   *   Called at request time — can read live app state (e.g., auth store).
   * @public
   */
  setAkamaiBaseUrl(url, options = {}) {
    this.dispatch.setAkamaiBaseUrl(url, options);
  }
}

module.exports = API;
