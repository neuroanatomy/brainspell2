import test from "node:test";
import assert from "node:assert/strict";
import {searchMode, selectParams, foundText, exportLabel} from "../annotation/search-mode.js";

const mode = (search) => searchMode(new URLSearchParams(search));

test("search mode: ?q= sends the same text search as before", () => {
  const m = mode("?q=working+memory");
  assert.deepEqual(m, {mesh: false, query: "working memory"});
  assert.deepEqual(selectParams(m, {q: m.query, start: 50, rows: 50}),
    {q: "working memory", defType: "edismax", qf: "Abstract Title", fl: "score,id", "q.op": "OR", start: 50, rows: 50});
  assert.equal(foundText(m, 3), "3 articles found");
  assert.equal(exportLabel(m), "working memory");
  assert.deepEqual(mode(""), {mesh: false, query: ""});
});

test("search mode: ?mesh= is decoded and sent as mesh on every page", () => {
  for (const name of ["Anticipation, Psychological", "Cocaine-Related Disorders", "3' Untranslated Regions", "A/B (C) & D+E"]) {
    assert.equal(mode(`?mesh=${encodeURIComponent(name)}`).query, name);
  }
  const m = mode("?mesh=Motivation&q=ignored");
  assert.deepEqual(m, {mesh: true, query: "Motivation"});
  assert.deepEqual(selectParams(m, {q: m.query, start: 100, rows: 50}), {mesh: "Motivation", fl: "score,id", start: 100, rows: 50});
  assert.equal(foundText(m, 2), "2 articles with the MeSH heading “Motivation”");
  assert.equal(exportLabel(m), "MeSH Motivation");
});
