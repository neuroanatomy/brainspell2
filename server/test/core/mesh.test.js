// The MeSH field of the Solr documents (lib/solr.js) and reindex-article.js, which writes them.
// The other writers are tested in test/articles (addArticle) and test/repair (repair-encoding.js).

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const {execFile} = require('child_process');
const solr = require('../../lib/solr');
const renames = require('../../data/mesh-renames.json');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'reindex-article.js');

test('meshNames: current names, without duplicates; the metadata is not changed', () => {
  const metadata = {meshHeadings: [
    {name: 'Biological Markers'}, {name: 'Biomarkers'}, {name: 'Memory, Short-Term', agree: 1}, {name: ''}, {}, null, {name: 'War'}
  ]};
  const before = JSON.stringify(metadata);
  assert.deepStrictEqual(solr.meshNames(metadata), ['Biomarkers', 'Memory, Short-Term', 'Armed Conflicts']);
  assert.strictEqual(JSON.stringify(metadata), before);
  [undefined, null, {}, {meshHeadings: 'x'}].forEach((m) => assert.deepStrictEqual(solr.meshNames(m), []));
});

test('rename table: no current name is itself renamed', () => {
  assert.strictEqual(Object.keys(renames).length, 79);
  Object.values(renames).forEach((v) => assert.strictEqual(solr.currentMeshName(v), v));
});

// A stand-in for Parse's REST API and for Solr's update handler
async function stubs(articles) {
  const state = {posts: [], puts: [], failPost: () => false};
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const send = (status, json) => {
        res.writeHead(status, {'content-type': 'application/json'});
        res.end(JSON.stringify(json));
      };
      if (url.pathname === '/update') {
        const docs = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        state.posts.push(docs);

        return send(state.failPost(docs) ? 500 : 200, {responseHeader: {status: 0}});
      }
      if (req.method === 'PUT') {
        state.puts.push(url.pathname.split('/').pop());

        return send(200, {});
      }
      if (url.searchParams.get('count')) {
        return send(200, {results: [], count: articles.length});
      }
      const where = JSON.parse(url.searchParams.get('where'));
      const keys = url.searchParams.get('keys').split(',');
      const results = articles
        .filter((a) => !where.objectId || a.objectId > where.objectId.$gt)
        .filter((a) => where.indexed === undefined || a.indexed === where.indexed)
        .filter((a) => where.PMID === undefined || a.PMID === where.PMID)
        .slice(0, Number(url.searchParams.get('limit')))
        .map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => keys.includes(k))));

      return send(200, {results});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const run = (args) => new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT].concat(args), {
      env: Object.assign({}, process.env, {PARSE_URL: base, PARSE_APP_ID: 'a', PARSE_MASTER_KEY: 'k', SOLR_UPDATE_URL: `${base}/update`})
    }, (err, stdout) => resolve({code: err ? err.code : 0, stdout}));
  });

  return {state, run, close: () => new Promise((r) => server.close(r))};
}

const ARTICLES = [1, 2, 3, 4, 5].map((i) => ({
  objectId: `a${i}`, PMID: String(100 + i), Title: `T${i}`, Authors: 'A', Abstract: 'B', indexed: i !== 2,
  Metadata: i === 5 ? {} : {meshHeadings: [{name: 'Odors'}]}
}));

async function withStubs(fn) {
  const env = await stubs(ARTICLES);
  try {
    await fn(env);
  } finally {
    await env.close();
  }
}

test('reindex-article.js includes MeSH (one PMID and --all)', () => withStubs(async (env) => {
  assert.strictEqual((await env.run(['101'])).code, 0);
  assert.strictEqual((await env.run(['--all'])).code, 0);
  assert.deepStrictEqual(env.state.posts, [
    [{id: 'a1', Title: 'T1', Authors: 'A', Abstract: 'B', MeSH: ['Odorants']}],
    [{id: 'a2', Title: 'T2', Authors: 'A', Abstract: 'B', MeSH: ['Odorants']}]
  ]);
}));

test('backfill: every article in batches, with MeSH; sets indexed where it was false', () => withStubs(async (env) => {
  const r = await env.run(['--backfill', '--batch', '2']);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.deepStrictEqual(env.state.posts.map((b) => b.map((d) => d.id)), [['a1', 'a2'], ['a3', 'a4'], ['a5']]);
  assert.deepStrictEqual([].concat(...env.state.posts).map((d) => d.MeSH), [['Odorants'], ['Odorants'], ['Odorants'], ['Odorants'], []]);
  assert.deepStrictEqual(env.state.puts, ['a2']);
  assert.match(r.stdout, /articles in Parse: 5/);
  assert.match(r.stdout, /articles with MeSH headings: 4/);
  assert.match(r.stdout, /indexed: 5, failed: 0\n$/);
}));

test('backfill --dry-run writes nothing', () => withStubs(async (env) => {
  const r = await env.run(['--dry-run', '--backfill']);
  assert.strictEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /would index: 5, failed: 0\n$/);
  assert.deepStrictEqual([env.state.posts, env.state.puts], [[], []]);
}));

test('backfill: a refused batch is counted, the others go on, exit status 1', () => withStubs(async (env) => {
  env.state.failPost = (docs) => docs[0].id === 'a3';
  const r = await env.run(['--backfill', '--batch', '2']);
  assert.strictEqual(r.code, 1);
  assert.match(r.stdout, /FAILED {2}batch a3 to a4: .*PMIDs: 103 104/);
  assert.match(r.stdout, /indexed: 3, failed: 2\n$/);
  assert.strictEqual(env.state.posts.length, 4, 'one retry for the refused batch');
}));

test('reindex-article.js refuses bad arguments', () => withStubs(async (env) => {
  const bad = [[], ['--backfill', '--all'], ['--backfill', '101'], ['--batch', '2', '--all'], ['--backfill', '--batch'],
    ['--backfill', '--batch', '0'], ['--backfill', '--batch', '5000'], ['--backfil']];
  for (const args of bad) {
    assert.strictEqual((await env.run(args)).code, 2, args.join(' '));
  }
  assert.deepStrictEqual(env.state.posts, []);
}));
