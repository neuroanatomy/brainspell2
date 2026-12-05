// Solr search, hardened (plan, section 3.7). Same response as before: Solr's `response`.
// Two kinds of search: a text search (`q`) or the papers having one MeSH heading (`mesh`).

var request = require('request-promise');
var {fail, CODES} = require('../lib/errors');
var validate = require('../lib/validate');
var rateLimit = require('../lib/rate-limit');
var {currentMeshName} = require('../lib/solr');

var ALLOWED = ['q', 'mesh', 'fl', 'defType', 'qf', 'start', 'rows', 'q.op'];
// these only make sense for a text search
var TEXT_ONLY = ['q', 'defType', 'qf', 'q.op'];
var QF = ['Abstract Title', 'Title', 'Abstract', 'Authors'];
var FL = [
  '* score', '*', 'id', 'id score', 'score,id', 'id,score', 'id Title', 'id Title score',
  'id Title Authors', 'id Title Authors score', 'id Title Authors Abstract', 'id Title Authors Abstract score'
];
var QOP = ['OR', 'AND'];

function solrURL() {
  return process.env.SOLR_URL || 'http://localhost:8983/solr/brainspell/select';
}

function userString(v, name, max) {
  var s = validate.str(v, name, {min: 1, max: max});
  if (s.indexOf('{!') !== -1 || /_query_|_val_/i.test(s) || /\$\{/.test(s)) {
    fail(CODES.VALIDATION, `${name}: local parameters and nested queries are not allowed`);
  }

  return s;
}

function textQuery(p) {
  var qs = {q: userString(p.q, 'q', 1000)};
  qs.defType = validate.has(p, 'defType') ? validate.oneOf(p.defType, 'defType', ['edismax']) : 'edismax';
  qs.qf = validate.has(p, 'qf') ? validate.oneOf(p.qf, 'qf', QF) : 'Abstract Title';
  if (validate.has(p, 'q.op')) {
    qs['q.op'] = validate.oneOf(p['q.op'], 'q.op', QOP);
  }

  return qs;
}

// The client gives only the heading: the field syntax is written here. MeSH is a string
// field, so the quoted value matches the whole name only. All matches are equal: they are
// ordered by id, so that the pages of one search do not overlap.
function meshQuery(p) {
  TEXT_ONLY.forEach((k) => {
    if (validate.has(p, k)) {
      fail(CODES.VALIDATION, `${k}: not allowed with mesh`);
    }
  });
  var name = currentMeshName(userString(p.mesh, 'mesh', 300));

  return {q: `MeSH:"${name.replace(/[\\"]/g, '\\$&')}"`, defType: 'lucene', sort: 'id asc'};
}

function clean(params) {
  var p = validate.noUnknown(params, ALLOWED);
  var qs = validate.has(p, 'mesh') ? meshQuery(p) : textQuery(p);
  qs.fl = validate.has(p, 'fl') ? validate.oneOf(p.fl, 'fl', FL) : '* score';
  if (validate.has(p, 'start')) {
    qs.start = validate.int(p.start, 'start', {min: 0, max: 100000});
  }
  if (validate.has(p, 'rows')) {
    qs.rows = validate.int(p.rows, 'rows', {min: 0, max: 50});
  }

  return qs;
}

Parse.Cloud.define('select', async (req) => {
  var qs = clean(req.params);
  rateLimit.check('global', 'select');
  var res;
  try {
    res = await request({url: solrURL(), qs: qs, timeout: 15000});
  } catch (e) {
    return fail(CODES.UPSTREAM, 'Search is not available');
  }

  return JSON.parse(res).response;
});

module.exports = {clean};
