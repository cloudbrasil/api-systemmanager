/*
 * Live smoke of the 1.4.0 integration surface against a real Site (never production data: it creates a
 * temporary document type and area named "api-sm smoke <time>" and removes them at the end).
 *   SM_URI=http://localhost:8080 SM_USER=<username> SM_PASS=<password> [SM_ORG=<orgname>] node tests/live/integration.live.mjs
 * Uses the CommonJS bundle (dist/bundle.cjs), the build a Node or Deno server runs. Prints ids and counts only.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const API = require('../../dist/bundle.cjs');

const { SM_URI = 'http://localhost:8080', SM_USER, SM_PASS, SM_ORG } = process.env;
if (!SM_USER || !SM_PASS) { console.error('SM_USER and SM_PASS are required'); process.exit(2); }
const api = new API({ uri: SM_URI });
const step = (name, detail = '') => console.log(`ok  ${name}${detail ? ` — ${detail}` : ''}`);
const tag = `api-sm smoke ${new Date().toISOString().slice(0, 19)}`;
const made = {};

async function main () {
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

  await cleanup(session, orgId);
  const out = await api.login.logout(session);
  step('logout', String(out));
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
