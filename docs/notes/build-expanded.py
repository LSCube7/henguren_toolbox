"""Build the first expansion from frozen textbook extracts and authored choices."""
import argparse
import hashlib
import json
import re
import subprocess
import unicodedata
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "src/assets/js/notes"
REVIEWED_AT = "2026-12-12"
BOOKS = {
    "必修上": ("required-upper", 7, "73ea07dc3a2c8bc3ccda4a8ba1630652960abbb5f7c77224d350608daffa118c", "e635902fe13148feda47872803ea3dc298509641aa3f342ba5598a1104010fe7"),
    "必修下": ("required-lower", 7, "4aaeb7f9fe340506eee378b9e63a254acddefe5c35333f9b2f113946dc281fc2", "b228cd12168cdf6455aae2ce2d02afc23d326a294f100b3f9fbc8c8ef9774fb6"),
    "选必上": ("selective-upper", 5, "8271427c8022ef74c7b167ed42a5b3302178488462957cf0068879ed418e60a5", "730bc6895463d46223204d6d54027530a75e33d541634c7d4daf0fa8a5e90e2c"),
    "选必中": ("selective-middle", 5, "2fde3af3d8a56b3bf27955dd52f1f2a6defb8d871c9144de912b50ce21a2895b", "efe51d7a6773eb16f15282c9ad4f94b92c2a3402b1e12791b9ceb8918999857c"),
    "选必下": ("selective-lower", 5, "c75aaf24df70f9e184939f6adeb8591a164a148e928900da35e4eeca22e90bb4", "7da9104e683d3378773969d46cc842b6fce8f83709a17c313a8aca02b334ac15"),
}
VISUAL_EXCEPTIONS = {
    ("mengyou-tianmu", 17): "印刷第60—61页跨页，已看版面核对原句；脚注在第60页。",
    ("yange-xing", 10): "印刷第126页版面可见“摐”，文本提取漏出该字；已看版面核对原句。",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def digest_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def read_json(path):
    return json.loads(path.read_bytes().decode("utf-8-sig"))


def canonical_annotation(annotation):
    return json.dumps(annotation, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def han(text):
    return re.sub(r"[^\u3400-\u9fff\U00020000-\U000323af]", "", unicodedata.normalize("NFKC", text))


def extract_pages(pdf, temp):
    views = []
    for flag in ("-layout", "-raw"):
        target = Path(temp) / (pdf.stem + flag + ".txt")
        subprocess.run(["pdftotext", "-q", "-enc", "UTF-8", flag, str(pdf), str(target)], check=True)
        views.append([han(page) for page in target.read_text(encoding="utf-8").split("\f")])
    return views


def parse_choices(path):
    works = {}
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("##"):
            continue
        if line.startswith("# "):
            book = line[2:]
            if book not in BOOKS:
                raise ValueError(f"Unknown book on line {line_number}: {book}")
            continue
        if line.startswith("@"):
            raw_index, work_id = line[1:].split()
            key = (book, int(raw_index), work_id)
            if key in works or not re.fullmatch(r"[a-z0-9-]+", work_id):
                raise ValueError(f"Invalid work on line {line_number}: {work_id}")
            works[key] = {}
            continue
        ordinal, answer, wrong1, wrong2, wrong3, rationale = (part.strip() for part in line.split("|"))
        ordinal = int(ordinal)
        if ordinal < 1 or ordinal in works[key] or not all((answer, wrong1, wrong2, wrong3, rationale)):
            raise ValueError(f"Invalid question on line {line_number}")
        works[key][ordinal] = ([answer, wrong1, wrong2, wrong3], rationale)
    return works


def verify_annotation(annotation, views, pdf_page, work_id, ordinal):
    sentence = annotation["sentence"].strip()
    term = annotation["term"]
    if annotation["needs_review"] is not False or sentence.count(term) != 1:
        raise ValueError(f"Unreviewed annotation or ambiguous highlight: {work_id}/{ordinal}")
    page_text = [pages[pdf_page - 1] for pages in views]
    if not any(han(annotation["source_note_definition"]) in page for page in page_text):
        raise ValueError(f"Footnote did not match the PDF: {work_id}/{ordinal}, PDF page {pdf_page}")
    if any(han(sentence) in page for page in page_text):
        review = "教材对应页的原句和完整脚注文字核对通过。"
    else:
        review = VISUAL_EXCEPTIONS.get((work_id, ordinal))
        if review is None:
            raise ValueError(f"Sentence did not match the PDF: {work_id}/{ordinal}, PDF page {pdf_page}")
    return sentence, review


def make_question(book, book_id, work_name, work_id, work_index, ordinal, annotation, views, offset, choices):
    labels, rationale = choices
    normalized = [re.sub(r"[\s，。！？、；：,.!?;:]", "", unicodedata.normalize("NFKC", label)) for label in labels]
    if len(set(normalized)) != 4:
        raise ValueError(f"Duplicate option: {work_id}/{ordinal}")
    page = annotation["textbook_page"]
    pdf_page = page + offset
    sentence, method = verify_annotation(annotation, views, pdf_page, work_id, ordinal)
    term = annotation["term"]
    start = sentence.index(term)
    target = {"text": term, "start": len(sentence[:start].encode("utf-16-le")) // 2,
              "end": len(sentence[:start + len(term)].encode("utf-16-le")) // 2}
    aid = f"{work_id}-a{ordinal:03}"
    note_id = f"{work_id}-p{page}-{annotation['source_note_label']}"
    definition = annotation["definition"]
    source_hash = digest(canonical_annotation(annotation))
    options = [
        {"id": f"{aid}-o{index + 1}", "text": label,
         "explanation": rationale if index == 0 else f"“{label}”不符合此处语境。{rationale}"}
        for index, label in enumerate(labels)
    ]
    rotation = ordinal % len(options)
    question = {
        "id": f"{work_id}-q{ordinal:03}",
        "revision": 1,
        "annotationId": aid,
        "noteId": note_id,
        "bookId": book_id,
        "book": book,
        "workId": work_id,
        "title": work_name,
        "sentence": sentence,
        "target": target,
        "options": options[rotation:] + options[:rotation],
        "correctOptionId": f"{aid}-o1",
        "explanation": rationale,
        "definition": definition,
        "sourceNoteTerm": annotation["source_note_term"],
        "sourceNoteDefinition": annotation["source_note_definition"],
        "textbookPage": page,
        "sourceNoteLabel": annotation["source_note_label"],
        "sourceHash": source_hash,
        "needsReview": False,
        "review": {"status": "approved", "reviewer": "Codex",
                   "reviewedAt": REVIEWED_AT, "basis": f"{book}印刷第{page}页（PDF第{pdf_page}页）。{method}答案及干扰项逐题编写；待所有者验收。"},
    }
    reference = {
        "annotationId": aid,
        "rawFile": f"raw/{book}.json",
        "rawPointer": f"/items/{work_index}/annotations/{ordinal - 1}",
        "term": term,
        "sourceHash": source_hash,
        "noteId": note_id,
        "disposition": "included",
        "pdfPage": pdf_page,
        "reason": method,
    }
    return question, reference


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--textbook-dir", type=Path, required=True, help="Directory containing the five original PDFs")
    parser.add_argument("--raw-dir", type=Path, default=OUT / "raw", help="Directory with the five frozen annotation JSON files")
    parser.add_argument("--check", action="store_true", help="Verify current output without writing")
    config = parser.parse_args()
    current_manifest = read_json(OUT / "manifest.json")
    if any(entry["version"] > 1 for entry in current_manifest):
        raise SystemExit("This checkout contains the reviewed bank. Use build-reviewed.py.")
    choices = parse_choices(Path(__file__).with_name("expanded-choices.txt"))
    seen_work_ids = {"lunyu-12"}
    seen_work_indexes = {("选必上", 0)}
    packs = {}
    raw_files = {}
    sources = []
    manifest = [next(entry for entry in current_manifest if entry["id"] == "lunyu-12")]
    existing_index = read_json(OUT / "source-index.json")
    references = [reference for reference in existing_index["annotations"] if reference["annotationId"].startswith("lunyu-12-")]
    with TemporaryDirectory() as temp:
        for book, (book_id, offset, raw_hash, pdf_hash) in BOOKS.items():
            pdf = config.textbook_dir / f"{book}.pdf"
            raw_name = f"{book}.json"
            raw_data = (config.raw_dir / raw_name).read_bytes()
            if digest(raw_data) != raw_hash or digest_file(pdf) != pdf_hash:
                raise ValueError(f"Source changed for {book}. Reconcile stable IDs and re-review before changing digests.")
            raw_files[OUT / "raw" / raw_name] = raw_data
            extracted = json.loads(raw_data.decode("utf-8-sig"))
            if extracted["book"] != book:
                raise ValueError(f"Unexpected book label: {extracted['book']}")
            views = extract_pages(pdf, temp)
            sources.append({"file": f"raw/{raw_name}", "sha256": raw_hash,
                            "textbook": extracted["source_pdf"], "textbookSha256": pdf_hash, "pdfPageOffset": offset})
            for (selected_book, work_index, work_id), authored in choices.items():
                if selected_book != book:
                    continue
                if work_id in seen_work_ids or (book, work_index) in seen_work_indexes:
                    raise ValueError(f"Duplicate work {book}/{work_index}/{work_id}")
                seen_work_ids.add(work_id)
                seen_work_indexes.add((book, work_index))
                work = extracted["items"][work_index]
                if len(authored) < 3:
                    raise ValueError(f"At least three reviewed questions are needed: {work['title']}")
                questions = []
                for ordinal, options in sorted(authored.items()):
                    question, reference = make_question(
                        book, book_id, work["title"], work_id, work_index, ordinal, work["annotations"][ordinal - 1], views, offset, options
                    )
                    questions.append(question)
                    references.append(reference)
                entry = {"id": work_id, "version": 1, "bookId": book_id, "book": book, "title": work["title"]}
                packed = json_bytes({"schemaVersion": 1, **entry, "questions": questions})
                packs[OUT / f"{work_id}.json"] = packed
                manifest.append({**entry, "questionCount": len(questions), "sha256": digest(packed)})
            if any((book, idx) not in seen_work_indexes for idx in range(len(extracted["items"]))):
                raise ValueError(f"Missing reviewed work from {book}")

    outputs = {
        **raw_files,
        **packs,
        OUT / "manifest.json": json_bytes(manifest),
        OUT / "source-index.json": json_bytes({**existing_index, "sources": sources, "annotations": references}),
    }
    for path, data in outputs.items():
        if config.check:
            if path.read_bytes() != data:
                raise ValueError(f"Generated content differs: {path.relative_to(ROOT)}")
        elif not path.exists() or path.read_bytes() != data:
            path.write_bytes(data)
    print(f"Verified {len(manifest)} works and {sum(entry['questionCount'] for entry in manifest)} questions.")


if __name__ == "__main__":
    main()
