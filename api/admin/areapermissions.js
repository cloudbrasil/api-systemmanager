import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

/**
 * @class Access rows of a document area: who (a user or a group) may do what (a, c, r, u, d, download, link, process, attach) on which document type
 */
class AdminAreaPermissions {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.areaId, Joi.string().required(), 'Area id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.areaId, Joi.string().required(), 'Area id');
      Joi.assert(params.id, Joi.string().required(), 'Access row id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      // The Site's GET .../areapermissions/{id} reads the id from the document areas, not from the access rows
      // (admin controller internals.areapermissions.get calls Domains.docareas().get), so it never finds a row:
      // the row is taken from the area's list instead.
      const { orgId, areaId, id } = params;
      const retData = await self.find({ orgId, areaId }, session);
      const items = _.isArray(retData) ? retData : _.get(retData, 'items', _.get(retData, 'docs', []));
      return _.find(items, (r) => r && String(r._id) === String(id)) || null;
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.areaId, Joi.string().required(), 'Area id');
      Joi.assert(params.userId, Joi.string(), 'User id');
      Joi.assert(params.groupId, Joi.string(), 'Group id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');
      if (!params.userId === !params.groupId) throw Boom.badRequest('Give exactly one of userId or groupId');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.areaId, Joi.string().required(), 'Area id');
      Joi.assert(params.id, Joi.string().required(), 'Access row id');
      Joi.assert(params.data, Joi.object().required(), 'Fields to update');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.areaId, Joi.string().required(), 'Area id');
      Joi.assert(params.orders, Joi.array().required(), 'The new order');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id');
      Joi.assert(params.areaId, Joi.string().required(), 'Area id');
      Joi.assert(params.id, Joi.string().required(), 'Access row id');
      Joi.assert(session, Joi.string().required(), 'Session, token JWT');

      const { orgId, areaId, id } = params;
      const apiCall = self._client.delete(`/admin/organizations/${orgId}/docareas/${areaId}/areapermissions/${id}`, self._setHeader(session));
      return self._returnData(await apiCall);
    } catch (ex) {
      throw ex;
    }
  }
}

export default AdminAreaPermissions;
