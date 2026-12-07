"""Build the authored corpus, verify each passage, and prepare optional ingestion fixtures."""
import argparse
import json
import textwrap
from pathlib import Path

import pymupdf
from reportlab.lib.pagesizes import A5
from reportlab.pdfgen.canvas import Canvas


ROOT = Path(__file__).resolve().parent


def write_pdf(path, title, pages):
    path.parent.mkdir(exist_ok=True, parents=True)
    canvas = Canvas(str(path), pagesize=A5, invariant=1)
    canvas.setTitle(title)
    width, height = A5
    for page in pages:
        canvas.setFillColorRGB(0.08, 0.27, 0.30)
        canvas.rect(0, height - 65, width, 65, stroke=0, fill=1)
        canvas.setFillColorRGB(1, 1, 1)
        canvas.setFont("Helvetica", 13)
        canvas.drawString(30, height - 39, title)
        canvas.setFillColorRGB(0.10, 0.16, 0.18)
        canvas.setFont("Helvetica-Bold", 18)
        canvas.drawString(30, height - 110, page["heading"])
        canvas.setFont("Helvetica", 12)
        for i, line in enumerate(textwrap.wrap(page["passage"], 52)):
            canvas.drawString(30, height - 145 - 19*i, line)
        canvas.setFont("Helvetica", 10)
        canvas.drawRightString(width - 30, 28, str(page["page"]))
        canvas.showPage()
    canvas.save()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ingestion", action="store_true")
    args = parser.parse_args()
    corpus = json.loads((ROOT / "corpus.json").read_text())
    verified = 0
    for doc in corpus:
        path = ROOT / "pdfs" / (doc["id"] + ".pdf")
        write_pdf(path, doc["title"], doc["pages"])
        with pymupdf.open(path) as pdf:
            assert len(pdf) == len(doc["pages"])
            for query in doc["questions"]:
                for evidence in query["relevance"]:
                    page = pdf[evidence["page"] - 1]
                    assert evidence["passage"] in " ".join(page.get_text().split()), query["id"]
                verified += 1
    print(f"Verified {verified} passage judgments across {len(corpus)} PDFs")
    if args.ingestion:
        for count in (5, 10, 25, 50, 100):
            pages = [
                {**corpus[i % len(corpus)]["pages"][i % 8], "page": i + 1}
                for i in range(count)
            ]
            write_pdf(ROOT.parent / ".local" / "ingestion" / f"{count}.pdf", "Ingestion fixture", pages)


if __name__ == "__main__":
    main()
