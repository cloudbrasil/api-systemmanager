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

  await cleanup(session, orgId);
  const out = await api.login.logout(session);
  step('logout', String(out));
}

async function cleanup (session, orgId) {
  if (process.env.SM_LEFTOVER_DOCTYPE) { await api.admin.doctypes.remove({ orgId, id: process.env.SM_LEFTOVER_DOCTYPE }, session); step('leftover doctype removed', process.env.SM_LEFTOVER_DOCTYPE); }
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
