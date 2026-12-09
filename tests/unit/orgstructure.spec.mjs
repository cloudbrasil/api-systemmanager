/*
 * api.admin.orgchart, api.admin.groups and api.admin.orgprocesses: each method's route, verb, body and auth header.
 * No server: the HTTP client is replaced by a recorder (same harness as integration.spec.mjs).
 */
import { expect } from 'chai';
import API from '../../index.js';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.e30.sig';
const ORG = '6b193f16c9a5a9b6ea64051e';
const base = `/admin/organizations/${ORG}`;

function recorder (api, answers = {}) {
  const client = api.dispatch.getClient();
  const calls = [];
  for (const method of ['get', 'post', 'put', 'delete']) {
    client[method] = async (url, a, b) => {
      const hasBody = method === 'post' || method === 'put';
      const call = { method, url, body: hasBody ? a : (a && a.data), config: hasBody ? b : a };
      calls.push(call);
      const answer = answers[`${method} ${url.split('?')[0]}`];
      return typeof answer === 'function' ? answer(call) : (answer || { status: 200, data: { ok: true } });
    };
  }
  return calls;
}
const auth = (c) => expect(c.config.headers.Authorization).to.equal(JWT);
const errOf = async (p) => { try { await p; } catch (e) { return e; } return null; };

