# Retrieval evaluation

**Keyword baseline measured on 7 December 2026. Vector and hybrid comparison pending.** Five authored engineering and operations handbooks contain 40 pages and 30 labeled questions. Each handbook has six answer-bearing pages and two distractor pages. Topics cover sensors, library circulation, telemetry, irrigation and imaging. Questions include counts, paraphrases, technical behavior and reasoning about a procedure. These controlled short documents do not establish accuracy on long academic papers.

Each record includes a stable document identifier, question, expected answer, evidence passage, one-based PDF page and zero-based chunk index. The assistant authored and reviewed the pairs against the source text. A PDF extraction check verified every passage on its labeled page, and the application's own parser and chunker matched all 30 labeled chunks. Each judgment currently has one relevant chunk. Independent human review is outstanding. [Corpus and judgments](../evaluation/corpus.json)

The fixture PDFs are [Sensor bench](../evaluation/pdfs/sensor.pdf), [Library circulation](../evaluation/pdfs/library.pdf), [Telemetry relay](../evaluation/pdfs/telemetry.pdf), [Greenhouse irrigation](../evaluation/pdfs/greenhouse.pdf) and [Imaging bench](../evaluation/pdfs/imaging.pdf).

| Method | Hit@1 | Hit@3 | Hit@5 | Recall@5 | MRR | Mean / P95 retrieval latency |
|---|---|---|---|---|---|---|
| Vector only | Pending | Pending | Pending | Pending | Pending | Pending |
| MongoDB keyword | 73.33% (22/30) | 100% (30/30) | 100% (30/30) | 100% | 0.8667 | Pending |
| Hybrid RRF | Pending | Pending | Pending | Pending | Pending | Pending |
| Hybrid RRF + MiniLM | Pending | Pending | Pending | Pending | Pending | Pending |

Run `node evaluation/keyword-baseline.js` with the dedicated MongoDB server on 27027 to reproduce the lexical baseline. It builds the real text index in a fresh database, parses all PDFs through the production parser, validates the labeled chunks and runs the production keyword query on each question. It stores only the fields required for lexical search. Of the 30 questions, 22 placed the supporting passage first and eight placed it second. Each document has eight short chunks and questions target a known document. This limits how far the result generalizes. No generation or timing ran in this experiment. MongoDB rejected live vector retrieval, so improvement over vector search remains pending. [Per-question output](keyword-baseline.json)

**Method.** After a successful smoke test and workload approval, run `node performance-testing/run-local.js retrieval`. The runner ingests all five PDFs under a new test user, waits for vector index visibility, rotates method order, and evaluates the same 30 judgments for every method. Relevance requires matching owner, document, chunk index, page and normalized supporting passage. Each call includes its method's embedding, database and reranking time as applicable. MRR uses the returned ranking, capped at ten candidates. The JSON report records individual ranks and elapsed time. It computes 100 × (reranked Hit@5 − vector Hit@5) percentage points. The supplied PDFs can be rebuilt with `python evaluation/build_pdfs.py` using reportlab and pymupdf.

**Interview question. Why use two search methods?** Embeddings encode a passage and a question as vectors. Cosine similarity measures alignment of their directions. This can match paraphrases. Lexical search can find unusual terms such as a cabinet name. RRF adds 1/(60 + rank) for each list in which a passage appears. A cross-encoder reads the question and each candidate passage together to refine their order. That extra inference trades time for potentially better ranking. Only this comparison can establish the tradeoff on the dataset.

**How to read the scores.** Hit@3 counts questions with at least one relevant result in the first three. Recall@5 measures the fraction of all known relevant chunks in the first five. With one relevant chunk per question, Hit@5 and Recall@5 coincide. A first relevant chunk at rank 2 contributes 1/2 to MRR. Retrieval relevance says whether evidence was found. Answer accuracy requires independently grading the generated answer against the expected answer and judging whether its citations support it. No generated-answer accuracy score is available.
