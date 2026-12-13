"""Project the reviewed originals into practice prompts, examples and links."""
import re
from pathlib import Path

from extract import require


def read_rows(name, count):
    lines = Path(__file__).with_name(name).read_text(encoding="utf8").splitlines()
    rows = {}
    for i, line in enumerate(lines, 1):
        number, *fields = line.split("|")
        require(int(number) == i and fields[0], (name, i))
        rows[i] = fields
    require(len(rows) == count, name)
    return rows


def add_writing(packs):
    patterns = read_rows("pattern-practice.txt", 98)
    life = read_rows("life-practice.txt", 100)
    items = packs["patterns"]["items"] + packs["sentences"]["items"]
    by_concept = {}
    for item in items:
        number = item["origin"]["number"]
        if item["kind"] == "pattern":
            prompt, answer, example, explanation = patterns[number]
            require(explanation and not re.search(
                r"[A-Za-z()（）]|倒装|完成时|完成式|语序|从句|主句|时态|句首|比较级|动词|宾语|强调句",
                prompt), f"Pattern {number} gives away the structure")
            slots = [s.split("/") for s in re.findall(r"\[([^\]]+)\]", example)]
            frame = re.sub(r"\[[^\]]+\]", "____", example)
            require(slots and frame.count("____") == len(slots) and not re.search(r"[\[\]]", frame), number)
            sample = re.sub(r"\[([^\]]+)\]", lambda m: m[1].split("/")[0], example)
            sample = re.sub(r" \([^)]+\)([.!?]?)$", r"\1", sample)
            item.update(prompt=prompt, answer=answer, frame=frame, slots=slots, sample=sample,
                        explanation=explanation,
                        modes=["pattern", "structure"])
            by_concept[f"pattern:{number:03}"] = item
            item["related"] = []
        else:
            require(item["kind"] == "translation", item["id"])
            item["modes"] = ["translate"]
            if item["id"].startswith("sentences-"):
                explanation, *edits = life[number]
                item["explanation"] = explanation
                for key, text in zip(("answer", "alternative"), edits, strict=False):
                    if text:
                        item[key] = text
                if not item.get("hint"):
                    item["hint"] = {13:"sale", 31:"leftovers", 89:"inspire", 92:"sore throat",
                                    94:"had better"}[number]
                for key in ("answer", "alternative"):
                    require("/" not in item.get(key, ""), item["id"])
                # Additional links checked against the complete reference sentence.
                extra = {7:54, 16:13, 49:37, 64:2, 77:11}
                if number in extra:
                    item["concepts"].append(f"pattern:{extra[number]:03}")
            elif number == 1:
                item["alternative"] = ("Don’t sit with your legs crossed at the interview, "
                                       "or you’ll make a poor impression on the interviewer.")
            require(item["answer"] and item.get("hint") and item.get("explanation"), item["id"])

    for item in items:
        if item["kind"] != "translation":
            continue
        item["related"] = []
        item["core"] = []
        for key in dict.fromkeys(item["concepts"]):
            if not key.startswith("pattern:"):
                continue
            pattern = by_concept[key]
            item["core"].append(pattern["answer"])
            item["related"].append(pattern["id"])
            pattern["related"].append(item["id"])
