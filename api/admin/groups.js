import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

/**
 * @class Groups of an organization (admin: the session needs the organization's BPM permission)
 */
class AdminGroups {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.name, Joi.string().max(255).required(), 'Name');
      Joi.assert(params.description, Joi.string().allow('').max(1000), 'Description');
      Joi.assert(params.status, Joi.string().valid('ACTIVE', 'INACTIVE', 'ARCHIVED'), 'Status (default ACTIVE)');
      Joi.assert(params.crossOrgEnabled, Joi.boolean(), 'Cross-organization access');
      Joi.assert(params.associatedOrgs, Joi.array(), 'Associated organizations');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, name, description, status, crossOrgEnabled, associatedOrgs } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/groups`, _.omitBy({ name, description, status, crossOrgEnabled, associatedOrgs }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.data, Joi.object().required(), 'Fields to update');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.associatedOrgId, Joi.string().required(), 'Organization to associate');
      Joi.assert(params.associatedOrgName, Joi.string(), 'Its name');
      Joi.assert(params.permissions, Joi.array().items(Joi.string().valid('view', 'use', 'manage')), 'Permissions (default [view])');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, groupId, associatedOrgId, associatedOrgName, permissions } = params;
      const apiCall = self._client.put(`/admin/organizations/${orgId}/groups/${groupId}/associations`, _.omitBy({ associatedOrgId, associatedOrgName, permissions }, _.isUndefined), self._setHeader(session));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.groupId, Joi.string().required(), 'Group id');
      Joi.assert(params.associatedOrgId, Joi.string().required(), 'Organization to remove');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      const { orgId, groupId, associatedOrgId } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/groups/${groupId}/associations`, { ...self._setHeader(session), data: { associatedOrgId } });
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

export default AdminGroups;
