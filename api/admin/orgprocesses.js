import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

/**
 * @class Process definitions (org processes) of an organization (admin: the session needs the organization's BPM permission)
 */
class AdminOrgProcesses {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.query, Joi.object(), 'Filter by fields (e.g. { name })');
      Joi.assert(params.sort, Joi.object(), 'Sort (default { name: 1 })');
      Joi.assert(params.project, Joi.object(), 'Fields to return (e.g. { name: 1, description: 1 }; the definitions are large)');
      Joi.assert(params.page, Joi.number(), 'Page (default 0)');
      Joi.assert(params.perPage, Joi.number(), 'Items per page (default 200)');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.name, Joi.string().required(), 'Name');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, name } = params;
      const retData = await self.find({ orgId, query: { name } }, session);
      const items = _.isArray(retData) ? retData : _.get(retData, 'items', _.get(retData, 'docs', []));
      return _.find(items, (p) => p && p.name === name) || null;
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Org process id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.name, Joi.string().required(), 'Name');
      Joi.assert(params.description, Joi.string().allow(''), 'Description');
      Joi.assert(params.extraInfo, Joi.object(), 'Extra information');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, name, description, extraInfo } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/processes`, _.omitBy({ name, description, extraInfo }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Org process id');
      Joi.assert(params.data, Joi.object().required(), 'Fields to update');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Org process id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.ids, Joi.array().items(Joi.string()).required(), 'Ids');
      Joi.assert(params.validating, Joi.boolean().required(), 'Only the validation runs');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Org process id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId } = params;
      const apiCall = self._client.get(`/admin/organizations/${orgId}/processes/lists`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

export default AdminOrgProcesses;
