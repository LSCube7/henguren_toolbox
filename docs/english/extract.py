"""Read the eight pinned handouts. All coordinates are one-based."""
import hashlib
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

import pdfplumber

SOURCES = {
    "people": "2d662edd5af6e7a36e988717c8ce44be0daf16fcefa0d1a64a6e07f421145798",
    "formation": "643d87a67374d87fe5f3d0956502762d5d295734014e5ba42a43a00d842420b4",
    "daily": "2f1263dc962579242d60549ab92dd541284c3271ac8a27fabd30b43a4f6afe23",
    "names": "e0e3f75c06b8dd2e04c0d82a9e3f8d02a66a3c78634b628c5ac3372c4c31cd97",
    "conversion": "0045581c7221ab5d601fc0dd5e841dedf4ff337c68b0335c00865c1f25c06c99",
    "sentences": "c9d2a9d5700b1b558db00d87ad14858d3ed06a432fe7daee31efad9a465fcd76",
    "idioms": "d5b57d752dc34b4ac46839c6dce3271005a308cf19ad83774de1ec124271ac9f",
    "patterns": "6054aa83cd7f98fe7587288901f5cce4848ae0ea45963c563718c30a92094043",
}
CN = r"[\u3400-\u9fff]"
HINT = re.compile(r"\s*[（(]\s*([a-zA-Z][^()（）]*)[）)]\s*$")
ROOT = Path(__file__).resolve().parents[2] / "tmp/english-sources"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def compact(s):
    return " ".join(s.replace("\ufe0f", "").split())


def split_hint(prompt):
    match = HINT.search(prompt)
    return (prompt[:match.start()], match[1]) if match else (prompt, "")


def paragraphs(path):
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read("word/document.xml"))
    positions = {}
    for t, table in enumerate(root.iterfind(".//{*}tbl"), 1):
        for r, row in enumerate(table.findall("./{*}tr"), 1):
            for c, cell in enumerate(row.findall("./{*}tc"), 1):
                for p in cell.iterfind(".//{*}p"):
                    positions[p] = [t, r, c]
    result = {}
    for k, p in enumerate(root.iterfind(".//{*}p"), 1):
        parts = []
        for run in p.iterfind(".//{*}r"):
            for el in run:
                tag = el.tag.split("}")[-1]
                if tag == "t":
                    parts.append(el.text or "")
                elif tag in ("br", "tab"):
                    parts.append("\n" if tag == "br" else "\t")
        text = "".join(parts).strip()
        if text:
            data = {"text": text}
            if p.find("./{*}pPr/{*}numPr") is not None:
                data["numbered"] = True
            if p in positions:
                data["cell"] = positions[p]
            result[k] = data
    return result


