function evidenceRanks(hits, query, userId, documentId) {
  return query.relevance.map(evidence => hits.findIndex(hit =>
    String(hit.userId) === String(userId) && String(hit.documentId) === String(documentId) &&
    hit.chunkIndex === evidence.chunkIndex && hit.pageNumber === evidence.page &&
    hit.text.replace(/\s+/g, " ").includes(evidence.passage)) + 1);
}

function retrievalQuality(rows) {
  if (!rows.length) throw new Error("At least one evaluated question is required");
  const average = fn => rows.reduce((sum, row) => sum + fn(row), 0) / rows.length;
  const hit = k => average(row => Number(row.ranks.some(rank => rank > 0 && rank <= k)));
  return {
    hit1: hit(1), hit3: hit(3), hit5: hit(5),
    recall5: average(row => row.ranks.filter(rank => rank > 0 && rank <= 5).length / row.ranks.length),
    mrr: average(row => Math.max(0, ...row.ranks.filter(Boolean).map(rank => 1 / rank)))
  };
}
module.exports = { evidenceRanks, retrievalQuality };
