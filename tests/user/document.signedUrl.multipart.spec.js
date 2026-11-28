// S3 MULTIPART in api.user.document.signedUrl (1.3.0, video-ingest TASK-02).
//
// Scarface's DirectUploadService sends files over 10 MB in parts and calls signedUrl with
// multipart_init / multipart_part / multipart_complete / multipart_abort. Each is posted to the
// Site's getDocumentSignedUrl/{type} route with the payload the Site reads, and the one doc the Site
// answers comes back flat. A unit test over a fake axios client: no network, no login.
import { expect } from 'chai';
import Documents from '../../api/user/document.js';

const ORG = '5edf9f8ee896b817e45b8000';
const SESSION = 'jwt-session';

/** A fake axios client recording each post and answering `answer(path, payload)`. */
function make(answer) {
  const posts = [];
  const client = {
    post: async (path, payload, config) => {
      posts.push({ path, payload, config });
      return { status: 200, data: answer(path, payload) };
    }
  };
  const docs = new Documents({ parent: { dispatch: { getClient: () => client } } });
  return { docs, posts };
}

const path = (type) => `/organizations/${ORG}/documents/getDocumentSignedUrl/${type}`;

describe('api.user.document.signedUrl — S3 multipart (1.3.0)', function () {
  it('multipart_init posts { name, type, areaId } and returns uploadId, s3Key, docId and areaId', async function () {
    const { docs, posts } = make((p, payload) => ({ docs: [{ ...payload.docs[0], uploadId: 'UP', filename: 'acme/AREA/G.mp4' }] }));
    const out = await docs.signedUrl({ methodType: 'multipart_init', docId: 'DOC', docAreaId: 'AREA', fileName: 'jogo.mp4', type: 'video/mp4', orgId: ORG }, SESSION);
    expect(posts).to.have.length(1);
    expect(posts[0].path).to.equal(path('multipart_init'));
    expect(posts[0].payload).to.deep.equal({ docs: [{ name: 'jogo.mp4', type: 'video/mp4', areaId: 'AREA' }] });
    expect(posts[0].config).to.deep.equal({ headers: { Authorization: SESSION } });
    expect(out).to.include({ uploadId: 'UP', filename: 'acme/AREA/G.mp4', s3Key: 'acme/AREA/G.mp4', docId: 'DOC', areaId: 'AREA' });
  });

  it('multipart_part posts { filename, uploadId, partNumber } and returns the signedUrl', async function () {
    const { docs, posts } = make((p, payload) => ({ docs: [{ ...payload.docs[0], signedUrl: 'https://s3/part7' }] }));
    const out = await docs.signedUrl({ methodType: 'multipart_part', docId: 'DOC', uploadId: 'UP', partNumber: 7, orgId: ORG, s3Key: 'acme/A/G.mp4' }, SESSION);
    expect(posts[0].path).to.equal(path('multipart_part'));
    expect(posts[0].payload).to.deep.equal({ docs: [{ filename: 'acme/A/G.mp4', uploadId: 'UP', partNumber: 7 }] });
    expect(out.signedUrl).to.equal('https://s3/part7');
  });

  it('multipart_complete posts the parts and returns the location', async function () {
    const { docs, posts } = make((p, payload) => ({ docs: [{ ...payload.docs[0], location: 'https://bucket/acme/A/G.mp4' }] }));
    const parts = [{ PartNumber: 1, ETag: 'a', extra: 'dropped' }, { PartNumber: 2, ETag: 'b' }];
    const out = await docs.signedUrl({ methodType: 'multipart_complete', docId: 'DOC', uploadId: 'UP', parts, orgId: ORG, s3Key: 'acme/A/G.mp4' }, SESSION);
    expect(posts[0].path).to.equal(path('multipart_complete'));
    expect(posts[0].payload).to.deep.equal({ docs: [{ filename: 'acme/A/G.mp4', uploadId: 'UP', parts: [{ PartNumber: 1, ETag: 'a' }, { PartNumber: 2, ETag: 'b' }] }] });
    expect(out.location).to.equal('https://bucket/acme/A/G.mp4');
  });

  it('multipart_abort posts { filename, uploadId }', async function () {
    const { docs, posts } = make((p, payload) => ({ docs: [{ ...payload.docs[0], aborted: true }] }));
    const out = await docs.signedUrl({ methodType: 'multipart_abort', docId: 'DOC', uploadId: 'UP', orgId: ORG, s3Key: 'acme/A/G.mp4' }, SESSION);
    expect(posts[0].path).to.equal(path('multipart_abort'));
    expect(posts[0].payload).to.deep.equal({ docs: [{ filename: 'acme/A/G.mp4', uploadId: 'UP' }] });
    expect(out.aborted).to.equal(true);
  });

  it('throws the Site\'s per-doc error', async function () {
    const { docs } = make((p, payload) => ({ docs: [{ ...payload.docs[0], error: 'AccessDenied' }] }));
    let err;
    try { await docs.signedUrl({ methodType: 'multipart_abort', uploadId: 'UP', orgId: ORG, s3Key: 'k' }, SESSION); } catch (ex) { err = ex; }
    expect(err && err.message).to.equal('AccessDenied');
  });

  for (const [label, params] of [
    ['a part number above 10000', { methodType: 'multipart_part', uploadId: 'UP', partNumber: 10001, s3Key: 'k' }],
    ['a part number of 0', { methodType: 'multipart_part', uploadId: 'UP', partNumber: 0, s3Key: 'k' }],
    ['a part without ETag', { methodType: 'multipart_complete', uploadId: 'UP', s3Key: 'k', parts: [{ PartNumber: 1 }] }],
    ['no parts', { methodType: 'multipart_complete', uploadId: 'UP', s3Key: 'k', parts: [] }],
    ['init without the area', { methodType: 'multipart_init', docId: 'D', fileName: 'f', type: 'video/mp4' }],
    ['abort without s3Key', { methodType: 'multipart_abort', uploadId: 'UP' }]
  ]) {
    it(`refuses ${label} before calling the Site`, async function () {
      const { docs, posts } = make(() => ({ docs: [{}] }));
      let err;
      try { await docs.signedUrl({ ...params, orgId: ORG }, SESSION); } catch (ex) { err = ex; }
      expect(err).to.be.an('error');
      expect(posts).to.have.length(0);
    });
  }

  it('put and get post exactly what they posted before', async function () {
    const { docs, posts } = make((p, payload) => ({ docs: payload.docs }));
    await docs.signedUrl({ methodType: 'put', docId: 'DOC', docAreaId: 'AREA', fileName: 'foto', type: 'image/png', orgId: ORG }, SESSION);
    await docs.signedUrl({ methodType: 'get', document: 'acme/AREA/x.png', orgId: ORG }, SESSION);
    expect(posts[0]).to.deep.include({ path: path('put'), payload: { docs: [{ docId: 'DOC', name: 'foto', areaId: 'AREA', type: 'image/png' }] } });
    expect(posts[1]).to.deep.include({ path: path('get'), payload: { docs: [{ document: 'acme/AREA/x.png' }] } });
  });
});
