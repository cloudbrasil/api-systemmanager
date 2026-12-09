/*
 * The integration surface (1.4.0): session renewal and validation, logout of every session, document areas,
 * their access rows, document types, the organization's integration keys and connector tokens, and the call of
 * an organization's plugin. No server: the HTTP client is replaced by a recorder, so each test proves the exact
 * route, method, body and headers the Site expects (admin/components/organizations/controllers/organizations.js,
 * routes/ui.js, components/organizations/controllers/connectors.js of the Site).
 */
import { expect } from 'chai';
import API from '../../index.js';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.e30.sig';
const ORG = '6b193f16c9a5a9b6ea64051e';

function recorder (api, answers = {}) {
  const client = api.dispatch.getClient();
  const calls = [];
  for (const method of ['get', 'post', 'put', 'delete']) {
    client[method] = async (url, a, b) => {
      const hasBody = method === 'post' || method === 'put';
      const call = { method, url, body: hasBody ? a : undefined, config: hasBody ? b : a };
      calls.push(call);
      const answer = answers[`${method} ${url.split('?')[0]}`];
      return typeof answer === 'function' ? answer(call) : (answer || { status: 200, data: { ok: true } });
    };
  }
  return calls;
}

describe('1.4.0 integration surface', function () {
  let api;
  beforeEach(function () { api = new API({ uri: 'https://example.test' }); });

  describe('session', function () {
    it('refresh posts the current JWT to /session/refresh and answers the new session', async function () {
      const calls = recorder(api, { 'post /session/refresh': { status: 200, data: { sessionId: 'new.jwt.x', sessionOptions: { ttl: 1 }, user: { _id: 'u' } } } });
      const out = await api.session.refresh(JWT);
      expect(out.sessionId).to.equal('new.jwt.x');
      expect(calls[0]).to.deep.include({ method: 'post', url: '/session/refresh', body: {} });
      expect(calls[0].config.headers.Authorization).to.equal(JWT);
    });

    it('refresh refuses without a session', async function () {
      recorder(api);
      let err; try { await api.session.refresh(); } catch (e) { err = e; }
      expect(err).to.be.an('error');
    });

    it('refresh lets a 401 through (the session is gone: the caller logs in again)', async function () {
      const calls = recorder(api, { 'post /session/refresh': () => { const e = new Error('Request failed with status code 401'); e.response = { status: 401 }; throw e; } });
      let err; try { await api.session.refresh(JWT); } catch (e) { err = e; }
      expect(err.response.status).to.equal(401);
      expect(calls).to.have.length(1);
    });

    it('validate reads who and which organization from the gateway headers', async function () {
      const calls = recorder(api, { 'get /session/validate': { status: 200, data: {}, headers: { 'x-user-id': 'u1', 'x-organization-id': ORG, 'x-country': 'pt-br', 'x-user-role': '2,9' } } });
      const out = await api.session.validate(JWT);
      expect(out).to.deep.equal({ userId: 'u1', orgId: ORG, country: 'pt-br', role: [2, 9] });
      expect(calls[0].url).to.equal('/session/validate');
      expect(calls[0].config.headers.Authorization).to.equal(JWT);
    });

    it('logoutAll calls /logout/sessions and answers true on OK', async function () {
      const calls = recorder(api, { 'get /logout/sessions': { status: 200, data: { response: 'OK' } } });
      expect(await api.login.logoutAll(JWT)).to.equal(true);
      expect(calls[0].url).to.equal('/logout/sessions');
    });
  });

  describe('admin.docareas', function () {
    it('find posts the list query with sort, filter, projection and paging', async function () {
      const calls = recorder(api);
      await api.admin.docareas.find({ orgId: ORG, query: { name: 'A' }, project: { name: 1 }, page: 2, perPage: 10 }, JWT);
      expect(calls[0]).to.deep.include({ method: 'post', url: `/admin/organizations/${ORG}/docareas?page=2&perPage=10` });
      expect(calls[0].body).to.deep.equal({ name: 'A', sort: { name: 1 }, $project: { name: 1 } });
    });

    it('findByName answers the area with that exact name, or null', async function () {
      recorder(api, { [`post /admin/organizations/${ORG}/docareas`]: { status: 200, data: { items: [{ _id: '1', name: 'MyMynd Suporte x' }, { _id: '2', name: 'MyMynd Suporte' }] } } });
      expect((await api.admin.docareas.findByName({ orgId: ORG, name: 'MyMynd Suporte' }, JWT))._id).to.equal('2');
      expect(await api.admin.docareas.findByName({ orgId: ORG, name: 'Nope' }, JWT)).to.equal(null);
    });

    it('create sends the fields the route validates (size 50 and status CREATED by default), then links the document types', async function () {
      const calls = recorder(api, { [`put /admin/organizations/${ORG}/docareas`]: { status: 200, data: { _id: 'a1', name: 'N' } } });
      await api.admin.docareas.create({ orgId: ORG, name: 'N', description: 'D', associatedDocTypes: ['t1', 't2'] }, JWT);
      expect(calls[0]).to.deep.include({ method: 'put', url: `/admin/organizations/${ORG}/docareas` });
      expect(calls[0].body).to.deep.equal({ name: 'N', description: 'D', size: 50, status: 1 });
      expect(calls[1]).to.deep.include({ method: 'put', url: `/admin/organizations/${ORG}/docareas/a1`, body: { associatedDocTypes: ['t1', 't2'] } });
    });

    it('create refuses a size under 50 before any call', async function () {
      const calls = recorder(api);
      let err; try { await api.admin.docareas.create({ orgId: ORG, name: 'N', description: 'D', size: 10 }, JWT); } catch (e) { err = e; }
      expect(err).to.be.an('error');
      expect(calls).to.have.length(0);
    });

    it('findById, update, remove and clean use their routes', async function () {
      const calls = recorder(api);
      await api.admin.docareas.findById({ orgId: ORG, id: 'a1' }, JWT);
      await api.admin.docareas.update({ orgId: ORG, id: 'a1', data: { enforceAccess: true } }, JWT);
      await api.admin.docareas.remove({ orgId: ORG, id: 'a1' }, JWT);
      await api.admin.docareas.clean({ orgId: ORG, id: 'a1' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get /admin/organizations/${ORG}/docareas/a1`,
        `put /admin/organizations/${ORG}/docareas/a1`,
        `delete /admin/organizations/${ORG}/docareas/a1`,
        `delete /admin/organizations/${ORG}/docareas/a1/clean`
      ]);
      expect(calls[1].body).to.deep.equal({ enforceAccess: true });
      for (const c of calls) expect(c.config.headers.Authorization).to.equal(JWT);
    });

    it('a non-200 answer is an error', async function () {
      recorder(api, { [`get /admin/organizations/${ORG}/docareas/a1`]: { status: 500, message: 'boom' } });
      let err; try { await api.admin.docareas.findById({ orgId: ORG, id: 'a1' }, JWT); } catch (e) { err = e; }
      expect(err).to.be.an('error');
    });
  });

  describe('admin.areapermissions', function () {
    it('add takes exactly one of userId or groupId', async function () {
      const calls = recorder(api);
      await api.admin.areapermissions.add({ orgId: ORG, areaId: 'a1', groupId: 'g1' }, JWT);
      expect(calls[0]).to.deep.include({ method: 'put', url: `/admin/organizations/${ORG}/docareas/a1/areapermissions`, body: { groupId: 'g1' } });
      for (const bad of [{}, { userId: 'u', groupId: 'g' }]) {
        let err; try { await api.admin.areapermissions.add({ orgId: ORG, areaId: 'a1', ...bad }, JWT); } catch (e) { err = e; }
        expect(err).to.be.an('error');
      }
      expect(calls).to.have.length(1);
    });

    it('find, findById, update, updateOrders and remove use their routes', async function () {
      const calls = recorder(api);
      await api.admin.areapermissions.find({ orgId: ORG, areaId: 'a1' }, JWT);
      await api.admin.areapermissions.findById({ orgId: ORG, areaId: 'a1', id: 'p1' }, JWT); // through the list (Site GET bug)
      await api.admin.areapermissions.update({ orgId: ORG, areaId: 'a1', id: 'p1', data: { docTypeId: 't1', access: { r: true } } }, JWT);
      await api.admin.areapermissions.updateOrders({ orgId: ORG, areaId: 'a1', orders: [{ _id: 'p1', order: 0 }] }, JWT);
      await api.admin.areapermissions.remove({ orgId: ORG, areaId: 'a1', id: 'p1' }, JWT);
      const base = `/admin/organizations/${ORG}/docareas/a1/areapermissions`;
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `post ${base}?page=0&perPage=200`, `post ${base}?page=0&perPage=200`, `put ${base}/p1`, `put ${base}/orders`, `delete ${base}/p1`
      ]);
      expect(calls[0].body).to.deep.equal({ sort: { order: 1 } });
      expect(calls[2].body).to.deep.equal({ docTypeId: 't1', access: { r: true } });
      expect(calls[3].body).to.deep.equal({ orders: [{ _id: 'p1', order: 0 }] });
    });

    it('findById picks the row from the area list (the Site GET by id reads the wrong collection)', async function () {
      recorder(api, { [`post /admin/organizations/${ORG}/docareas/a1/areapermissions`]: { status: 200, data: { items: [{ _id: 'p0' }, { _id: 'p1', access: { r: true } }] } } });
      expect(await api.admin.areapermissions.findById({ orgId: ORG, areaId: 'a1', id: 'p1' }, JWT)).to.deep.equal({ _id: 'p1', access: { r: true } });
      expect(await api.admin.areapermissions.findById({ orgId: ORG, areaId: 'a1', id: 'zz' }, JWT)).to.equal(null);
    });
  });

  describe('admin.doctypes', function () {
    it('create sends only what the create route validates, then the other fields by update', async function () {
      const calls = recorder(api, { [`put /admin/organizations/${ORG}/orgdoctypes`]: { status: 200, data: { _id: 't1', name: 'Suporte · Artigo' } } });
      const out = await api.admin.doctypes.create({ orgId: ORG, name: 'Suporte · Artigo', description: 'Artigo', data: { aiModel: 'support-ingest', collectNLU: true } }, JWT);
      expect(calls[0].body).to.deep.equal({ name: 'Suporte · Artigo', description: 'Artigo' });
      expect(calls[1]).to.deep.include({ method: 'put', url: `/admin/organizations/${ORG}/orgdoctypes/t1`, body: { aiModel: 'support-ingest', collectNLU: true } });
      expect(out).to.deep.include({ _id: 't1', aiModel: 'support-ingest', collectNLU: true });
    });

    it('create with no extra fields makes one call', async function () {
      const calls = recorder(api, { [`put /admin/organizations/${ORG}/orgdoctypes`]: { status: 200, data: { _id: 't1' } } });
      await api.admin.doctypes.create({ orgId: ORG, name: 'N', description: 'D' }, JWT);
      expect(calls).to.have.length(1);
    });

    it('create throws when the Site refuses (and does not update)', async function () {
      const calls = recorder(api, { [`put /admin/organizations/${ORG}/orgdoctypes`]: { status: 401, message: 'no' } });
      let err; try { await api.admin.doctypes.create({ orgId: ORG, name: 'N', description: 'D', data: { aiModel: 'x' } }, JWT); } catch (e) { err = e; }
      expect(err).to.be.an('error');
      expect(calls).to.have.length(1);
    });

    it('find, findByName, update and remove use their routes', async function () {
      const calls = recorder(api, { [`post /admin/organizations/${ORG}/orgdoctypes`]: { status: 200, data: [{ _id: 't1', name: 'A' }] } });
      expect((await api.admin.doctypes.findByName({ orgId: ORG, name: 'A' }, JWT))._id).to.equal('t1');
      await api.admin.doctypes.update({ orgId: ORG, id: 't1', data: { collectNLU: false } }, JWT);
      await api.admin.doctypes.remove({ orgId: ORG, id: 't1' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `post /admin/organizations/${ORG}/orgdoctypes`, `put /admin/organizations/${ORG}/orgdoctypes/t1`, `delete /admin/organizations/${ORG}/orgdoctypes/t1`
      ]);
      expect(calls[0].body).to.deep.equal({ name: 'A', sort: { name: 1 } });
    });
  });

  describe('integration keys and connectors', function () {
    it('secretKey, createConnectorToken and removeConnectorToken use the Integration panel routes', async function () {
      const calls = recorder(api);
      await api.admin.organizations.secretKey(ORG, JWT);
      await api.admin.organizations.createConnectorToken({ orgId: ORG, apiKey: 'k-1', plugin: '[APP] X Y', extra: { n: 'a b' } }, JWT);
      await api.admin.organizations.removeConnectorToken('tok1', JWT);
      expect(calls[0].url).to.equal(`/admin/organizations/${ORG}/secretkey`);
      expect(calls[1].url).to.equal(`/admin/organizations/query/secret?o=${ORG}&n=a%20b&p=%5BAPP%5D%20X%20Y&k=k-1`);
      expect(calls[2]).to.deep.include({ method: 'delete', url: '/admin/organizations/query/token/tok1' });
    });

    it('connector sends orgid, api-key and plugin headers with no session', async function () {
      const calls = recorder(api, { 'post /app/connectors': { status: 200, data: { done: 1 } } });
      const out = await api.external.connector({ orgId: ORG, secretKey: 's', plugin: '[APP] X', payload: { a: 1 } });
      expect(out).to.deep.equal({ done: 1 });
      expect(calls[0].body).to.deep.equal({ a: 1 });
      expect(calls[0].config.headers).to.deep.equal({ orgid: ORG, 'api-key': 's', plugin: '[APP] X' });
    });

    it('connector with a token sends it as ?d= and no key header', async function () {
      const calls = recorder(api);
      await api.external.connector({ token: 'tok1' });
      expect(calls[0].url).to.equal('/app/connectors?d=tok1');
      expect(calls[0].config).to.equal(undefined);
    });

    it('connector refuses without a token or the three fields', async function () {
      const calls = recorder(api);
      let err; try { await api.external.connector({ orgId: ORG, plugin: 'p' }); } catch (e) { err = e; }
      expect(err).to.be.an('error');
      expect(calls).to.have.length(0);
    });
  });
});
