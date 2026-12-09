import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';

class AdminDocTypes {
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
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.id, Joi.string().required());
        Joi.assert(params.orgId, Joi.string().required());
        Joi.assert(session, Joi.string().required());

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
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.orgId, Joi.string().required());
        Joi.assert(session, Joi.string().required());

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
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.orgId, Joi.string().required());
        Joi.assert(params.name, Joi.string().required());
        Joi.assert(session, Joi.string().required());

        const retData = await self.find({ orgId: params.orgId, query: { name: params.name } }, session);
        if (retData instanceof Error) throw retData;
        const items = _.isArray(retData) ? retData : _.get(retData, 'items', _.get(retData, 'docs', []));
        return _.find(items, (d) => d && d.name === params.name) || null;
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
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.orgId, Joi.string().required());
        Joi.assert(params.name, Joi.string().required());
        Joi.assert(params.description, Joi.string().required());
        Joi.assert(params.extraInfo, Joi.object());
        Joi.assert(params.data, Joi.object());
        Joi.assert(session, Joi.string().required());

        const { orgId, name, description, extraInfo, data } = params;
        const payload = { name, description };
        if (extraInfo) payload.extraInfo = extraInfo;
        const apiCall = self._client.put(`/admin/organizations/${orgId}/orgdoctypes`, payload, self._setHeader(session));
        const docType = self._returnData(await apiCall);
        if (docType instanceof Error) throw docType;
        if (data && !_.isEmpty(data) && docType && docType._id) {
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
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.orgId, Joi.string().required());
        Joi.assert(params.id, Joi.string().required());
        Joi.assert(params.data, Joi.object().required());
        Joi.assert(session, Joi.string().required());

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
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.orgId, Joi.string().required());
        Joi.assert(params.id, Joi.string().required());
        Joi.assert(session, Joi.string().required());

        const { orgId, id } = params;
        const apiCall = self._client.delete(`/admin/organizations/${orgId}/orgdoctypes/${id}`, self._setHeader(session));
        return self._returnData(await apiCall);
    }
}

export default AdminDocTypes;
