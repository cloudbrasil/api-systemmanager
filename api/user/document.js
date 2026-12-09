import _ from 'lodash';
import Boom from '@hapi/boom';
import Joi from 'joi';
import Moment from 'moment';

const Random = {
  S4: function () {
    return (((1 + Math.random()) * 0x10000) | 0).toString(16).substring(1);
  },
  guid: function (separator) {
    var separator = (_.isUndefined(separator) ? "" : separator);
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
      const document = _.get(params, 'document', '');
      const urlType = _.isEmpty(document) ? '' : _.get(params, 'urlType', 'S3');
      const addType = _.isEmpty(document) ? '' : _.get(params, 'addType', 'S3_SIGNED');
      return {
        orgname: _.get(params, 'orgname'),
        areaId: _.get(params, 'areaId'),
        docId: _.get(params, 'docId', Random.code()),
        documentDate: _.get(params, 'documentDate', Moment().format()),
        document,
        type: _.get(params, 'type'),
        name: _.get(params, 'name'),
        content: _.get(params, 'content', ''),
        description: _.get(params, 'description', ''),
        category: _.get(params, 'category', ''),
        tags: _.get(params, 'tags', []),
        docTypeId: _.get(params, 'docTypeId'),
        hasPhisicalStorage: _.get(params, 'hasPhisicalStorage', false),
        boxId: _.get(params, 'boxId', ''),
        storageStatus: _.get(params, 'storageStatus', ''),
        ocrDocumentBackend: _.get(params, 'ocrDocumentBackend', false),
        bytes: _.get(params, 'bytes'),
        docAreaPermission: _.get(params, 'docAreaPermission', {}),
        docTypeFields: _.get(params, 'docTypeFields', []), // {"extraId": userId},
        docTypeFieldsData: _.get(params, 'docTypeFieldsData', {}), // {"extraId": userId},
        signedUrl: _.get(params, 'signedUrl', ''),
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
      Joi.assert(params, Joi.object().required().error(new Error('params is required')));
      Joi.assert(params.orgId, Joi.string().required().error(new Error('orgId is required')));
      Joi.assert(params.areaId, Joi.string().required().error(new Error('areaId is required')));
      Joi.assert(params.orgname, Joi.string().required().error(new Error('orgname is required')));
      Joi.assert(params.docTypeId, Joi.string().required().error(new Error('docTypeId is required')));
      Joi.assert(session, Joi.string().required().error(new Error('session is required')));

      // Get fields required, and set data default to create document
      const payloadToSend = self._formatDocument(params);

      Joi.assert(payloadToSend.documentDate, Joi.string().allow('').error(new Error('documentData is required after formatting payload')));
      Joi.assert(payloadToSend.content, Joi.string().allow('').error(new Error('content is required after formatting payload')));
      Joi.assert(payloadToSend.description, Joi.string().allow('').error(new Error('description is required after formatting payload')));
      Joi.assert(payloadToSend.category, Joi.string().allow('').error(new Error('catetory is required after formatting payload')));
      Joi.assert(payloadToSend.tags, Joi.array().error(new Error('tags is required after formatting payload')));
      Joi.assert(payloadToSend.hasPhisicalStorage, Joi.boolean().error(new Error('hasPhisicalStorage is required after formatting payload')));
      Joi.assert(payloadToSend.boxId, Joi.string().allow('').error(new Error('boxId is required after formatting payload')));
      Joi.assert(payloadToSend.storageStatus, Joi.string().allow('').error(new Error('storageStatus is required after formatting payload')));
      Joi.assert(payloadToSend.ocrDocumentBackend, Joi.boolean().error(new Error('ocrDocumentBackend is required after formatting payload')));
      Joi.assert(payloadToSend.docAreaPermission, Joi.object().allow({}).error(new Error('docAreaPermission is required after formatting payload')));
      Joi.assert(payloadToSend.docTypeFieldsData, Joi.object().allow({}).error(new Error('docTypeFieldsData is required after formatting payload')));
      Joi.assert(payloadToSend.urlType, Joi.string().allow('').error(new Error('urlType is required after formatting payload')));
      Joi.assert(payloadToSend.addType, Joi.string().allow('').error(new Error('addType is required after formatting payload')));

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
      Joi.assert(params, Joi.object().required().error(new Error('params is required')));
      Joi.assert(params.orgId, Joi.string().required().error(new Error('orgId is required')));
      Joi.assert(params.userId, Joi.string().required().error(new Error('userId is required')));
      Joi.assert(params.docAreaName, Joi.string().required().error(new Error('docAreaName is required')));
      Joi.assert(params.docTypeName, Joi.string().required().error(new Error('docTypeName is required')));
      Joi.assert(params.docs, Joi.array().required().error(new Error('docs is required')));
      Joi.assert(session, Joi.string().required().error(new Error('session is required')));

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
      Joi.assert(params._id, Joi.string().required().error(new Error('_id is required')));
      Joi.assert(params, Joi.object().required().error(new Error('params is required')));
      Joi.assert(session, Joi.string().required().error(new Error('session is required')));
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
      Joi.assert(ids, Joi.array().required().error(new Error('ids is required')));
      Joi.assert(params, Joi.object().required().error(new Error('params is required')));
      Joi.assert(params.orgId, Joi.string().required().error(new Error('orgId is required')));
      Joi.assert(params.areaId, Joi.string().required().error(new Error('areaId is required')));
      Joi.assert(session, Joi.string().required().error(new Error('session is required')));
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
      Joi.assert(params, Joi.object().required().error(new Error('params is required')));
      Joi.assert(params.id, Joi.string().required().error(new Error('id is required')));
      Joi.assert(params.orgId, Joi.string().required().error(new Error('orgId is required')));
      Joi.assert(session, Joi.string().required().error(new Error('session is required')));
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.index, Joi.string().required());
      Joi.assert(params.txtToSearch, Joi.string().allow(null));
      Joi.assert(params.compare, Joi.string().allow(null));
      Joi.assert(params.docId, Joi.string().required());
      Joi.assert(params.docAreaId, Joi.string().required());
      Joi.assert(params.tag, Joi.string().required());
      Joi.assert(params.projection, Joi.string());
      Joi.assert(params.orgId, Joi.string().required());
      Joi.assert(params.sort, Joi.string());

      if (_.hasIn(params, 'pagination')) {
        Joi.assert(params.pagination, Joi.object());
        Joi.assert(params.pagination.page, Joi.number());
        Joi.assert(params.pagination.perPage, Joi.number());
      }

      Joi.assert(session, Joi.string().required());

      const orgId = _.get(params, 'orgId');
      const index = _.get(params, 'index');
      const txtToSearch = _.get(params, 'txtToSearch', null);
      const compare = _.get(params, 'compare', '*');
      const tag = _.get(params, 'tag');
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
      defaultSearch.p = _.get(params, 'pagination.perPage', 100);
      defaultSearch.i = _.get(params, 'pagination.page', 1);
      defaultSearch.s = _.get(params, 'sort', 'Mais+recentes');
      defaultSearch.ai = _.get(params, 'docAreaId');
      defaultSearch.di = _.get(params, 'docId');
      defaultSearch.pj = `_id,${_.get(params, 'projection', '')}`;

      if (!_.isNull(txtToSearch)) {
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.docId, Joi.string().required());
      Joi.assert(params.orgId, Joi.string().required());
      Joi.assert(session, Joi.string().required());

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.documents, Joi.array().required());
      Joi.assert(params.orgId, Joi.string().required());
      Joi.assert(session, Joi.string().required());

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.methodType, Joi.string().required());
      Joi.assert(params.orgId, Joi.string().required());
      Joi.assert(session, Joi.string().required());

      const {methodType} = params;

      if (MULTIPART_TYPES.includes(methodType)) {
        return await self._signedUrlMultipart(params, session);
      }

      if (methodType === 'put') {
        Joi.assert(params, Joi.object().required());
        Joi.assert(params.docId, Joi.string().required());
        Joi.assert(params.docAreaId, Joi.string().required());
        Joi.assert(params.fileName, Joi.string().required());
        Joi.assert(params.type, Joi.string().required());
      } else {
        Joi.assert(params.document, Joi.string().required());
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
      Joi.assert(params.docId, Joi.string().required());
      Joi.assert(params.docAreaId, Joi.string().required());
      Joi.assert(params.fileName, Joi.string().required());
      Joi.assert(params.type, Joi.string().required());
      doc = {name: params.fileName, type: params.type, areaId: params.docAreaId};
    } else {
      Joi.assert(params.uploadId, Joi.string().required());
      Joi.assert(params.s3Key, Joi.string().required());
      doc = {filename: params.s3Key, uploadId: params.uploadId};
      if (methodType === 'multipart_part') {
        Joi.assert(params.partNumber, Joi.number().integer().min(1).max(10000).required());
        doc.partNumber = params.partNumber;
      } else if (methodType === 'multipart_complete') {
        Joi.assert(params.parts, Joi.array().min(1).items(Joi.object({
          PartNumber: Joi.number().integer().min(1).max(10000).required(),
          ETag: Joi.string().required()
        }).unknown(true)).required());
        doc.parts = params.parts.map(({PartNumber, ETag}) => ({PartNumber, ETag}));
      }
    }

    const apiCall = self._client
      .post(`/organizations/${orgId}/documents/getDocumentSignedUrl/${methodType}`, {docs: [doc]}, self._setHeader(session));
    const data = self._returnData(await apiCall);
    const answer = _.get(data, 'docs[0]');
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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.docs, Joi.array().required());
      Joi.assert(params.orgId, Joi.string().required());
      Joi.assert(session, Joi.string().required());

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
    Joi.assert(params, Joi.object().required());
    Joi.assert(params.content, Joi.required());
    Joi.assert(params.signedUrl, Joi.string().required());
    Joi.assert(params.type, Joi.string().required());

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
    Joi.assert(params, Joi.object().required());
    Joi.assert(params.data, Joi.required());
    Joi.assert(params.areaId, Joi.string().required());
    Joi.assert(params.orgId, Joi.string().required());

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
    Joi.assert(params, Joi.object().required().label('params'));
    Joi.assert(params.orgId, Joi.string().required().label('orgId'));
    Joi.assert(params.docTypeId, Joi.string().required().label('docTypeId'));
    Joi.assert(params.docs, Joi.array().required().label('docs'));
    Joi.assert(session, Joi.string().required().label('session'));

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
      Joi.assert(params, Joi.object().required(), 'Params to search the documents');
      Joi.assert(params.query, Joi.object().required(), 'The query for the search documents');
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
      Joi.assert(session, Joi.string().required(), 'Session token JWT');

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
      Joi.assert(params, Joi.object().required());
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
      Joi.assert(params.id, Joi.string().required(), 'Document id');
      Joi.assert(session, Joi.string().required(), 'Session token JWT');

      const { orgId, id } = params;
      const apiCall = self._client.get(`/organizations/${orgId}/documents/${id}/content`, self._setHeader(session));
      const retData = self._returnData(await apiCall);
      if (retData && retData.success === false) throw new Error(_.get(retData, 'error.message', 'content not read'));
      return _.get(retData, 'content', {});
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
      Joi.assert(params, Joi.object().required(), 'Params of the document counts');
      Joi.assert(params.query, Joi.object().required(), 'The query of the document counts');
      Joi.assert(params.query.ff, Joi.string().required(), 'The fields to count by (ff)');
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
      Joi.assert(session, Joi.string().required(), 'Session token JWT');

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
      Joi.assert(params, Joi.object().required(), 'Params to export excel for all pages');
      Joi.assert(params.query, Joi.object().required(), 'The query for the export excel for all pages');
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
      Joi.assert(session, Joi.string().required(), 'Session token JWT');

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
        Joi.assert(params, Joi.object().required(), 'Params to export Wms Excel for all pages');
        Joi.assert(params.query, Joi.object().required(), 'The query for the export Wms Excel for all pages');
        Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
        Joi.assert(session, Joi.string().required(), 'Session token JWT');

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

    Joi.assert(params, Joi.object().required(), 'Params to perform download complete for all pages');
    Joi.assert(params.data, Joi.object().required(), 'The data for the perform download complete for all pages');
    Joi.assert(params.query, Joi.object().required(), 'The query for the perform download complete for all pages');
    Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
    Joi.assert(session, Joi.string().required(), 'Session token JWT');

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
      Joi.assert(params, Joi.object().required(), 'Params to search the documents');
      Joi.assert(params.query, Joi.object().required(), 'The query for the search documents');
      Joi.assert(params.orgId, Joi.string().required(), 'Organization id (_id database)');
      Joi.assert(session, Joi.string().required(), 'Session token JWT');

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

export default Documents;
