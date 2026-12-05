// Posts a document to Solr's update handler (JSON update format, as admin/populate-solr.sh
// does). The URL comes from SOLR_UPDATE_URL; default is the local core.
// Every writer of Solr documents builds them with buildDoc(): a posted document replaces the
// stored one, so a writer that leaves out a field removes it.

const http = require('http');
const https = require('https');
const {URL} = require('url');
// MeSH descriptors renamed over the years: {old name: current name}
const RENAMED = require('../data/mesh-renames.json');

const DEFAULT_URL = 'http://localhost:8983/solr/brainspell/update?commit=true';
const TIMEOUT_MS = 10000;
const BATCH_TIMEOUT_MS = 60000;
const MAX_BYTES = 1024 * 1024;

let retryDelayMs = 500;

function updateUrl() {
  return process.env.SOLR_UPDATE_URL || DEFAULT_URL;
}

/**
 * The current name of a MeSH heading (the name itself when it was not renamed).
 * @param {string} name Heading
 * @returns {string} Current name
 */
function currentMeshName(name) {
  return Object.prototype.hasOwnProperty.call(RENAMED, name) ? RENAMED[name] : name;
}

/**
 * The MeSH field of an article: current heading names, without duplicates. The stored
 * Metadata.meshHeadings are not changed (tag votes match on the stored name).
 * @param {Object} [metadata] The article's Metadata
 * @returns {string[]} Names
 */
function meshNames(metadata) {
  const headings = metadata && Array.isArray(metadata.meshHeadings) ? metadata.meshHeadings : [];
  const names = headings.map((h) => h && h.name).filter((n) => typeof n === 'string' && n !== '');

  return Array.from(new Set(names.map(currentMeshName)));
}

/**
 * The Solr document of an article.
 * @param {{id: string, Title: string, Authors: string, Abstract: string, Metadata: Object}} a Article fields
 * @returns {{id: string, Title: string, Authors: string, Abstract: string, MeSH: string[]}} Solr document
 */
function buildDoc(a) {
  return {id: a.id, Title: a.Title, Authors: a.Authors, Abstract: a.Abstract, MeSH: meshNames(a.Metadata)};
}

function post(urlString, payload, timeout) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlString);
    } catch (e) {
      reject(new Error('bad Solr URL'));

      return;
    }
    const lib = url.protocol === 'http:' ? http : https;
    const body = Buffer.from(JSON.stringify(payload));
    const req = lib.request(url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'Content-Length': body.length},
      timeout: timeout
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) {
          req.destroy(new Error('response too large'));

          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve({status: res.statusCode, body: Buffer.concat(chunks).toString('utf8')}));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/**
 * Post documents once.
 * @param {Object[]} docs Solr documents
 * @param {number} timeout Milliseconds
 * @returns {Promise<boolean>} true when Solr accepted them
 */
async function tryPost(docs, timeout) {
  try {
    const res = await post(updateUrl(), docs, timeout);
    if (res.status < 200 || res.status > 299) {
      return false;
    }
    try {
      const json = JSON.parse(res.body);
      if (json && json.responseHeader && json.responseHeader.status !== undefined && json.responseHeader.status !== 0) {
        return false;
      }
    } catch (e) {
      // a 2xx answer that is not JSON is accepted
    }

    return true;
  } catch (e) {
    return false;
  }
}

async function withRetry(docs, timeout) {
  if (await tryPost(docs, timeout)) {
    return true;
  }
  await new Promise((r) => setTimeout(r, retryDelayMs));

  return tryPost(docs, timeout);
}

/**
 * Post one article to Solr, with one retry.
 * @param {{id: string, Title: string, Authors: string, Abstract: string, Metadata: Object}} article Article fields
 * @returns {Promise<boolean>} true when indexed
 */
function index(article) {
  return withRetry([buildDoc(article)], TIMEOUT_MS);
}

/**
 * Post several articles in one request, with one retry.
 * @param {Object[]} articles As for index()
 * @returns {Promise<boolean>} true when all were indexed
 */
function indexBatch(articles) {
  return withRetry(articles.map(buildDoc), BATCH_TIMEOUT_MS);
}

/**
 * Change the pause before the retry (for tests).
 * @param {number} ms Milliseconds
 * @returns {void}
 */
function setRetryDelay(ms) {
  retryDelayMs = ms;
}

module.exports = {index, indexBatch, buildDoc, meshNames, currentMeshName, setRetryDelay, DEFAULT_URL};
