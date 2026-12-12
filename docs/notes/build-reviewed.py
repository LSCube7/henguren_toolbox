"""Rebuild the five-book review from the frozen JSON, reviewed exceptions and authored choices."""
import argparse
import json
from collections import Counter
from pathlib import Path
import re
import runpy

HERE = Path(__file__).resolve().parent
previous = runpy.run_path(str(HERE / "build-expanded.py"))
OUT = previous["OUT"]
digest = previous["digest"]
read_json = previous["read_json"]
json_bytes = previous["json_bytes"]
han = previous["han"]
canonical_annotation = previous["canonical_annotation"]
parse_choices = previous["parse_choices"]

REVIEWED_AT = "2026-12-12"
ALIAS = re.compile(r"^(?:同|通|一作|读作)\s*[“‘「].+?[”’」][。．.!！]?$")
SOURCE_FIELDS = ("sentence", "term", "definition", "source_note_definition", "source_note_term", "source_note_label")


def source_reference(entry, source, work_index, ordinal, annotation):
    return {
        "annotationId": f"{entry['id']}-a{ordinal:03}",
        "rawFile": source["file"],
        "rawPointer": f"/items/{work_index}/annotations/{ordinal - 1}",
        "term": annotation["term"],
        "sourceHash": digest(canonical_annotation(annotation)),
        "noteId": f"{entry['id']}-p{annotation['textbook_page']}-{annotation['source_note_label']}",
    }


def review_question(entry, annotation, reference, ordinal, exception, authored):
    sentence = exception.get("sentence", annotation["sentence"].strip())
    target = exception.get("target", annotation["term"])
    occurrences = [m.start() for m in re.finditer(re.escape(target), sentence)]
    occurrence = exception.get("occurrence")
    if occurrence is None and len(occurrences) == 1:
        occurrence = 1
    if occurrence is None or not 1 <= occurrence <= len(occurrences):
        raise ValueError(f"Unresolved highlight: {reference['annotationId']}")
    start = len(sentence[:occurrences[occurrence - 1]].encode("utf-16-le")) // 2
    end = start + len(target.encode("utf-16-le")) // 2
    definition = annotation["definition"]
    prompt = exception.get("promptKind")
    if not prompt and ALIAS.fullmatch(definition.strip()):
        prompt = "character"
    if not prompt and len(han(target)) >= 6 and re.search(r"[，；、]", target):
        prompt = "sentence"

    explanation = definition
    question = {
        "id": f"{entry['id']}-q{ordinal:03}",
        "revision": 1,
        "annotationId": reference["annotationId"],
        "noteId": reference["noteId"],
        "bookId": entry["bookId"],
        "book": entry["book"],
        "workId": entry["id"],
        "title": entry["title"],
        "sentence": sentence,
        "target": {"text": target, "start": start, "end": end},
    }
    if prompt:
        question["promptKind"] = prompt
    if authored:
        texts, explanation = authored
        if len({re.sub(r"[\s，。！？、；：,.!?;:]", "", option) for option in texts}) != 4:
            raise ValueError(f"Non-unique options: {question['id']}")
        options = [
            {"id": f"{reference['annotationId']}-o{i}", "text": label,
             "explanation": explanation if i == 1 else f"“{label}”与本句语境不符。{explanation}"}
            for i, label in enumerate(texts, 1)
        ]
        rotation = ordinal % len(options)
        question.update(options=options[rotation:] + options[:rotation], correctOptionId=options[0]["id"])
    page = annotation["textbook_page"]
    provenance = f"{entry['book']}印刷第{page}页。{reference['reason']}"
    if authored:
        provenance += "答案及干扰项逐题编写。"
    return {
        **question,
        "explanation": explanation,
        "definition": definition,
        "sourceNoteTerm": annotation["source_note_term"],
        "sourceNoteDefinition": annotation["source_note_definition"],
        "textbookPage": page,
        "sourceNoteLabel": annotation["source_note_label"],
        "sourceHash": reference["sourceHash"],
        "needsReview": False,
        "review": {"status": "approved", "reviewer": "Codex", "reviewedAt": REVIEWED_AT,
                   "basis": provenance + "待所有者验收。"},
    }