class Source:
    def __init__(self, key, path, sha):
        self.key = key
        self.meta = dict(file=path.name, sha256=sha)
        self.items = []
        self.rows = {}
        if path.suffix == ".docx":
            self.rows = paragraphs(path)
            self.meta["paragraphs"] = self.rows

    def text(self, k):
        return self.rows[k]["text"]

    def add(self, section, number, kind, prompt, answer, refs, **fields):
        token = f"{self.key}-{section}-{number:03}"
        item = dict(id=token, source=self.key, section=section, number=number,
                    kind=kind, prompt=compact(prompt), answer=answer, **fields)
        if refs:
            item["paragraphs"] = refs
            for k in refs:
                self.rows[k].setdefault("usedBy", []).append(token)
        self.items.append(item)
        return item

    def vocabulary(self):
        headings = {
            "people": {1:"title", 2:"core", 213:"derived", 396:"extra"},
            "daily": {1:"title", 2:"exam", 130:"title", 131:"2023-2", 210:"2023-1",
                      291:"2022-2", 336:"2022-1", 393:"2021-2", 447:"2021-1", 491:"practice"},
            "names": {1:"title", 2:"rule", 3:"china", 21:"west", 31:"geography", 32:"note", 116:"society"},
        }[self.key]
        for k, data in self.rows.items():
            if k in headings:
                data["role"] = headings[k]
                if headings[k] not in ("title", "note", "rule"):
                    section = headings[k]
                continue
            text = data["text"]
            extra = {}
            if self.key == "people" and k == 349:
                en, zh = text.split("让", 1)
                zh = "让" + zh
                extra["issue"] = "英文在前，中文末尾疑似重复字，需核对条目归类"
            elif "\t" in text:
                zh, en = text.split("\t", 1)
            else:
                start = re.search(r"[A-Za-z]", text).start()
                zh, en = text[:start], text[start:]
            zh, hint = split_hint(compact(zh))
            if hint:
                extra["hint"] = hint
            en = compact(en)
            base = re.search(r"[（(]课标(.+?)[）)]$", en)
            if base:
                extra["base"] = base[1].strip()
                en = en[:base.start()].strip()
            note = re.search(r"\s*[（(]("+CN+r".+?)[）)]$", en)
            if note:
                extra["note"] = note[1]
                en = en[:note.start()].strip()
            self.add(section, k, "expression", zh, en, [k], **extra)

    def sentences(self):
        groups = []
        for k, row in self.rows.items():
            if k == 1:
                row["role"] = "title"
                continue
            if row.get("numbered"):
                groups.append([])
            groups[-1].append(k)
        for n, refs in enumerate(groups, 1):
            lines = [compact(s) for k in refs for s in self.text(k).splitlines() if s.strip()]
            zh, hint = split_hint(lines[0])
            require(len(lines) >= 2 and re.search(CN, zh), f"sentence {n}: {lines}")
            fields = {"hint": hint} if hint else {}
            if n == 21:
                require(len(lines)==3 and lines[2].startswith("The alarm"), lines)
                fields["alternative"] = lines[2]
            elif len(lines) > 2:
                fields["note"] = "\n".join(lines[2:])
            self.add("life", n, "translation", zh, lines[1], refs, **fields)

    def forms(self):
        # Only the answer-key paragraphs are indexed here. Question numbers
        # restart across sections. Explanation numbering can also be local.
        keys = {
            "conversion": [13,36,60,84,107,129,150,173,197,222],
            "warmup": [62,77,92,105],
            "practice": [485,512,541,570,597],
        }
        if self.key == "conversion":
            self.form_section("conversion", keys["conversion"], 1, 230)
            return
        self.form_section("warmup", keys["warmup"], 13, 118)
        self.form_section("practice", keys["practice"], 473, 608)
        for n, answer in numbered_answers(self.text(468)).items():
            k = 437 + n
            self.add("quiz", n, "form", re.sub("_+", "____", self.text(k)),
                     [[answer]], [k,468], keyParagraph=468)
        # Reference material is not a set of scored questions. Preserve
        # examples, cell coordinates and explanations as separate sections.
        for start, end, section in [(121,124,"overview"),(125,211,"suffix"),
                                    (212,272,"prefix"),(273,352,"conversion"),(353,435,"compound")]:
            refs = [k for k in self.rows if start <= k <= end]
            self.add(section, start, "reference", self.text(start), None, refs,
                     units=self.reference_units(refs))
        for k, row in self.rows.items():
            if k < 13:
                row["role"] = "front-matter"
            elif "usedBy" not in row:
                require(row["text"] in ("【答案】","参考答案：","词性转换","（一）写出相应词性",
                        "当堂知识检测","课后巩固提高","一、词性转换"), (k,row["text"][:30]))
                row["role"] = "heading"

    def reference_units(self, refs):
        # Keep merged cells with their original category. A table heading
        # or an example that continues on the next line isn't a new rule.
        units = []
        for k in refs:
            text = self.text(k)
            cell = self.rows[k].get("cell")
            if cell:
                starts = cell[2] == 1
            else:
                starts = (k in {121,123,125,212,273,303,353,356,387,412,425}
                          or re.match(r"^(?:\d）|-|[a-z]+-(?=[ ;(\[]))", text))
            if starts:
                units.append({"title":text, "paragraphs":[]})
            units[-1]["paragraphs"].append(k)
        return units

    def form_section(self, section, key_rows, start, end):
        keys = {}
        ordered = list(self.rows)
        for k in key_rows:
            answers = numbered_answers(self.text(k))
            for j, (n, value) in enumerate(answers.items(), 1):
                exp = ordered[ordered.index(k)+j]
                text = self.text(exp)
                label = int(re.match(r"^(?:【.+?】)?(\d+)．", text)[1])
                expected = j if self.key == "conversion" and k == 107 else n
                require(label == expected and n not in keys, (section,n,exp))
                keys[n] = (value, k, exp)
        ignore = set(key_rows) | {v[2] for v in keys.values()}
        for k in ordered:
            if k in ignore or not start <= k <= end:
                continue
            text = self.text(k)
            q = re.match(r"^(\d+)．(.+)", text, re.S)
            if not q:
                if self.key == "conversion":
                    require(text in ("【答案】","词性转换","词性转换专练"), (k,text[:40]))
                    self.rows[k]["role"] = "heading"
                continue
            n = int(q[1])
            value, key, exp = keys.pop(n)
            prompt = re.sub(r"_{2,}| {4,}", "____", q[2])
            answers = [s.split("/") for s in value.split()]
            require(prompt.count("____")==len(answers), (k, prompt, answers))
            initials = [re.search(r"\b([a-z])$", part) for part in prompt.split("____")[:-1]]
            hints = [m[1] if m else "" for m in initials]
            require(all(all(w.startswith(h) for w in words) for h, words in zip(hints, answers)), k)
            self.add(section, n, "form", prompt, answers, [k,key,exp], initials=hints,
                     keyParagraph=key, explanationParagraph=exp)
        require(not keys, (section, keys))

    def pdf(self, path):
        with pdfplumber.open(path) as pdf:
            pages = [p.extract_text(x_tolerance=1, y_tolerance=3).splitlines() for p in pdf.pages]
        self.meta["pages"] = pages
        for page, lines in enumerate(pages, 1):
            section = "idiom" if self.key == "idioms" else "pattern" if page<=3 else "exercise"
            starts = [j for j,s in enumerate(lines) if re.match(r"^\d+\.",s)]
            require(starts and starts[0] <= 1, (page,starts))
            last = len(lines) - int(lines[-1].isdigit())
            for first, end in zip(starts, starts[1:]+[last]):
                body = compact(re.sub(r"(?<=[一-龥])\n(?=[一-龥])", "", "\n".join(lines[first:end])))
                number, text = body.split(".",1)
                fields = dict(page=page, lines=[first+1,end])
                prompt, answer = text.strip(), None
                if section == "idiom":
                    prompt = re.sub(r"(?<=[一-龥]) (?=[一-龥])", "", prompt)
                    parts = re.split(r"[ ：]", prompt, maxsplit=1)
                    prompt, answer = parts[0], parts[1].strip()
                    if number == "224" and answer.endswith("life225."):
                        answer = answer.removesuffix("225.")
                        fields["edit"] = "去除页末重复的下一题编号 225."
                    if int(number) in SUPPLEMENTS:
                        marker, zh = SUPPLEMENTS[int(number)]
                        answer, tail = answer.split(marker, 1)
                        answer = answer.strip()
                        self.add("supplement", int(number), "expression", zh,
                                 tail.strip(" ：:]"), [], **fields,
                                 parent=f"idioms-idiom-{int(number):03}")
                elif section == "exercise":
                    prompt, fields["hint"] = split_hint(prompt)
                    require(fields["hint"], body)
                self.add(section, int(number), {"pattern":"pattern", "exercise":"translation",
                         "idiom":"expression"}[section], prompt, answer, [], **fields)


