import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

/**
 * @class Document areas of an organization (admin: the session needs the organization's ECM permission)
 */
class AdminDocAreas {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.name, Joi.string().required(), 'Area name');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const retData = await self.find({ orgId: params.orgId, query: { name: params.name } }, session);
      const items = _.isArray(retData) ? retData : _.get(retData, 'items', _.get(retData, 'docs', []));
      return _.find(items, (a) => a && a.name === params.name) || null;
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Area id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.name, Joi.string().required(), 'Name');
      Joi.assert(params.description, Joi.string().required(), 'Description');
      Joi.assert(params.size, Joi.number().min(50), 'Size in MB');
      Joi.assert(params.status, Joi.number().min(1).max(7), 'Status');
      Joi.assert(params.enforceAccess, Joi.boolean(), 'Enforce access');
      Joi.assert(params.associatedDocTypes, Joi.array().items(Joi.string()), 'Document type ids');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, name, description, size = 50, status = self.status.CREATED, enforceAccess, associatedDocTypes } = params;
      const payload = { name, description, size, status };
      if (!_.isUndefined(enforceAccess)) payload.enforceAccess = enforceAccess;

      const apiCall = self._client.put(`/admin/organizations/${orgId}/docareas`, payload, self._setHeader(session));
      const area = self._returnData(await apiCall);
      if (_.isArray(associatedDocTypes) && associatedDocTypes.length && area && area._id) {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Area id');
      Joi.assert(params.data, Joi.object().required(), 'Fields to update');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Area id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Area id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/docareas/${id}/clean`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

export default AdminDocAreas;