def index_pack(entry, data, catalog, revisions):
    key = f"{entry['id']}@{entry['version']}"
    pack = json.loads(data)
    if key in catalog or digest(data) != entry["sha256"] or (pack["id"], pack["version"]) != (entry["id"], entry["version"]):
        raise ValueError(f"Unexpected or modified pack: {key}")
    questions = {}
    for q in pack["questions"]:
        suffix = q["id"].removeprefix(entry["id"] + "-q")
        if not re.fullmatch(r"[0-9]{3}", suffix) or suffix in questions or q["revision"] < 1:
            raise ValueError(f"Invalid question ID or revision: {q['id']}")
        previous = revisions.get(q["id"])
        if previous and q != previous and q["revision"] <= previous["revision"]:
            raise ValueError(f"Question revision reused: {q['id']}")
        revisions[q["id"]] = q
        # Match the stable option ordering used by saved attempts. The setup
        # screen can count pending answers without downloading question text.
        ids = sorted(option["id"] for option in q.get("options", []))
        questions[suffix] = [q["revision"], ids.index(q["correctOptionId"]) if ids else None]
    catalog[key] = questions


def review_pack(entry, source, work, work_index, prior_references, exceptions, authored, revisions):
    path = OUT / f"{entry['id']}.json"
    pack = read_json(path)
    previous_questions = {q["annotationId"]: q for q in pack["questions"]}
    questions = []
    references = []
    used_exceptions = set()
    used_choices = set()
    for ordinal, annotation in enumerate(work["annotations"], 1):
        fresh = source_reference(entry, source, work_index, ordinal, annotation)
        aid = fresh["annotationId"]
        prior = prior_references.get(aid)
        if prior and any(prior[key] != fresh[key] for key in ("rawFile", "rawPointer", "sourceHash")):
            raise ValueError(f"Source changed: {aid}")
        if prior and prior["disposition"] == "included" and "reviewMethod" not in prior:
            questions.append(previous_questions[aid])
            references.append(prior)
            continue
        if annotation["needs_review"] is not False or not all(annotation[field].strip() for field in SOURCE_FIELDS):
            raise ValueError(f"Incomplete annotation: {aid}")
        if han(annotation["definition"]) not in han(annotation["source_note_definition"]):
            raise ValueError(f"Definition no longer aligns with the original footnote: {aid}")
        exception = exceptions.get(str(ordinal), {})
        if exception:
            used_exceptions.add(str(ordinal))
        reason = exception.get("reason", "核对来源 JSON 的原句、目标词和完整脚注。")
        method = exception.get("method", "json")
        if method not in ("json", "pdf", "pdf-visual"):
            raise ValueError(f"Unknown review method: {aid}")
        reference = {
            **fresh,
            "reviewMethod": method,
            "disposition": "deferred" if "exclude" in exception else "included",
            "reason": exception.get("exclude", reason),
        }
        if method != "json":
            reference["pdfPage"] = annotation["textbook_page"] + source["pdfPageOffset"]
        if "exclude" not in exception:
            if ordinal in authored:
                used_choices.add(ordinal)
            question = review_question(entry, annotation, reference, ordinal, exception, authored.get(ordinal))
            if "sentence" in exception or "target" in exception or "occurrence" in exception:
                reference["displayOverride"] = {
                    key: exception[key] for key in ("sentence", "target", "occurrence") if key in exception
                }
            questions.append(question)
        references.append(reference)
    if used_exceptions != set(exceptions) or used_choices != set(authored):
        raise ValueError(f"Unused review data: {entry['id']}")
    if not questions:
        raise ValueError(f"Empty reviewed pack: {entry['id']}")
    for question in questions:
        previous = revisions.get(question["id"])
        if previous:
            question["revision"] = previous["revision"]
            if question != previous:
                question["revision"] += 1
    packed = pack | {"questions": questions}
    if packed == pack:
        data = path.read_bytes()
    else:
        packed["version"] = pack["version"] + 1
        data = json_bytes(packed)
    manifest_entry = entry | {
        "version": packed["version"], "bytes": len(data), "questionCount": len(questions),
        "choiceCount": sum("options" in question for question in questions), "sha256": digest(data),
    }
    counts = Counter(ref["disposition"] for ref in references)
    return manifest_entry, references, data, counts["deferred"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify current output without writing")
    config = parser.parse_args()
    manifest = read_json(OUT / "manifest.json")
    history = read_json(OUT / "history.json")
    catalog, revisions = {}, {}
    for entry in history:
        path = OUT / f"{entry['id']}.v{entry['version']}.json"
        index_pack(entry, path.read_bytes(), catalog, revisions)
    for entry in manifest:
        index_pack(entry, (OUT / f"{entry['id']}.json").read_bytes(), catalog, revisions)
    entries = {(entry["book"], entry["title"]): entry for entry in manifest}
    index = read_json(OUT / "source-index.json")
    prior_references = {reference["annotationId"]: reference for reference in index["annotations"]}
    exceptions = read_json(HERE / "reviewed-exceptions.json")
    choices = parse_choices(HERE / "reviewed-choices.txt")
    next_entries = {}
    references = []
    outputs = {}
    report = ["# 五册课下注释逐篇覆盖", "",
              "| 书册 | 篇目 | 原始注释 | 主动回忆 | 选择辨义 | 暂缓 |", "| --- | --- | ---: | ---: | ---: | ---: |"]
    for source in index["sources"]:
        raw_data = (OUT / source["file"]).read_bytes()
        if digest(raw_data) != source["sha256"]:
            raise ValueError(f"Original JSON changed: {source['file']}")
        book = read_json(OUT / source["file"])
        counts = Counter()
        for work_index, work in enumerate(book["items"]):
            entry = entries[(book["book"], work["title"])]
            work_id = entry["id"]
            result, reviewed, data, deferred = review_pack(
                entry, source, work, work_index, prior_references, exceptions.pop(work_id, {}),
                choices.pop((book["book"], work_index, work_id), {}), revisions
            )
            if result["version"] != entry["version"]:
                archive = OUT / f"{work_id}.v{entry['version']}.json"
                old = (OUT / f"{work_id}.json").read_bytes()
                if archive.exists() and archive.read_bytes() != old:
                    raise ValueError(f"Cannot overwrite archived version: {archive}")
                outputs[archive] = old
                history.append(entry)
                index_pack(result, data, catalog, revisions)
            next_entries[work_id] = result
            references.extend(reviewed)
            outputs[OUT / f"{work_id}.json"] = data
            quantities = [len(reviewed), result["questionCount"], result["choiceCount"], deferred]
            report.append(f"| {book['book']} | {work['title']} | {' | '.join(map(str, quantities))} |")
            counts.update(dict(zip(("raw", "recall", "choice", "deferred"), quantities)))
        print(f"{book['book']}: {len(book['items'])} works, {counts['raw']} annotations, "
              f"{counts['recall']} recall, {counts['choice']} choice, {counts['deferred']} deferred")
    if exceptions or choices or len(next_entries) != len(manifest):
        raise ValueError("Source index, manifest and reviewed data do not describe the same set of works")
    outputs[OUT / "history.json"] = json_bytes(history)
    outputs[OUT / "catalog.json"] = (json.dumps(catalog, sort_keys=True, separators=(",", ":")) + "\n").encode()
    outputs[OUT / "manifest.json"] = json_bytes([next_entries[entry["id"]] for entry in manifest])
    outputs[OUT / "source-index.json"] = json_bytes(index | {"annotations": references})
    outputs[HERE / "reviewed-coverage.md"] = ("\n".join(report) + "\n").encode("utf-8")
    for path, data in outputs.items():
        if path.exists() and path.read_bytes() == data:
            continue
        if config.check:
            raise ValueError(f"Generated content differs: {path}")
        path.write_bytes(data)


if __name__ == "__main__":
    main()