SUPPLEMENTS = {
    106: ("[不尽如人意", "不尽如人意"),
    117: ("表里不一/两面三刀", "表里不一/两面三刀"),
    187: ("适得其反", "适得其反"),
    200: ("善解人意", "善解人意"),
    246: ("[cf. 锦上添花", "锦上添花"),
    278: ("愁眉不展", "愁眉不展"),
    300: ("cf. 一拍即合", "一拍即合"),
}


def numbered_answers(text):
    markers = list(re.finditer(r"(\d+)[．.]",text))
    out = {}
    for i,m in enumerate(markers):
        end = markers[i+1].start() if i+1<len(markers) else len(text)
        require(int(m[1]) not in out, text)
        out[int(m[1])] = compact(text[m.end():end])
    return out


def extract():
    inputs = {}
    for p in ROOT.iterdir():
        if p.suffix not in (".docx",".pdf") or p.name.startswith("~$"):
            continue
        sha = hashlib.sha256(p.read_bytes()).hexdigest()
        inputs[sha] = (p,sha)
    sources = {}
    for key,digest in SOURCES.items():
        require(digest in inputs, f"{key}: source missing or changed, verify edition before importing")
        p,sha = inputs[digest]
        src = Source(key,p,sha)
        if p.suffix == ".pdf":
            src.pdf(p)
        elif key in ("formation","conversion"):
            src.forms()
        elif key == "sentences":
            src.sentences()
        else:
            src.vocabulary()
        sources[key] = src
    return sources
