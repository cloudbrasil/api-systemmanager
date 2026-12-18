/*
 * Live smoke of the 1.4.0 integration surface against a real Site (never production data: it creates a
 * temporary document type and area named "api-sm smoke <time>" and removes them at the end).
 *   SM_URI=http://localhost:8080 SM_USER=<username> SM_PASS=<password> [SM_ORG=<orgname>] [SM_AREA=<area name> SM_TYPE=<doctype name>] node tests/live/integration.live.mjs
 * Uses the CommonJS bundle (dist/bundle.cjs), the build a Node or Deno server runs; the ESM bundle (dist/bundle.mjs)
 * is loaded only to prove it maps a rejected request too. Prints ids and counts only.
 * 1.5.0 document connections (TASK-17b AC-3): a url connection to a tiny PDF served from 127.0.0.1 is created in the
 * smoke's own temporary area and type (SM_AREA / SM_TYPE, area and doctype names, override them when both are set),
 * run, read until the run ends and removed with its documents before the area and type are removed
 * (the Site must run with NODE_ENV development, which allows local http URLs).
 */
import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
const require = createRequire(import.meta.url);
const API = require('../../dist/bundle.cjs');

const { SM_URI = 'http://localhost:8080', SM_USER, SM_PASS, SM_ORG, SM_AREA, SM_TYPE } = process.env;
if (!SM_USER || !SM_PASS) { console.error('SM_USER and SM_PASS are required'); process.exit(2); }
const api = new API({ uri: SM_URI });
const step = (name, detail = '') => console.log(`ok  ${name}${detail ? ` — ${detail}` : ''}`);
const tag = `api-sm smoke ${new Date().toISOString().slice(0, 19)}`;
const made = {};

/* TASK-17b AC-1 / AC-2: the built bundle and the docs carry the 1.5.0 surface (no Site needed) */
/* a rejected request (a Site 403) must come back as a Boom 403 with the Site's message in this bundle; no Site needed */
async function rejectionMapped (Bundle, name) {
  const probe = new Bundle({ uri: 'http://127.0.0.1:9' });
  const dc = probe.user.documentconnections;
  dc._client.post = () => Promise.reject({ response: { status: 403, data: { message: 'x' } }, config: { headers: { Authorization: 'T' } } });
  let err = null;
  try { await dc.run({ orgId: '6b193f16c9a5a9b6ea64051e', id: '6b1f0e2a9c1d4e0012345678' }, 'T'); } catch (e) { err = e; }
  if (!err) throw new Error(`${name}: documentconnections.run did not reject`);
  if (err.isBoom !== true || !err.output || err.output.statusCode !== 403 || err.message !== 'x') {
    throw new Error(`${name}: rejection not mapped (isBoom ${err.isBoom}, status ${err.output && err.output.statusCode}, message ${String(err.message).slice(0, 80)})`);
  }
  step(`TASK-17b AC-1 ${name} maps a rejected request`, 'Boom 403 x');
}

async function bundleAndDocChecks () {
  const probe = new API({ uri: SM_URI });
  if (typeof probe.user.documentconnections.find !== 'function') throw new Error('dist/bundle.cjs: api.user.documentconnections.find is not a function');
  await rejectionMapped(API, 'dist/bundle.cjs');
  // the ESM build is the browser build: it reads `self` at load time
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  const ESM = (await import('../../dist/bundle.mjs')).default;
  if (typeof ESM !== 'function') throw new Error('dist/bundle.mjs: no default export');
  await rejectionMapped(ESM, 'dist/bundle.mjs');
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  if (pkg.version !== '1.5.0') throw new Error(`package.json version ${pkg.version} != 1.5.0`);
  step('TASK-17b AC-1 bundle documentconnections.find + version', pkg.version);
  const doc = fs.readFileSync(new URL('../../doc/api.md', import.meta.url), 'utf8');
  const missing = ['oauthStart', 'runs'].filter((w) => !doc.includes(w));
  if (missing.length) throw new Error(`doc/api.md does not mention ${missing.join(', ')}`);
  step('TASK-17b AC-2 doc/api.md oauthStart + runs');
}

