import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

/**
 * @class Organization charts, their groups and members (admin: the session needs the organization's BPM permission)
 */
class AdminOrgChart {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.query, Joi.object(), 'Filter by fields (e.g. { status: 4 })');
      Joi.assert(params.sort, Joi.object(), 'Sort (default { name: 1 })');
      Joi.assert(params.project, Joi.object(), 'Fields to return');
      Joi.assert(params.page, Joi.number(), 'Page (default 0)');
      Joi.assert(params.perPage, Joi.number(), 'Items per page (default 200)');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId } = params;
      const retData = await self.find({ orgId, query: { status: self.status.PUBLISHED } }, session);
      const items = _.isArray(retData) ? retData : _.get(retData, 'items', _.get(retData, 'docs', []));
      return _.find(items, (c) => c && c.status === self.status.PUBLISHED) || null;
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.name, Joi.string().required(), 'Name');
      Joi.assert(params.description, Joi.string().required(), 'Description');
      Joi.assert(params.chart, Joi.object(), 'The chart (as the admin page saves it)');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, name, description, chart } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart`, _.omitBy({ name, description, chart }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.name, Joi.string().required(), 'Name');
      Joi.assert(params.description, Joi.string(), 'Description');
      Joi.assert(params.chart, Joi.object(), 'The chart');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, id, name, description, chart } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}`, _.omitBy({ name, description, chart }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id to copy');
      Joi.assert(params.name, Joi.string().required(), 'Name of the new chart');
      Joi.assert(params.description, Joi.string().required(), 'Description');
      Joi.assert(params.chart, Joi.object(), 'The chart');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, id, name, description, chart } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/save-as`, _.omitBy({ name, description, chart }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.status, Joi.number().min(1).max(5).required(), 'Status');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.actions, Joi.array().required(), 'Actions');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.groups, Joi.array().required(), 'Groups with their roles');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id (the chart node id)');
      Joi.assert(params.page, Joi.number(), 'Page');
      Joi.assert(params.perPage, Joi.number(), 'Items per page');
      Joi.assert(params.search, Joi.string().allow(''), 'Search text');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.userId, Joi.string().required(), 'User id');
      Joi.assert(params.order, Joi.number(), 'Order');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, id, groupId, userId, order } = params;
      const apiCall = self._client.post(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/members`, _.omitBy({ userId, order }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.userId, Joi.string().required(), 'User id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.userId, Joi.string().required(), 'User id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.id, Joi.string().required(), 'Chart id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.userIds, Joi.array().items(Joi.string()).required(), 'User ids in the new order');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, id, groupId, userIds } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/orgchart/${id}/groups/${groupId}/members/order`, { userIds }, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

export default AdminOrgChart;
