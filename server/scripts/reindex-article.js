#!/usr/bin/env node
// Re-post articles to Solr.
//   node scripts/reindex-article.js [--dry-run] <PMID | --all>
//   node scripts/reindex-article.js [--dry-run] [--batch N] --backfill
//   <PMID>      re-index that article
//   --all       re-index every article with indexed=false
//   --backfill  re-index every article, in batches (default 200), for a new Solr field
//   --dry-run   report what would be posted, change nothing
// Parse credentials come from PARSE_URL, PARSE_APP_ID and PARSE_MASTER_KEY, and the Solr
// update URL from SOLR_UPDATE_URL (default: the local core). Nothing secret is printed.

const {request} = require('../lib/rest');
const solr = require('../lib/solr');

const FIELDS = 'objectId,PMID,Title,Authors,Abstract,Metadata,indexed';
const BATCH = 200;
const MAX_BATCH = 1000;

const solrFields = (a) => ({
  id: a.objectId, Title: a.Title || '', Authors: a.Authors || '', Abstract: a.Abstract || '', Metadata: a.Metadata
});

async function setIndexed(a) {
  const res = await request('PUT', `/classes/Articles/${a.objectId}`, {indexed: true});
  if (res.status !== 200) {
    console.log(`indexed but could not set indexed=true for ${a.PMID} (${a.objectId}) (Parse answered ${res.status})`);

    return false;
  }

  return true;
}

async function fetchPage(where, limit = 100) {
  const q = `where=${encodeURIComponent(JSON.stringify(where))}&keys=${FIELDS}&order=objectId&limit=${limit}`;
  const res = await request('GET', `/classes/Articles?${q}`);
  if (res.status !== 200 || !res.json || !Array.isArray(res.json.results)) {
    throw new Error(`Parse answered ${res.status} when reading articles`);
  }

  return res.json.results;
}

async function reindex(a, dryRun) {
  const label = `${a.PMID} (${a.objectId})`;
  if (dryRun) {
    console.log(`would index ${label}`);

    return true;
  }
  if (!(await solr.index(solrFields(a)))) {
    console.log(`FAILED  ${label}: Solr did not accept the document`);

    return false;
  }
  if (!(await setIndexed(a))) {
    return false;
  }
  console.log(`indexed ${label}`);

  return true;
}

async function backfill(dryRun, size) {
  const count = await request('GET', '/classes/Articles?count=1&limit=0');
  if (count.status !== 200 || !count.json || typeof count.json.count !== 'number') {
    throw new Error(`Parse answered ${count.status} when counting articles`);
  }
  console.log(`articles in Parse: ${count.json.count}`);
  const verb = dryRun ? 'would index' : 'indexed';
  let seen = 0;
  let withMesh = 0;
  let done = 0;
  let failed = 0;
  let last = '';
  try {
    for (;;) {
      const list = await fetchPage(last ? {objectId: {$gt: last}} : {}, size);
      if (!list.length) {
        break;
      }
      const first = list[0].objectId;
      last = list[list.length - 1].objectId;
      seen += list.length;
      withMesh += list.filter((a) => solr.meshNames(a.Metadata).length).length;
      if (dryRun) {
        done += list.length;
      } else if (await solr.indexBatch(list.map(solrFields))) {
        for (const a of list) {
          (a.indexed === true || await setIndexed(a)) ? done++ : failed++;
        }
      } else {
        failed += list.length;
        console.log(`FAILED  batch ${first} to ${last}: Solr did not accept it. PMIDs: ${list.map((a) => a.PMID).join(' ')}`);
      }
      console.log(`${seen} read, ${verb}: ${done}, failed: ${failed}`);
    }
  } catch (e) {
    console.log(`stopped after reading ${seen} articles, ${verb}: ${done}, failed: ${failed}`);
    throw e;
  }
  console.log(`articles with MeSH headings: ${withMesh}`);
  console.log(`${verb}: ${done}, failed: ${failed}`);

  return failed ? 1 : 0;
}

async function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const rest = argv.filter((a) => a !== '--dry-run');
  let size = null;
  const at = rest.indexOf('--batch');
  if (at !== -1) {
    const value = rest.splice(at, 2)[1];
    size = /^[0-9]{1,4}$/.test(value) ? Number(value) : 0;
  }
  const all = rest.includes('--all');
  const full = rest.includes('--backfill');
  const pmids = rest.filter((a) => a !== '--all' && a !== '--backfill');
  const targets = (all ? 1 : 0) + (full ? 1 : 0) + pmids.length;
  const badBatch = size !== null && (!full || size < 1 || size > MAX_BATCH);
  if (targets !== 1 || badBatch || pmids.some((p) => !/^[0-9]{1,9}$/.test(p))) {
    console.log('usage: reindex-article.js [--dry-run] <PMID | --all | [--batch N] --backfill>');

    return 2;
  }
  if (full) {
    return backfill(dryRun, size || BATCH);
  }
  let done = 0;
  let failed = 0;
  if (!all) {
    const list = await fetchPage({PMID: pmids[0]});
    if (!list.length) {
      console.log(`no article with PMID ${pmids[0]}`);

      return 1;
    }
    (await reindex(list[0], dryRun)) ? done++ : failed++;
  } else {
    let last = '';
    for (;;) {
      const where = last ? {indexed: false, objectId: {$gt: last}} : {indexed: false};
      const list = await fetchPage(where);
      if (!list.length) {
        break;
      }
      for (const a of list) {
        (await reindex(a, dryRun)) ? done++ : failed++;
        last = a.objectId;
      }
    }
  }
  console.log(`${dryRun ? 'would index' : 'indexed'}: ${done}, failed: ${failed}`);

  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
  console.log(`error: ${e.message}`);
  process.exit(1);
});
