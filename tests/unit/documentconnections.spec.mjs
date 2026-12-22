/*
 * api.user.documentconnections: each method's route, verb, body and auth header.
 * No server: the HTTP client is replaced by a recorder (same harness as integration.spec.mjs).
 */
import { expect } from 'chai';
import API from '../../index.js';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.e30.sig';
const ORG = '6b193f16c9a5a9b6ea64051e';
const ID = '6b1f0e2a9c1d4e0012345678';
const base = `/organizations/${ORG}/documentconnections`;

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

describe('api.user.documentconnections', function () {
  let api;
  let dc;
  beforeEach(function () {
    api = new API({ uri: 'https://example.test' });
    dc = api.user.documentconnections;
  });

  describe('AC-1 routes', function () {
    it('TASK-16 AC-1 find posts the filters and paging to /list, omitting undefined filters', async function () {
      const calls = recorder(api);
      await dc.find({ orgId: ORG, docAreaName: 'Jurídico', docTypeName: 'Contrato', kind: 'gdrive', userId: 'u1', page: 2, perPage: 10 }, JWT);
      await dc.find({ orgId: ORG, kind: 'ftp' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([`post ${base}/list`, `post ${base}/list`]);
      expect(calls[0].body).to.deep.equal({ docAreaName: 'Jurídico', docTypeName: 'Contrato', kind: 'gdrive', userId: 'u1', page: 2, perPage: 10 });
      expect(calls[1].body).to.deep.equal({ kind: 'ftp', page: 1, perPage: 50 });
      calls.forEach(auth);
    });

    it('TASK-16 AC-1 findById, create, update and remove use their routes and bodies', async function () {
      const calls = recorder(api);
      const data = { name: 'Contratos', kind: 'gdrive' };
      await dc.findById({ orgId: ORG, id: ID }, JWT);
      await dc.create({ orgId: ORG, data }, JWT);
      await dc.update({ orgId: ORG, id: ID, data: { name: 'N2' } }, JWT);
      await dc.remove({ orgId: ORG, id: ID }, JWT);
      await dc.remove({ orgId: ORG, id: ID, removeDocuments: true }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `get ${base}/${ID}`, `put ${base}`, `put ${base}/${ID}`,
        `delete ${base}/${ID}?removeDocuments=false`, `delete ${base}/${ID}?removeDocuments=true`,
      ]);
      expect(calls[1].body).to.deep.equal(data);
      expect(calls[2].body).to.deep.equal({ name: 'N2' });
      calls.forEach(auth);
    });

    it('TASK-16 AC-1 run, pause, resume and runs post to their routes', async function () {
      const calls = recorder(api);
      await dc.run({ orgId: ORG, id: ID }, JWT);
      await dc.pause({ orgId: ORG, id: ID }, JWT);
      await dc.resume({ orgId: ORG, id: ID }, JWT);
      await dc.runs({ orgId: ORG, id: ID }, JWT);
      await dc.runs({ orgId: ORG, id: ID, page: 3, perPage: 5 }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `post ${base}/${ID}/run`, `post ${base}/${ID}/pause`, `post ${base}/${ID}/resume`,
        `post ${base}/${ID}/runs`, `post ${base}/${ID}/runs`,
      ]);
      expect(calls.slice(0, 3).map((c) => c.body)).to.deep.equal([{}, {}, {}]);
      expect(calls[3].body).to.deep.equal({ page: 1, perPage: 20 });
      expect(calls[4].body).to.deep.equal({ page: 3, perPage: 5 });
      calls.forEach(auth);
    });

    it('TASK-16 AC-1 the answer data is returned', async function () {
      recorder(api, { [`get ${base}/${ID}`]: { status: 200, data: { _id: ID, name: 'Contratos' } } });
      expect(await dc.findById({ orgId: ORG, id: ID }, JWT)).to.deep.equal({ _id: ID, name: 'Contratos' });
    });
  });

  describe('AC-2 validation before any request', function () {
    const cases = {
      find: {},
      findById: { id: ID },
      create: { data: { name: 'N' } },
      update: { id: ID, data: { name: 'N' } },
      remove: { id: ID },
      run: { id: ID },
      pause: { id: ID },
      resume: { id: ID },
      runs: { id: ID },
    };

    for (const [method, rest] of Object.entries(cases)) {
      it(`TASK-16 AC-2 ${method} without orgId throws with no request`, async function () {
        const calls = recorder(api);
        expect(await errOf(dc[method]({ ...rest }, JWT))).to.be.an('error');
        expect(calls).to.have.length(0);
      });

      it(`TASK-16 AC-2 ${method} without session throws with no request`, async function () {
        const calls = recorder(api);
        expect(await errOf(dc[method]({ orgId: ORG, ...rest }))).to.be.an('error');
        expect(calls).to.have.length(0);
      });
    }

    it('TASK-16 AC-2 id, data and paging limits are checked before any request', async function () {
      const calls = recorder(api);
      expect(await errOf(dc.findById({ orgId: ORG }, JWT))).to.be.an('error');
      expect(await errOf(dc.create({ orgId: ORG }, JWT))).to.be.an('error');
      expect(await errOf(dc.update({ orgId: ORG, id: ID }, JWT))).to.be.an('error');
      expect(await errOf(dc.find({ orgId: ORG, perPage: 51 }, JWT))).to.be.an('error');
      expect(await errOf(dc.runs({ orgId: ORG, id: ID, perPage: 21 }, JWT))).to.be.an('error');
      expect(calls).to.have.length(0);
    });

    it('TASK-16 AC-2 an orgId or id that is not a 24-hex objectId throws with no request (no path traversal)', async function () {
      const calls = recorder(api);
      const badIds = ['../x', 'a?b', 'a#b', 'a/b', `../../${ORG}/documentconnections/${ID}`];
      const withId = ['findById', 'update', 'remove', 'run', 'pause', 'resume', 'runs'];
      for (const bad of badIds) {
        for (const method of withId) {
          expect(await errOf(dc[method]({ orgId: ORG, id: bad, data: { name: 'N' } }, JWT)), `${method} id ${bad}`).to.be.an('error');
        }
      }
      const shortOrg = ORG.slice(0, 23);
      for (const method of Object.keys(cases)) {
        expect(await errOf(dc[method]({ ...cases[method], orgId: shortOrg }, JWT)), `${method} orgId 23-hex`).to.be.an('error');
        expect(await errOf(dc[method]({ ...cases[method], orgId: '../x' }, JWT)), `${method} orgId ../x`).to.be.an('error');
      }
      expect(calls).to.have.length(0);
    });
  });

  describe('AC-3 Site errors', function () {
    it('TASK-16 AC-3 a non-200 answer throws a Boom error carrying the answer message', async function () {
      recorder(api, {
        [`post ${base}/list`]: { status: 403, message: 'sem permissão' },
        [`post ${base}/${ID}/run`]: { status: 500, message: 'conexão falhou' },
        [`delete ${base}/${ID}`]: { status: 404, message: 'não encontrada' },
      });
      const e1 = await errOf(dc.find({ orgId: ORG }, JWT));
      expect(e1.isBoom).to.equal(true);
      expect(e1.message).to.equal('sem permissão');
      const e2 = await errOf(dc.run({ orgId: ORG, id: ID }, JWT));
      expect(e2.isBoom).to.equal(true);
      expect(e2.message).to.equal('conexão falhou');
      const e3 = await errOf(dc.remove({ orgId: ORG, id: ID }, JWT));
      expect(e3.isBoom).to.equal(true);
      expect(e3.message).to.equal('não encontrada');
      expect([e1, e2, e3].map((e) => e.output.statusCode)).to.deep.equal([403, 500, 404]);
    });

    const noJwt = (err) => {
      expect(JSON.stringify(err)).to.not.include(JWT);
      expect(JSON.stringify(err.data ?? null)).to.not.include(JWT);
      expect(err.message).to.not.include(JWT);
      expect(JSON.stringify(err.output)).to.not.include(JWT);
      expect(err.config).to.equal(undefined);
    };

    it('TASK-16 AC-3 a rejected call (axios non-2xx) throws a Boom with the Site message and status, without the token', async function () {
      const reject = () => {
        const ex = new Error('Request failed with status code 409');
        Object.assign(ex, { response: { status: 409, data: { message: 'ja_em_execucao' } }, config: { headers: { Authorization: JWT } } });
        throw ex;
      };
      recorder(api, { [`post ${base}/${ID}/run`]: reject, [`delete ${base}/${ID}`]: reject });
      for (const p of [dc.run({ orgId: ORG, id: ID }, JWT), dc.remove({ orgId: ORG, id: ID }, JWT)]) {
        const err = await errOf(p);
        expect(err.isBoom).to.equal(true);
        expect(err.message).to.equal('ja_em_execucao');
        expect(err.output.statusCode).to.equal(409);
        noJwt(err);
      }
    });

    it('TASK-16 AC-3 a rejection without a message in the answer keeps the status and the client message', async function () {
      recorder(api, { [`get ${base}/${ID}`]: () => { throw Object.assign(new Error('Request failed with status code 404'), { response: { status: 404, data: '' }, config: { headers: { Authorization: JWT } } }); } });
      const err = await errOf(dc.findById({ orgId: ORG, id: ID }, JWT));
      expect(err.isBoom).to.equal(true);
      expect(err.output.statusCode).to.equal(404);
      expect(err.message).to.equal('Request failed with status code 404');
      noJwt(err);
    });

    it('TASK-16 AC-3 a network error (rejection without response) throws a 502 Boom without the token', async function () {
      recorder(api, { [`post ${base}/list`]: () => { throw Object.assign(new Error(`connect ECONNREFUSED ${JWT}`), { code: 'ECONNREFUSED', config: { headers: { Authorization: JWT } } }); } });
      const err = await errOf(dc.find({ orgId: ORG }, JWT));
      expect(err.isBoom).to.equal(true);
      expect(err.output.statusCode).to.equal(502);
      noJwt(err);
    });
  });

  describe('TASK-17a oauthStart, test, browse and enums', function () {
    const DRAFT = '6b1f0e2a9c1d4e00aaaaaaaa';
    const PASSWORD = 'pw-S3cr3t-never-echoed';
    const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----never-echoed';
    const PHRASE = 'phrase-never-echoed';
    const SOURCE = { protocol: 'sftp', host: 'ftp.example.com', port: 22, user: 'docs', path: '/contratos' };
    const noSecret = (err) => {
      for (const secret of [PASSWORD, KEY, PHRASE]) {
        expect(err.message).to.not.include(secret);
        expect(JSON.stringify(err)).to.not.include(secret);
        expect(JSON.stringify(err.output ?? null)).to.not.include(secret);
        expect(JSON.stringify(err.data ?? null)).to.not.include(secret);
        expect(JSON.stringify(err._original ?? null)).to.not.include(secret);
        expect(JSON.stringify(err.details ?? null)).to.not.include(secret);
        expect(String(err.stack)).to.not.include(secret);
      }
    };

    it('TASK-17a AC-1 oauthStart posts to /oauth/{provider}/start with the draftId or connectionId body', async function () {
      const calls = recorder(api, { [`post ${base}/oauth/google/start`]: { status: 200, data: { authorizeUrl: 'https://accounts.example/auth', draftId: DRAFT } } });
      expect(await dc.oauthStart({ orgId: ORG, provider: 'google' }, JWT)).to.deep.equal({ authorizeUrl: 'https://accounts.example/auth', draftId: DRAFT });
      await dc.oauthStart({ orgId: ORG, provider: 'google', draftId: DRAFT }, JWT);
      await dc.oauthStart({ orgId: ORG, provider: 'microsoft', connectionId: ID }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal([
        `post ${base}/oauth/google/start`, `post ${base}/oauth/google/start`, `post ${base}/oauth/microsoft/start`,
      ]);
      expect(calls.map((c) => c.body)).to.deep.equal([{}, { draftId: DRAFT }, { connectionId: ID }]);
      calls.forEach(auth);
    });

    it('TASK-17a AC-1 oauthStart refuses provider "dropbox", both ids, bad ids and no session before any call', async function () {
      const calls = recorder(api);
      expect(await errOf(dc.oauthStart({ orgId: ORG, provider: 'dropbox' }, JWT))).to.be.an('error');
      expect(await errOf(dc.oauthStart({ orgId: ORG }, JWT))).to.be.an('error');
      expect(await errOf(dc.oauthStart({ orgId: ORG, provider: 'google', draftId: DRAFT, connectionId: ID }, JWT))).to.be.an('error');
      expect(await errOf(dc.oauthStart({ orgId: ORG, provider: 'google', draftId: '../x' }, JWT))).to.be.an('error');
      expect(await errOf(dc.oauthStart({ orgId: ORG, provider: 'google', connectionId: 'a/b' }, JWT))).to.be.an('error');
      expect(await errOf(dc.oauthStart({ orgId: '../x', provider: 'google' }, JWT))).to.be.an('error');
      expect(await errOf(dc.oauthStart({ orgId: ORG, provider: 'google' }))).to.be.an('error');
      expect(calls).to.have.length(0);
    });

    it('TASK-17a AC-1 test posts kind, source, secret and draftId to /test', async function () {
      const calls = recorder(api, { [`post ${base}/test`]: { status: 200, data: { ok: true, draftId: DRAFT, listing: [] } } });
      expect(await dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret: { password: PASSWORD } }, JWT)).to.deep.equal({ ok: true, draftId: DRAFT, listing: [] });
      await dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret: { privateKey: KEY, passphrase: PHRASE }, draftId: DRAFT }, JWT);
      await dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret: '', draftId: DRAFT }, JWT);
      await dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret: null, draftId: DRAFT }, JWT);
      await dc.test({ orgId: ORG, kind: 'url', source: { url: 'https://example.com/a.pdf' } }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal(Array(5).fill(`post ${base}/test`));
      expect(calls.map((c) => c.body)).to.deep.equal([
        { kind: 'ftp', source: SOURCE, secret: { password: PASSWORD } },
        { kind: 'ftp', source: SOURCE, secret: { privateKey: KEY, passphrase: PHRASE }, draftId: DRAFT },
        { kind: 'ftp', source: SOURCE, secret: '', draftId: DRAFT },
        { kind: 'ftp', source: SOURCE, secret: null, draftId: DRAFT },
        { kind: 'url', source: { url: 'https://example.com/a.pdf' } },
      ]);
      calls.forEach(auth);
    });

    it('TASK-17a AC-1 test sends the secret only in the request body (not in the url nor the headers)', async function () {
      const calls = recorder(api);
      await dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret: { privateKey: KEY, passphrase: PHRASE } }, JWT);
      expect(calls).to.have.length(1);
      expect(calls[0].body.secret).to.deep.equal({ privateKey: KEY, passphrase: PHRASE });
      for (const secret of [KEY, PHRASE]) {
        expect(calls[0].url).to.not.include(secret);
        expect(JSON.stringify(calls[0].config)).to.not.include(secret);
      }
    });

    it('TASK-17a AC-1 test refuses a plain-string or malformed secret before any call, and the error never echoes it', async function () {
      const calls = recorder(api);
      const bad = [
        PASSWORD,
        { password: PASSWORD, privateKey: KEY },
        { password: PASSWORD, passphrase: PHRASE },
        { passphrase: PHRASE },
        { password: PASSWORD, token: PHRASE },
        { password: '' },
      ];
      for (const secret of bad) {
        const err = await errOf(dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret }, JWT));
        expect(err, JSON.stringify(Object.keys(Object(secret)))).to.be.an('error');
        expect(err.isBoom).to.equal(true);
        expect(err.output.statusCode).to.equal(400);
        noSecret(err);
      }
      expect(calls).to.have.length(0);
    });

    it('TASK-17a AC-1 a Site error on test comes back without the secret or the token', async function () {
      recorder(api, {
        [`post ${base}/test`]: () => {
          throw Object.assign(new Error('Request failed with status code 400'), {
            response: { status: 400, data: { message: 'pedido_invalido' } },
            config: { headers: { Authorization: JWT }, data: JSON.stringify({ secret: { password: PASSWORD } }) },
          });
        },
      });
      const err = await errOf(dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, secret: { password: PASSWORD } }, JWT));
      expect(err.isBoom).to.equal(true);
      expect(err.output.statusCode).to.equal(400);
      expect(err.message).to.equal('pedido_invalido');
      expect(err.config).to.equal(undefined);
      noSecret(err);
      expect(JSON.stringify(err)).to.not.include(JWT);
    });

    it('TASK-17a AC-3 test with kind "gdrive" (or sharepoint, or none) is refused before any call', async function () {
      const calls = recorder(api);
      for (const kind of ['gdrive', 'sharepoint', 'sftp', undefined]) {
        const err = await errOf(dc.test({ orgId: ORG, kind, source: SOURCE, secret: { password: PASSWORD } }, JWT));
        expect(err, String(kind)).to.be.an('error');
        noSecret(err);
      }
      expect(await errOf(dc.test({ orgId: ORG, kind: 'ftp' }, JWT))).to.be.an('error');
      expect(await errOf(dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE, draftId: '../x' }, JWT))).to.be.an('error');
      expect(await errOf(dc.test({ orgId: '../x', kind: 'ftp', source: SOURCE }, JWT))).to.be.an('error');
      expect(await errOf(dc.test({ orgId: ORG, kind: 'ftp', source: SOURCE }))).to.be.an('error');
      expect(calls).to.have.length(0);
    });

    it('TASK-17a AC-1 browse posts draftId or connectionId and parentId to /browse', async function () {
      const calls = recorder(api, { [`post ${base}/browse`]: { status: 200, data: { folders: [{ id: 'f1', name: 'Contratos' }] } } });
      expect(await dc.browse({ orgId: ORG, draftId: DRAFT }, JWT)).to.deep.equal({ folders: [{ id: 'f1', name: 'Contratos' }] });
      await dc.browse({ orgId: ORG, connectionId: ID, parentId: 'f1' }, JWT);
      await dc.browse({ orgId: ORG, draftId: DRAFT, parentId: '' }, JWT);
      expect(calls.map((c) => `${c.method} ${c.url}`)).to.deep.equal(Array(3).fill(`post ${base}/browse`));
      expect(calls.map((c) => c.body)).to.deep.equal([
        { draftId: DRAFT }, { connectionId: ID, parentId: 'f1' }, { draftId: DRAFT, parentId: '' },
      ]);
      calls.forEach(auth);
    });

    it('TASK-17a AC-1 browse needs exactly one of draftId and connectionId, checked before any call', async function () {
      const calls = recorder(api);
      expect(await errOf(dc.browse({ orgId: ORG }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: ORG, parentId: 'f1' }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: ORG, draftId: DRAFT, connectionId: ID }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: ORG, draftId: '../x' }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: ORG, connectionId: 'a?b' }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: ORG, draftId: DRAFT, parentId: 7 }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: '../x', draftId: DRAFT }, JWT))).to.be.an('error');
      expect(await errOf(dc.browse({ orgId: ORG, draftId: DRAFT }))).to.be.an('error');
      expect(calls).to.have.length(0);
    });

    it('TASK-17a AC-2 kinds, modes and presets return the exact objects', function () {
      expect(dc.kinds).to.deep.equal({ GDRIVE: 'gdrive', SHAREPOINT: 'sharepoint', FTP: 'ftp', URL: 'url' });
      expect(dc.modes).to.deep.equal({ FULL: 'full', UPDATES: 'updates' });
      expect(dc.presets).to.deep.equal({
        HOURLY: 'hourly', DAILY: 'daily', WEEKDAYS: 'weekdays', WEEKLY: 'weekly', MONTHLY: 'monthly', ADVANCED: 'advanced', MANUAL: 'manual',
      });
    });
  });
});
