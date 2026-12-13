"""Align the answer handout by printed number, text, hint and page coordinates."""
import hashlib
import re

import pdfplumber

from extract import ROOT, require

DIGEST = "2b8604d99e28251af02fc3743372361401c91071ccfd0485a02cd7346b0c4587"
EDITORIAL = ROOT / "editorial"
DIFFERENCES = {
    43: "题册作人工语音技术，详解作人工智能语音技术，按详解及 AI 补全。",
    59: "详解中文脱漏了在字，沿用题册的在辩论赛中。",
    70: "详解把 Whether 展开为 Whether…or，练习保留较短提示。",
    81: "详解把 shortage 展开为 There is no shortage of，练习保留较短提示。",
    83: "详解改用逗号列举景物，练习沿用题册的顿号与和字。",
}


def read_key():
    files = [p for p in ROOT.glob("*.pdf") if hashlib.sha256(p.read_bytes()).hexdigest() == DIGEST]
    require(len(files) == 1, "Missing, changed or duplicate answer handout")
    with pdfplumber.open(files[0]) as pdf:
        pages = [page.extract_text(x_tolerance=1).splitlines() for page in pdf.pages]
    require(len(pages) == 9 and "答案详解" in pages[0][0], "Unexpected answer key layout")
    return dict(file=files[0].name, sha256=DIGEST, pages=pages)


def blocks(pages):
    rows = {}
    current = None
    for page, lines in enumerate(pages, 1):
        for line, text in enumerate(lines, 1):
            if (page, line) == (1, 1):
                continue
            match = re.match(r"^(\d+)\.", text)
            if match:
                current = int(match[1])
                require(current not in rows, f"Repeated answer number {current}")
                rows[current] = []
            require(current is not None, "Unexpected text before first answer")
            rows[current].append((page, line, text))
    return rows


def parse_block(lines, lengths):
    body = "\n".join(text for _, _, text in lines)
    header = re.match(r"^\d+\.\s*(.*?)[（(]\s*([a-zA-Z][^（）()]*?)[）)]\n", body, re.S)
    require(header, f"Malformed heading at {lines[0][:2]}")
    prompt = header[1].replace("\n", "").strip()
    hint = " ".join(header[2].split())
    start = header[0].count("\n")
    candidates = []
    for size in lengths:
        end = start + size
        require(size > 0 and end <= len(lines), (prompt, lengths))
        candidate = " ".join(text for _, _, text in lines[start:end])
        require(candidate.endswith((".", "?", "!")), ("Incomplete source sentence", candidate))
        candidates.append(candidate)
        start = end
    return dict(prompt=prompt, hint=hint, translations=candidates,
                notes=[s for _, _, s in lines[start:]],
                first=lines[0][:2], last=lines[-1][:2])


# Source-specific checks of our own reference sentences, not grading rules.
INFLECTIONS = {
    5: "motivated", 11: "occurred", 13: "appealed", 24: "it,associated",
    28: "feels", 34: "makes", 35: "considers", 41: "matters,before",
    47: "leaked", 48: "chances", 65: "comes to", 66: "the moment,featuring", 84: "owes",
}


def check_hint(n, hint, answer):
    expected = INFLECTIONS.get(n, hint).lower().replace("’", "'")
    sentence = answer.lower().replace("’", "'")
    for part in re.split(r"[,，;；]\s*", expected):
        pattern = r"\b" + r"\b.*?\b".join(re.escape(w) for w in part.split("…")) + r"\b"
        require(re.search(pattern, sentence), (n, part, "reference missing hint"))


def align(items, source):
    exercises = {x["number"]:x for x in items if x["section"] == "exercise"}
    answers = blocks(source["pages"])
    require(list(answers) == list(exercises), "Exercise and key numbering differ")
    differences = {}
    path = EDITORIAL / "translations.txt"
    seen = set()
    for line in path.read_text(encoding="utf8").splitlines():
        number, sizes, answer, explanation = line.split("|")
        n = int(number)
        require(n in exercises and n not in seen, number)
        seen.add(n)
        x = exercises[n]
        original = parse_block(answers[n], [int(size) for size in sizes.split(",")])
        for field in ("prompt", "hint"):
            if re.sub(r"\W", "", original[field]) != re.sub(r"\W", "", x[field]):
                require(n in DIFFERENCES, ("Prompt or hint mismatch", number))
                differences[n] = dict(reason=DIFFERENCES[n], originalPrompt=x["prompt"],
                                      originalHint=x["hint"], keyPrompt=original["prompt"],
                                      keyHint=original["hint"])
        require(answer.endswith((".", "?", "!")) and explanation and
                not re.search(r"[/…\u3400-\u9fff]|\.\.\.", answer), number)
        check_hint(n, x["hint"], answer)
        if n == 43:
            x["prompt"] = original["prompt"]
        x.update(answer=answer, explanation=explanation, status="self_assess",
                 answerSource={"source":"answerKey", **original})
    require(seen == set(answers) and set(differences) == set(DIFFERENCES), "Key coverage")
    return differences