async function main () {
  await bundleAndDocChecks();
  const login = await api.login.userPass({ username: SM_USER, password: SM_PASS, ...(SM_ORG ? { orgname: SM_ORG } : {}) });
  let session = login.user.sessionId;
  const orgId = login.user.orgId;
  step('login', `org ${orgId}`);

  const who = await api.session.validate(session);
  if (who.orgId !== orgId) throw new Error(`validate: org ${who.orgId} != ${orgId}`);
  step('session.validate', `user ${who.userId}, roles ${who.role.join(',')}`);

  const renewed = await api.session.refresh(session);
  if (!renewed.sessionId || renewed.sessionId === session) throw new Error('refresh: no new session');
  let oldStillWorks = true;
  try { await api.session.validate(session); } catch (e) { oldStillWorks = false; }
  session = renewed.sessionId;
  lastSession = session; lastOrg = orgId;
  step('session.refresh', `new token; the old one ${oldStillWorks ? 'STILL WORKS' : 'refused'}`);

  const docType = await api.admin.doctypes.create({ orgId, name: `${tag} tipo`, description: 'smoke', data: { collectNLU: false, aiModel: 'support-ingest' } }, session);
  made.docTypeId = String(docType._id);
  const readType = await api.admin.doctypes.findById({ orgId, id: made.docTypeId }, session);
  if (readType.aiModel !== 'support-ingest') throw new Error(`doctype update not applied: aiModel ${readType.aiModel}`);
  const byName = await api.admin.doctypes.findByName({ orgId, name: `${tag} tipo` }, session);
  if (!byName || String(byName._id) !== made.docTypeId) throw new Error('doctypes.findByName did not find it');
  step('doctypes create/findById/findByName', made.docTypeId);

  const area = await api.admin.docareas.create({ orgId, name: `${tag} area`, description: 'smoke', associatedDocTypes: [made.docTypeId] }, session);
  made.areaId = String(area._id || (await api.admin.docareas.findByName({ orgId, name: `${tag} area` }, session))._id);
  const readArea = await api.admin.docareas.findById({ orgId, id: made.areaId }, session);
  const linked = (readArea.associatedDocTypes || []).map(String).includes(made.docTypeId);
  if (!linked) throw new Error('area not linked to the doctype');
  const areaByName = await api.admin.docareas.findByName({ orgId, name: `${tag} area` }, session);
  if (!areaByName) throw new Error('docareas.findByName did not find it');
  step('docareas create/findById/findByName', `${made.areaId}, doctype linked`);

  const row = await api.admin.areapermissions.add({ orgId, areaId: made.areaId, userId: who.userId }, session);
  made.rowId = String(row._id);
  const updated = await api.admin.areapermissions.update({ orgId, areaId: made.areaId, id: made.rowId, data: { docTypeId: made.docTypeId, access: { a: false, c: true, r: true, u: true, d: true, download: true, link: false, process: false, attach: false } } }, session);
  const readRow = await api.admin.areapermissions.findById({ orgId, areaId: made.areaId, id: made.rowId }, session);
  if (!readRow.access || readRow.access.c !== true) throw new Error(`area permission update not applied: keys ${Object.keys(readRow || {}).join(',')}; access ${JSON.stringify(readRow && readRow.access)}; update answered ${JSON.stringify(updated).slice(0, 300)}`);
  const rows = await api.admin.areapermissions.find({ orgId, areaId: made.areaId }, session);
  step('areapermissions add/update/findById/find', `${made.rowId}; ${JSON.stringify(rows).length} bytes listed`);

  // organization structure: read the published chart and its groups; a group and a process definition made and removed
  const chart = await api.admin.orgchart.findPublished({ orgId }, session);
  if (!chart) throw new Error('no published chart');
  const full = await api.admin.orgchart.findById({ orgId, id: chart._id }, session);
  const node = ((full.chart && full.chart.flat) || []).find((n) => n.parent !== '#');
  const members = node ? await api.admin.orgchart.getMembers({ orgId, id: chart._id, groupId: node.id, page: 0, perPage: 5 }, session) : null;
  const ocGroups = await api.admin.orgchart.getGroups({ orgId }, session);
  step('orgchart findPublished/findById/getMembers/getGroups', `${chart._id}; first group ${node ? 'found' : 'NONE'}; members ${members ? 'read' : '-'}; groups ${JSON.stringify(ocGroups).length} bytes`);
  const regGroups = await api.admin.groups.find({ orgId }, session);
  const g = await api.admin.groups.create({ orgId, name: `api-sm smoke ${Date.now()}` }, session);
  made.groupId = g && (g._id || (g.group && g.group._id) || (g.data && g.data._id));
  if (!made.groupId) throw new Error(`group create answered ${JSON.stringify(g).slice(0, 200)}`);
  await api.admin.groups.update({ orgId, groupId: made.groupId, data: { description: 'smoke' } }, session);
  step('groups find/create/update', `${JSON.stringify(regGroups).length} bytes listed; ${made.groupId}`);
  const pname = `api-sm smoke ${Date.now()}`;
  const proc = await api.admin.orgprocesses.create({ orgId, name: pname, description: 'smoke' }, session);
  made.processId = proc && (proc._id || (proc.data && proc.data._id));
  const procByName = await api.admin.orgprocesses.findByName({ orgId, name: pname }, session);
  if (!made.processId && procByName) made.processId = procByName._id;
  if (!made.processId || !procByName) throw new Error(`process create/findByName: ${JSON.stringify(proc).slice(0, 200)}`);
  await api.admin.orgprocesses.findById({ orgId, id: made.processId }, session);
  await api.admin.orgprocesses.update({ orgId, id: made.processId, data: { description: 'smoke 2' } }, session);
  const lists = await api.admin.orgprocesses.lists({ orgId }, session);
  step('orgprocesses create/findByName/findById/update/lists', `${made.processId}; lists ${Object.keys(lists || {}).join(',').slice(0, 80)}`);

  // document search with the new encoding, scoped to the smoke area and type (empty, but the Site must parse it)
  const areaName = (await api.admin.docareas.findById({ orgId, id: made.areaId }, session)).name;
  const typeName = (await api.admin.doctypes.findById({ orgId, id: made.docTypeId }, session)).name;
  const sq = { ain: areaName, din: typeName, p: 5, np: 0 };
  const plain = await api.user.document.searchDocuments({ orgId, query: { ...sq, dt: { oper: '>=', value: '01/01/2020' }, s: 'RECENTS' } }, session);
  step('documents search ain/din/dt/s', `answered ${JSON.stringify(plain).slice(0, 120)}`);
  try {
    const withIx = await api.user.document.searchDocuments({ orgId, query: { ...sq, ix: { ix: [['source_id', 'x', '=', 'string']] } } }, session);
    step('documents search ix', `answered ${JSON.stringify(withIx).slice(0, 120)}`);
  } catch (e) { step('documents search ix', `REFUSED ${e.message.slice(0, 160)}`); }
  try {
    const facets = await api.user.document.searchDocumentsFacets({ orgId, query: { ...sq, ff: 'source_id' } }, session);
    step('documents facets', `answered ${JSON.stringify(facets).slice(0, 120)}`);
  } catch (e) { step('documents facets', `REFUSED ${e.message.slice(0, 160)}`); }

  const listNames = await api.admin.list.names({ orgId }, session);
  const first = Array.isArray(listNames) && listNames[0];
  if (first) { await api.admin.list.findByName({ orgId, name: first.name }, session); await api.user.organization.getList(orgId, first._id, session); }
  step('lists names/findByName/getList', `${Array.isArray(listNames) ? listNames.length : '?'} lists${first ? '; first read both ways' : ''}`);

  // after the area permission row (c/r/u/d on the smoke type) exists and before cleanup removes the area and type
  await urlConnectionSmoke(session, orgId, SM_AREA && SM_TYPE ? { docAreaName: SM_AREA, docTypeName: SM_TYPE } : { docAreaName: areaName, docTypeName: typeName });

  await cleanup(session, orgId);
  const out = await api.login.logout(session);
  step('logout', String(out));
}