describe('1.4.0 organization structure', function () {
  let api;
  beforeEach(function () { api = new API({ uri: 'https://example.test' }); });

  describe('admin.orgchart', function () {
    it('status matches the Site enum', function () {
      expect(api.admin.orgchart.status).to.deep.equal({ CREATED: 1, IN_REVIEW: 2, APPROVED: 3, PUBLISHED: 4, UNPUBLISHED: 5 });
    });

    it('find posts filters at the top level with sort and paging', async function () {
      const calls = recorder(api);
      await api.admin.orgchart.find({ orgId: ORG, query: { status: 4 }, project: { name: 1 }, page: 1, perPage: 10 }, JWT);
      expect(calls[0].method).to.equal('post');
      expect(calls[0].url).to.equal(`${base}/orgchart?page=1&perPage=10`);
      expect(calls[0].body).to.deep.equal({ status: 4, sort: { name: 1 }, $project: { name: 1 } });
      auth(calls[0]);
    });

    it('findPublished returns the published chart or null', async function () {
      recorder(api, { [`post ${base}/orgchart`]: { status: 200, data: { items: [{ _id: 'c1', status: 1 }, { _id: 'c2', status: 4 }] } } });
      expect((await api.admin.orgchart.findPublished({ orgId: ORG }, JWT))._id).to.equal('c2');
      recorder(api, { [`post ${base}/orgchart`]: { status: 200, data: [] } });
      expect(await api.admin.orgchart.findPublished({ orgId: ORG }, JWT)).to.equal(null);
    });

    it('chart CRUD, status, sync and tasks use their routes', async function () {
      const calls = recorder(api);
      const o = api.admin.orgchart;
      await o.findById({ orgId: ORG, id: 'c1' }, JWT);
      await o.create({ orgId: ORG, name: 'N', description: 'D' }, JWT);
      await o.update({ orgId: ORG, id: 'c1', name: 'N', chart: { flat: [] } }, JWT);
      await o.saveAs({ orgId: ORG, id: 'c1', name: 'N2', description: 'D2' }, JWT);
      await o.setStatus({ orgId: ORG, id: 'c1', status: 4 }, JWT);
      await o.syncUsers({ orgId: ORG, id: 'c1' }, JWT);
      await o.updateTasks({ orgId: ORG, id: 'c1', actions: [] }, JWT);
      await o.remove({ orgId: ORG, id: 'c1' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get ${base}/orgchart/c1`, `put ${base}/orgchart`, `put ${base}/orgchart/c1`, `put ${base}/orgchart/c1/save-as`,
        `put ${base}/orgchart/c1/status`, `put ${base}/orgchart/c1/sync`, `put ${base}/orgchart/c1/updatetasks`, `delete ${base}/orgchart/c1`,
      ]);
      expect(calls[1].body).to.deep.equal({ name: 'N', description: 'D' });
      expect(calls[2].body).to.deep.equal({ name: 'N', chart: { flat: [] } });
      expect(calls[4].body).to.deep.equal({ status: 4 });
      expect(calls[6].body).to.deep.equal({ actions: [] });
      calls.forEach(auth);
    });

    it('setStatus refuses an unknown status before any call', async function () {
      const calls = recorder(api);
      expect(await errOf(api.admin.orgchart.setStatus({ orgId: ORG, id: 'c1', status: 9 }, JWT))).to.be.an('error');
      expect(calls).to.have.length(0);
    });

    it('groups, roles and members use their routes', async function () {
      const calls = recorder(api);
      const o = api.admin.orgchart;
      await o.getGroups({ orgId: ORG }, JWT);
      await o.getGroupsAndRoles({ orgId: ORG }, JWT);
      await o.saveGroupsAndRoles({ orgId: ORG, groups: [{ id: 'g' }] }, JWT);
      await o.getMembers({ orgId: ORG, id: 'c1', groupId: 'g1', page: 0, perPage: 50, search: 'ana maria' }, JWT);
      await o.getMembers({ orgId: ORG, id: 'c1', groupId: 'g1' }, JWT);
      await o.addMember({ orgId: ORG, id: 'c1', groupId: 'g1', userId: 'u1' }, JWT);
      await o.setBoss({ orgId: ORG, id: 'c1', groupId: 'g1', userId: 'u1' }, JWT);
      await o.reorderMembers({ orgId: ORG, id: 'c1', groupId: 'g1', userIds: ['u2', 'u1'] }, JWT);
      await o.removeMember({ orgId: ORG, id: 'c1', groupId: 'g1', userId: 'u1' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get ${base}/orgchart/groups`, `get ${base}/orgchart/groups/roles`, `put ${base}/orgchart/groups/roles`,
        `get ${base}/orgchart/c1/groups/g1/members?page=0&perPage=50&search=ana%20maria`, `get ${base}/orgchart/c1/groups/g1/members`,
        `post ${base}/orgchart/c1/groups/g1/members`, `put ${base}/orgchart/c1/groups/g1/boss`,
        `put ${base}/orgchart/c1/groups/g1/members/order`, `delete ${base}/orgchart/c1/groups/g1/members/u1`,
      ]);
      expect(calls[5].body).to.deep.equal({ userId: 'u1' });
      expect(calls[7].body).to.deep.equal({ userIds: ['u2', 'u1'] });
      calls.forEach(auth);
    });

    it('a Site error is thrown, not returned', async function () {
      recorder(api, { [`get ${base}/orgchart/c1`]: { status: 500, message: 'boom' } });
      expect(await errOf(api.admin.orgchart.findById({ orgId: ORG, id: 'c1' }, JWT))).to.be.an('error');
    });
  });

  describe('admin.groups', function () {
    it('list, create, update, remove and associations use their routes', async function () {
      const calls = recorder(api);
      const g = api.admin.groups;
      await g.find({ orgId: ORG }, JWT);
      await g.dropdown({ orgId: ORG }, JWT);
      await g.create({ orgId: ORG, name: 'Suporte' }, JWT);
      await g.update({ orgId: ORG, groupId: 'g1', data: { status: 'INACTIVE' } }, JWT);
      await g.addAssociation({ orgId: ORG, groupId: 'g1', associatedOrgId: 'o2', permissions: ['view'] }, JWT);
      await g.removeAssociation({ orgId: ORG, groupId: 'g1', associatedOrgId: 'o2' }, JWT);
      await g.remove({ orgId: ORG, groupId: 'g1' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get ${base}/groups`, `get ${base}/groups/dropdown`, `put ${base}/groups`, `put ${base}/groups/g1`,
        `put ${base}/groups/g1/associations`, `delete ${base}/groups/g1/associations`, `delete ${base}/groups/g1`,
      ]);
      expect(calls[2].body).to.deep.equal({ name: 'Suporte' });
      expect(calls[3].body).to.deep.equal({ status: 'INACTIVE' });
      expect(calls[4].body).to.deep.equal({ associatedOrgId: 'o2', permissions: ['view'] });
      expect(calls[5].body).to.deep.equal({ associatedOrgId: 'o2' });
      calls.forEach(auth);
    });

    it('create refuses an unknown status before any call', async function () {
      const calls = recorder(api);
      expect(await errOf(api.admin.groups.create({ orgId: ORG, name: 'X', status: 'GONE' }, JWT))).to.be.an('error');
      expect(calls).to.have.length(0);
    });
  });

  describe('admin.orgprocesses', function () {
    it('find posts filters at the top level; findByName matches exactly', async function () {
      const calls = recorder(api, { [`post ${base}/processes`]: { status: 200, data: { items: [{ _id: 'p1', name: 'Atendimento 2' }, { _id: 'p2', name: 'Atendimento' }] } } });
      expect((await api.admin.orgprocesses.findByName({ orgId: ORG, name: 'Atendimento' }, JWT))._id).to.equal('p2');
      expect(calls[0].url).to.equal(`${base}/processes?page=0&perPage=200`);
      expect(calls[0].body).to.deep.equal({ name: 'Atendimento', sort: { name: 1 } });
      auth(calls[0]);
    });

    it('CRUD, removeSelected, validate and lists use their routes', async function () {
      const calls = recorder(api);
      const p = api.admin.orgprocesses;
      await p.findById({ orgId: ORG, id: 'p1' }, JWT);
      await p.create({ orgId: ORG, name: 'Atendimento', description: '' }, JWT);
      await p.update({ orgId: ORG, id: 'p1', data: { description: 'x' } }, JWT);
      await p.removeSelected({ orgId: ORG, ids: ['i1'], validating: false }, JWT);
      await p.validate({ orgId: ORG, id: 'p1' }, JWT);
      await p.lists({ orgId: ORG }, JWT);
      await p.remove({ orgId: ORG, id: 'p1' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get ${base}/processes/p1`, `put ${base}/processes`, `put ${base}/processes/p1`, `post ${base}/processes/remove`,
        `post /admin/organizations/processes/p1/validate`, `get ${base}/processes/lists`, `delete ${base}/processes/p1`,
      ]);
      expect(calls[1].body).to.deep.equal({ name: 'Atendimento', description: '' });
      expect(calls[3].body).to.deep.equal({ ids: ['i1'], validating: false });
      calls.forEach(auth);
    });
  });

  describe('lists', function () {
    it('admin.list names and findByName, user.organization.getList use their routes', async function () {
      const calls = recorder(api);
      await api.admin.list.names({ orgId: ORG }, JWT);
      await api.admin.list.findByName({ orgId: ORG, name: 'Categorias de suporte' }, JWT);
      await api.user.organization.getList(ORG, 'l1', JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get ${base}/orgtags/list`, `get ${base}/orgtags/list/Categorias%20de%20suporte`, `get /organizations/${ORG}/lists/l1`,
      ]);
      calls.forEach(auth);
    });
  });

  describe('document search and content', function () {
    it('searchDocuments sends ix, is and dt objects as JSON and keeps strings as they are', async function () {
      const calls = recorder(api);
      const ix = { ix: [['source_id', 'sup-d1-article-1', '=', 'string']] };
      await api.user.document.searchDocuments({ orgId: ORG, query: { ain: 'MyMynd Suporte', din: 'Suporte · Ticket', ix, dt: { oper: '>=', value: '01/12/2026' }, p: 1, np: 1, skip: undefined } }, JWT);
      await api.user.document.searchDocuments({ orgId: ORG, query: { ai: 'a1', ix: JSON.stringify(ix) } }, JWT);
      const q1 = new URLSearchParams(calls[0].url.split('?')[1]);
      expect(JSON.parse(q1.get('ix'))).to.deep.equal(ix);
      expect(JSON.parse(q1.get('dt'))).to.deep.equal({ oper: '>=', value: '01/12/2026' });
      expect(q1.get('din')).to.equal('Suporte · Ticket');
      expect(q1.get('p')).to.equal('1');
      expect(q1.has('skip')).to.equal(false);
      expect(JSON.parse(new URLSearchParams(calls[1].url.split('?')[1]).get('ix'))).to.deep.equal(ix);
      calls.forEach(auth);
    });

    it('searchDocumentsFacets sends the same encoding', async function () {
      const calls = recorder(api);
      await api.user.document.searchDocumentsFacets({ orgId: ORG, query: { din: 'Suporte · Ticket', ff: 'kind,status', ix: { ix: [['desk_id', 'd1', '=', 'string']] } } }, JWT);
      expect(calls[0].url.startsWith(`/organizations/${ORG}/documents/search/facets?`)).to.equal(true);
      expect(JSON.parse(new URLSearchParams(calls[0].url.split('?')[1]).get('ix')).ix[0][0]).to.equal('desk_id');
    });

    it('getContent reads the content route and returns the content; a failure is thrown', async function () {
      const calls = recorder(api, { [`get /organizations/${ORG}/documents/d1/content`]: { status: 200, data: { success: true, content: { text: 'x' } } } });
      expect(await api.user.document.getContent({ orgId: ORG, id: 'd1' }, JWT)).to.deep.equal({ text: 'x' });
      auth(calls[0]);
      recorder(api, { [`get /organizations/${ORG}/documents/d1/content`]: { status: 200, data: { success: false, error: { message: 'no' } } } });
      expect(await errOf(api.user.document.getContent({ orgId: ORG, id: 'd1' }, JWT))).to.be.an('error');
    });
  });
});
