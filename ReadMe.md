# Brainspell 2

Parse

Solr

Threejs

## Search by MeSH heading

`search.html?mesh=<heading>` lists the papers annotated with one MeSH heading, with the count, the
activation map and the export of a text search. URL-encode the name, for example
`Anticipation, Psychological`:

    search.html?mesh=Anticipation%2C%20Psychological

* The whole name must match, with the case and punctuation of MeSH: `Memory` does not match
  `Memory, Short-Term`.
* Narrower terms are not included: `mesh=Memory` does not list papers tagged only
  `Memory, Short-Term`.
* Renamed headings are equivalent: old names are mapped to current ones, both in the index and in
  the query (`server/data/mesh-renames.json`). The names stored with the articles do not change.
* All matches are equal, so no score is shown. The results are ordered by article id: the order is
  stable, but has no other meaning.
* Typing in the search box starts an ordinary text search (`?q=`).

### Setting up the index

The Solr schema is on the server, not in this repository. Do these steps in order. A push to
`master` deploys server and client together, so push the client change only after the backfill.

1. **Schema field.** First see how the schema of the `brainspell` core is managed, and check that it
   has no `MeSH` field yet:

       S=http://localhost:8983/solr/brainspell
       curl "http://localhost:8983/solr/admin/info/system"   # "mode": "std" or "solrcloud"
       curl "$S/config/schemaFactory"          # ClassicIndexSchemaFactory: edit schema.xml
       curl "$S/schema/fields/MeSH"            # should answer 404
       curl "$S/schema/fieldtypes/string"      # should be solr.StrField
       curl "$S/schema/uniquekey"              # should be id (results are sorted on it)

   With a managed, mutable schema:

       curl -X POST -H 'Content-Type: application/json' "$S/schema" --data-binary \
         '{"add-field": {"name": "MeSH", "type": "string", "multiValued": true, "indexed": true, "stored": true}}'

   With a classic `schema.xml`, add this line and reload the core:

       <field name="MeSH" type="string" multiValued="true" indexed="true" stored="true"/>

   Add the field before any document with `MeSH` is posted: otherwise Solr may guess a tokenised
   field, or refuse the document.
2. **Server code**, then restart Parse. All writers of Solr documents in this repository build them
   with `server/lib/solr.js`. A posted document replaces the stored one, so older copies of the
   scripts, and `admin/populate-solr.sh`, remove `MeSH`: do not run them.
3. **Backfill.** From `server/`, with `PARSE_URL`, `PARSE_APP_ID` and `PARSE_MASTER_KEY` set:

       node scripts/reindex-article.js --dry-run --backfill   # counts, writes nothing
       node scripts/reindex-article.js --backfill             # batches of 200 (--batch N)

   It posts every article of Parse, reports the number of failures and exits with status 1 if there
   are any. It can be run again. Compare the number of documents in Solr
   (`curl "$S/select?q=*:*&rows=0"`) with the number of articles in Parse, before and after.
4. **Client.** Then check a few headings: the count on the search page against a Parse count of the
   articles whose `Metadata.meshHeadings.name` is the current or an old name:

       curl -G "$PARSE_URL/classes/Articles" -H "X-Parse-Application-Id: $PARSE_APP_ID" \
         --data-urlencode 'where={"Metadata.meshHeadings.name":{"$in":["Biomarkers","Biological Markers"]}}' \
         -d count=1 -d limit=0