/* a valid one-page PDF of about 1 KB, built in memory (the xref offsets are computed, the padding is a comment) */
function tinyPdf () {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  const text = 'BT /F1 12 Tf 20 100 Td (api-sm smoke) Tj ET';
  objects[3] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  let body = '%PDF-1.4\n' + `%${'api-sm smoke padding '.repeat(30)}\n`;
  const offsets = objects.map((o, i) => { const at = Buffer.byteLength(body); body += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xrefAt = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/*
 * The Site checks the owner's add right through an Atlas Search query on area permissions, which sees the row
 * added a moment ago only after the search index syncs: retry the 403 "cannot add documents" every 2 s for 45 s.
 */
async function createWhenPermissionVisible (session, orgId, data) {
  const deadline = Date.now() + 45 * 1000;
  for (let attempt = 1; ; attempt++) {
    try {
      return await api.user.documentconnections.create({ orgId, data }, session);
    } catch (e) {
      const status = (e.output && e.output.statusCode) || (e.response && e.response.status);
      if (status !== 403 || !/adicionar documentos/.test(e.message || '')) throw e;
      if (Date.now() >= deadline) {
        let detail = 'row not read';
        try {
          const row = await api.admin.areapermissions.findById({ orgId, areaId: made.areaId, id: made.rowId }, session);
          const access = (row && row.access) || {};
          detail = `row status ${row && row.status}; access c ${access.c === true} a ${access.a === true} r ${access.r === true}`;
        } catch (r) { detail = `row read failed: ${r.message}`; }
        throw new Error(`documentconnections.create still refused 403 after 45 s (${attempt} attempts): ${e.message}; ${detail}`);
      }
      console.log(`..  documentconnections.create 403, permission not visible yet — retry ${attempt}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

/* what came back, without the body: its type and (for an object) its keys */
const shapeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? `array(${v.length})` : typeof v === 'object' ? `object keys ${Object.keys(v).join(',').slice(0, 120) || '-'}` : typeof v);
const HEX24 = /^[0-9a-f]{24}$/i;

/* the Site's list answers {items: [...], total} (impl doc route table); a Site without the routes answers 404 or a page */
async function assertConnectionRoutes (session, orgId) {
  const noRoutes = (got) => new Error(`this Site has no document connections routes (wrong SM_URI? ${SM_URI}): list answered ${got}`);
  let list;
  try {
    list = await api.user.documentconnections.find({ orgId, page: 1, perPage: 1 }, session);
  } catch (e) {
    const status = (e.output && e.output.statusCode) || (e.response && e.response.status);
    if (status === 404 || status === 405) throw noRoutes(`status ${status}`);
    throw e;
  }
  const isList = Array.isArray(list) || (list !== null && typeof list === 'object' && Array.isArray(list.items));
  if (!isList) throw noRoutes(shapeOf(list));
  step('documentconnections.find (routes present)', Array.isArray(list) ? `${list.length} listed` : `total ${list.total}`);
}

/* TASK-17b AC-3: a url connection to a local PDF is created, run until its run ends, and removed with its documents */
async function urlConnectionSmoke (session, orgId, target) {
  const pdf = tinyPdf();
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length });
    res.end(pdf);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/api-sm-smoke.pdf`;
  let connectionId = null;
  let stepFailed = true;
  try {
    await assertConnectionRoutes(session, orgId);
    const data = {
      kind: 'url',
      name: `${tag} url`,
      target,
      source: { url: { urls: [url] } },
      mode: 'full',
      periodicity: { preset: 'manual' },
      fileTypes: 'all'
    };
    // the Site's area-permission lookup honours only APPROVED rows (status 3); the row is added as CREATED (1).
    // Same access as the areapermissions step above (no `a`: it means delete).
    const access = { a: false, c: true, r: true, u: true, d: true, download: true, link: false, process: false, attach: false };
    await api.admin.areapermissions.update({ orgId, areaId: made.areaId, id: made.rowId, data: { status: 3, docTypeId: made.docTypeId, access } }, session);
    const approved = await api.admin.areapermissions.findById({ orgId, areaId: made.areaId, id: made.rowId }, session);
    if (!approved || approved.status !== 3) throw new Error(`area permission not approved: status ${approved && approved.status}`);
    step('areapermissions.update status APPROVED', `status ${approved.status}`);

    const created = await createWhenPermissionVisible(session, orgId, data);
    if (!created || typeof created !== 'object' || !HEX24.test(String(created._id))) throw new Error(`documentconnections.create answered no connection id: ${shapeOf(created)}`);
    connectionId = String(created._id);
    step('documentconnections.create url', `${connectionId}; ${SM_AREA && SM_TYPE ? 'SM_AREA/SM_TYPE' : 'smoke area/type'}; ${pdf.length} bytes served`);

    const started = await api.user.documentconnections.run({ orgId, id: connectionId }, session);
    if (!started || typeof started !== 'object' || !HEX24.test(String(started.runId))) throw new Error(`documentconnections.run answered no run id: ${shapeOf(started)}`);
    step('documentconnections.run', `run ${started && started.runId}`);

    let conn = null;
    const deadline = Date.now() + 120 * 1000;
    for (;;) {
      conn = await api.user.documentconnections.findById({ orgId, id: connectionId }, session);
      if (conn.lastRun && conn.status !== 'syncing') break;
      if (Date.now() >= deadline) throw new Error(`run did not end in 120 s: status ${conn.status}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    const counts = conn.lastRun.counts || {};
    if (counts.added !== 1) {
      const runs = await api.user.documentconnections.runs({ orgId, id: connectionId }, session);
      const last = runs && runs.items && runs.items[0];
      const codes = ((last && last.failures) || []).map((f) => f.code).join(',');
      throw new Error(`run counts ${JSON.stringify(counts)}; status ${conn.status}; error ${conn.error ? conn.error.code : '-'}; run ${last ? last.status : '-'}; failures ${codes || '-'}`);
    }
    step('documentconnections.findById lastRun', `counts ${JSON.stringify(counts)}`);
    stepFailed = false;
  } finally {
    await new Promise((resolve) => server.close(resolve));
    // the remove runs on every path; its failure fails the smoke (main's catch then removes the area and type).
    // When an earlier step already failed, that failure is the one thrown and the remove failure is logged.
    if (connectionId) {
      try {
        await removeConnection(session, orgId, connectionId);
      } catch (e) {
        if (!stepFailed) throw e;
        console.error('documentconnections.remove failed', e.message, connectionId);
      }
    }
  }
}

/* TASK-17b AC-3: remove with its documents answers removed true + 1 document, or 'pending' until findById answers 404 */
async function removeConnection (session, orgId, connectionId) {
  const out = await api.user.documentconnections.remove({ orgId, id: connectionId, removeDocuments: true }, session);
  if (out && out.removed === true && out.documentsRemoved === 1) {
    step('documentconnections.remove removeDocuments', `${connectionId}; ${out.documentsRemoved} document removed`);
    return;
  }
  if (!out || out.removed !== 'pending') throw new Error(`documentconnections.remove answered ${JSON.stringify(out).slice(0, 200)}`);
  const deadline = Date.now() + 60 * 1000;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    let status = 200;
    try {
      await api.user.documentconnections.findById({ orgId, id: connectionId }, session);
    } catch (e) {
      status = (e.output && e.output.statusCode) || (e.response && e.response.status);
      if (status !== 404) throw e;
    }
    if (status === 404) break;
    if (Date.now() >= deadline) throw new Error(`documentconnections.remove pending: ${connectionId} still found after 60 s`);
  }
  step('documentconnections.remove removeDocuments', `${connectionId}; pending, gone (404)`);
}

async function cleanup (session, orgId) {
  if (process.env.SM_LEFTOVER_DOCTYPE) { await api.admin.doctypes.remove({ orgId, id: process.env.SM_LEFTOVER_DOCTYPE }, session); step('leftover doctype removed', process.env.SM_LEFTOVER_DOCTYPE); }
  if (made.processId) { await api.admin.orgprocesses.remove({ orgId, id: made.processId }, session); step('orgprocesses.remove'); }
  if (made.groupId) { await api.admin.groups.remove({ orgId, groupId: made.groupId }, session); step('groups.remove'); }
  if (made.rowId) { await api.admin.areapermissions.remove({ orgId, areaId: made.areaId, id: made.rowId }, session); step('areapermissions.remove'); }
  if (made.areaId) { await api.admin.docareas.remove({ orgId, id: made.areaId }, session); step('docareas.remove'); }
  if (made.docTypeId) { await api.admin.doctypes.remove({ orgId, id: made.docTypeId }, session); step('doctypes.remove'); }
}

let lastSession = null;
let lastOrg = null;
main().catch(async (e) => {
  console.error('FAIL', e.message, e.response ? `status ${e.response.status}` : '', JSON.stringify(made));
  if (lastSession) { try { await cleanup(lastSession, lastOrg); } catch (c) { console.error('cleanup failed', c.message, JSON.stringify(made)); } }
  process.exit(1);
});
