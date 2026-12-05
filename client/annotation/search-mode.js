/**
 * The two searches of the search page: text (?q=) and MeSH heading (?mesh=). No DOM here.
 */

/** {mesh, query} from the URL parameters; mesh wins over q. query is "" when there is nothing to search. */
export const searchMode = (params) => {
  const mesh = params.get("mesh") || "";

  return mesh ? {mesh: true, query: mesh} : {mesh: false, query: params.get("q") || ""};
};

/** Parameters of the cloud function `select` for one page of the search. Only the ids and scores are needed. */
export const selectParams = ({mesh}, {q, start, rows}) => (mesh ?
  {mesh: q, fl: "score,id", start, rows} :
  {q, defType: "edismax", qf: "Abstract Title", fl: "score,id", "q.op": "OR", start, rows});

export const foundText = ({mesh, query}, n) => (mesh ? `${n} articles with the MeSH heading “${query}”` : `${n} articles found`);

/** The name of the search in the exported 3D model and its file name. */
export const exportLabel = ({mesh, query}) => (mesh ? `MeSH ${query}` : query);
