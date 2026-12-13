"""Build immutable, independently versioned runtime packs from the reviewed inventory."""
import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from copy import deepcopy

from build import compile_data
from extract import require
from writing import add_writing

DEST = Path(__file__).resolve().parents[2] / "src/assets/js/english"
# Bit positions are part of the public manifest, shared with english-quiz.ts.
MODES = ["recall", "choice", "spell", "form", "multi", "pattern", "structure", "translate"]
# Use disjoint meanings from a small, vetted pool for each subject. No
# automatically generated near-synonyms, antonym substitutions or fragments.
BANKS = {
    "daily": [
        "draw the curtains", "plant trees", "book tickets online", "play the violin",
        "gain weight", "row a boat", "buy some flour", "wear a scarf", "go camping",
        "build the canal", "land safely", "turn the TV down", "use paper money",
        "a parking permit", "the school canteen", "a piece of music", "sports centre",
        "digital technology", "weight-loss pills", "reference books", "fitness facilities",
        "coffee cup", "online payment", "space station", "social media", "wall clock",
    ],
    "people": [
        "astronaut", "dentist", "baker", "photographer", "librarian", "electrician",
        "architect", "lawyer", "pilot", "farmer", "cashier", "tailor", "chemist",
        "plumber", "receptionist", "dancer", "programmer", "mechanic", "translator",
        "sailor", "accountant", "painter", "hairdresser", "soldier", "gardener",
    ],
    "names": [
        "satellite", "telescope", "earthquake", "geography", "astronomy", "typhoon",
        "drought", "valley", "tide", "glacier", "atmosphere", "the South Pole",
        "the Spring Festival", "the Lantern Festival", "the Dragon Boat Festival",
        "the Mid-Autumn Festival", "National Day", "Christmas Day", "New Year’s Day",
        "Valentine’s Day", "Teachers’ Day", "Halloween", "Easter",
    ],
    "idioms": [
        "safe and sound", "have mixed feelings", "a golden rule", "be in short supply",
        "stick to one’s own opinion", "stay awake all night", "hold different opinions",
        "be in low spirits", "the icing on the cake", "change one’s mind", "keep pace with",
        "waste one’s life", "leave without saying goodbye", "hit it off with someone",
        "find fault with others", "have many talents", "be full of energy",
    ],
}
PREPOSITIONS = set("on in at with from during under despite before after since against regardless according due by to for".split())
CONTEXTS = [
    "in the park", "on rainy days", "before the earthquake", "during the Spring Festival",
    "in court", "in the gym", "at the airport", "on the way home", "after the concert",
    "in the library", "at the foot of the mountain", "in the Tang Dynasty",
]
# Alternatives are complete answers, not literal expansions of slash notation.
SPELLINGS = {
    "sister in law":["sister-in-law"], "inn-keeper":["innkeeper"],
    "April Fool’s Day":["April Fools’ Day"], "the Qing Ming Festival":["Qingming Festival","the Qingming Festival"],
    "the sitting room":["sitting room","living room","the living room"],
    "neighbor":["neighbour"], "organizer":["organiser"], "traveler":["traveller"],
    "adviser":["advisor"], "space suit":["spacesuit"], "airplane":["aeroplane"],
    "the Spring Festival":["Spring Festival","Chinese New Year"],
    "the Mid-Autumn Festival":["Mid-Autumn Festival"],
    "draw the curtains":["close the curtains"], "turn the TV down":["turn down the TV"],
    "book tickets online":["reserve tickets online"], "gain weight":["put on weight"],
    "sports centre":["sports center"], "the launching centre":["the launching center"],
    "watch that (TV) programme/program":[
        "watch that TV programme", "watch that TV program", "watch that programme", "watch that program"],
}
# A generic gloss must not offer a second reasonable option.
CONFLICTS = {
    "医生":"dentist surgeon", "医师":"dentist surgeon", "科学":"chemist",
    "学家":"chemist", "艺术":"painter dancer", "画家":"painter", "工程":"electrician mechanic",
    "机械":"mechanic", "修理":"mechanic electrician", "理发":"hairdresser",
    "语":"translator", "翻译":"translator", "外交":"translator", "厨":"baker",
    "南极":"the South Pole", "灾难":"typhoon earthquake drought", "地理":"geography",
    "喜":"joy", "夜":"stay awake all night", "不满":"find fault with others",
    "窗帘":"draw the curtains", "票":"book tickets online",
}


def encoded(data):
    return (json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n").encode("utf8")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def variants(row):
    source, answer = row["source"], row["answer"]
    if source == "idioms" or answer in {"gravitation/force","emergency","Party’s Day","defend one’s championship"}:
        return []
    words = re.split(r"\s*[;/]\s*", answer)
    if answer == "watch that (TV) programme/program":
        return SPELLINGS[answer]
    if len(words) > 1 and not all(re.fullmatch("[a-zA-Z-]+", w) for w in words):
        return []
    if not all(re.fullmatch("[a-zA-Z’' -]+", w) for w in words):
        return []
    if source == "daily" and len(answer.split()) > 1 and answer not in SPELLINGS:
        return []
    if source == "names" and len(answer.split()) > 4 and answer not in SPELLINGS:
        return []
    if "词组" in row["prompt"] and len(words[0].split()) == 1:
        return []
    out = []
    for word in words:
        out.extend([word, *SPELLINGS.get(word, [])])
        if source == "names" and word.startswith("the "):
            out.append(word[4:])
    return list(dict.fromkeys(out))


def choices(row):
    answer = row["answer"]
    if answer in {"emergency","Party’s Day"}:
        return []
    valid = re.split(r"\s*[;；]\s*",answer)
    if row["source"] == "people" and "/" in answer:
        valid = variants(row)
    safe = [w for w in valid if re.fullmatch(r"[A-Za-z][A-Za-z ’'-]{1,47}", w)
            and not re.search(r"\b(sth|sb|A|B)\b",w)]
    if not safe:
        return []
    correct = safe[0]
    pool = BANKS[row["source"]]
    if row["source"] == "names":
        pool = pool[12:] if row["section"] in ("china","west") else pool[:12]
    if row["source"] == "idioms":
        if len(correct.split()) == 1:
            return []
        if correct.startswith("be "):
            pool = [w for w in pool if w.startswith("be ")] + [
                "be eager to learn", "be out of breath", "be at a loss", "be widely known"]
        elif correct.startswith(("a ", "the ", "one’s ")):
            pool = ["a golden rule", "the icing on the cake", "a waste of time",
                    "a piece of cake", "a narrow escape", "a turning point"]
    if row["source"] == "daily":
        if len(correct.split()) == 1:
            return []
        verbs = {"draw","turn","use","plant","book","go","play","gain","wear","row",
                 "buy","get","make","change","take","keep","pay","build","land","have",
                 "run","sit","win","watch","visit","enjoy","hold","learn","work","give"}
        verbs.update("""experience step resist join listen shop care achieve drink be put dream see sow
            hear understand sing locate plan lock arrive paint come rush camp climb reach film litter release
            test restore leave monitor preserve slip stick check fall adopt skip read popularize sleep ride
            fly mop place store explore apply satisfy save receive fill eat attach catch inherit tell offer
            addict attend misspell study download explode""".split())
        pool = pool[:13] if correct.split()[0] in verbs else pool[13:]
    if row["source"] in {"names","daily"} and correct.split()[0] in PREPOSITIONS:
        pool = CONTEXTS
    forbidden = [b for k,b in CONFLICTS.items() if k in row["prompt"]]
    candidates = [w for w in pool if w.casefold() not in answer.casefold()
                  and not any(len(part.strip()) > 3 and part.strip().casefold() in w.casefold()
                              for part in re.split(r"[/;；]", answer))
                  and all(w not in f for f in forbidden)]
    candidates.sort(key=lambda w: digest((row["id"]+w).encode()))
    return [correct,*candidates[:3]] if len(candidates)>=3 else []


def project(row, sources):
    kind = row["kind"]
    source = sources[row["source"]]
    loc = {k:row[k] for k in ("page","lines","paragraphs","number","section") if k in row}
    if "answerSource" in row:
        loc["keyPage"] = row["answerSource"]["first"][0]
    item = {k:row[k] for k in ("id","kind","prompt","answer","hint","base","note","usage",
                                "alternative","examples","explanation","concepts") if k in row}
    item["origin"] = loc
    item["prompt"] = item["prompt"].replace("\u200d","")
    modes = []
    if kind == "expression":
        modes.append("recall")
        options = choices(row)
        if options:
            item["options"] = options
            modes.append("choice")
        spell = variants(row)
        if spell:
            item["slots"] = [spell]
            modes.append("spell")
    elif kind == "form":
        slots = item.pop("answer")
        item["prompt"] = re.sub(r"\b[a-z](?=____)", "", item["prompt"])
        if any(not v.isascii() for slot in slots for v in slot):
            item["answer"] = slots[0][0]
            modes.append("recall")
        else:
            item["slots"] = slots
            item["answer"] = " · ".join(" / ".join(s) for s in slots)
            modes.append("multi" if len(slots)>1 else "form")
        if "explanationParagraph" in row:
            item["explanation"] = source["paragraphs"][str(row["explanationParagraph"])]["text"]
    elif kind == "reference":
        item["units"] = [[row.get("paragraphEdits",{}).get(str(k),source["paragraphs"][str(k)]["text"])
                          for k in unit["paragraphs"]] for unit in row["units"]]
    item["modes"] = modes
    return item


def project_files(files):
    def read(name):
        return json.loads(files[name+".json"])
    sources = read("sources")
    catalog = read("catalog")
    inventory = read("inventory")
    topics, chapters, packs = [], [], {}
    for topic in catalog["topics"]:
        topics.append(topic["title"])
        for source in topic["sources"]:
            name = source["id"]
            packs[name] = dict(id=name,title=source["title"],items=[])
            for section in source["sections"]:
                chapters.append(dict(id=name+"-"+section["id"],topic=topic["title"],
                                     title=section["title"],source=source["title"],
                                     ids=[canonical for _,canonical in section["entries"]]))
    for row in inventory:
        packs[row["source"]]["items"].append(project(row,sources))
        if row.get("topicOverride"):
            for chapter in chapters:
                if row["id"] in chapter["ids"]:
                    chapter["ids"].remove(row["id"])
            chapters.append(dict(id=row["id"],topic=row["topicOverride"],source="补充",
                                 title="补充表达",ids=[row["id"]]))
    add_writing(packs)
    catalog = dict(topics=topics,chapters=chapters)
    return packs, catalog


def validate(data):
    seen = set()
    for x in data["items"]:
        token = x["id"]
        require(token.startswith(data["id"]+"-") and token not in seen, token)
        seen.add(token)
        require(x["revision"]>=1 and x["prompt"] and all(m in MODES for m in x["modes"]), token)
        if x["modes"]:
            require(x["answer"],token)
        if "choice" in x["modes"]:
            opts = x["options"]
            require(len(opts)==4 and len({v.casefold() for v in opts})==4, token)
        if "slots" in x:
            require(all(slot and all(w.strip() for w in slot) for slot in x["slots"]),token)
            if x["kind"]=="form":
                require(x["prompt"].count("____")==len(x["slots"]),token)
    return data


def read_version(directory, entry):
    name, version = entry["id"],entry["version"]
    require(re.fullmatch("[a-z]+",name) and type(version) is int and version>0, name)
    data = (directory/f"{name}.v{version}.json").read_bytes()
    require(len(data)==entry["bytes"] and digest(data)==entry["sha256"],"Corrupt "+name)
    pack = json.loads(data)
    require(pack["id"]==name and pack["version"]==version and pack["schema"]==1, name)
    return validate(pack)


def publish(directory, packs, catalog, check, *, development=False):
    packs = deepcopy(packs)
    manifest = directory/"manifest.json"
    old = json.loads(manifest.read_bytes()) if manifest.exists() else {"packs":[],"history":[]}
    history = list(old["history"])
    current = {m["id"]:m for m in old["packs"]}
    require(set(current)<=set(packs),"Retiring packs requires an explicit source mapping")
    known = {}
    for meta in history+old["packs"]:
        key = meta["id"],meta["version"]
        require(key not in known, key)
        known[key] = read_version(directory,meta)
    result, index, pending = [], {}, {}
    for name, pack in packs.items():
        previous = current.get(name)
        version = previous["version"] if previous else 0
        prior = {x["id"]:x for x in known.get((name,version),{}).get("items",[])}
        for x in pack["items"]:
            before = prior.get(x["id"])
            if not before:
                require(not any(x["id"]==p["id"] for (key,_),v in known.items()
                                if key==name for p in v["items"]), "Retired ID "+x["id"])
            changed = not before or {k:v for k,v in before.items() if k!="revision"} != x
            x["revision"] = (before["revision"] if before else 0) + int(changed)
            require(x["id"] not in index, x["id"])
            index[x["id"]] = [x["revision"],sum(1<<MODES.index(m) for m in x["modes"])]
        next_pack = validate(dict(schema=1,version=version,**pack))
        if next_pack == known.get((name,version)):
            result.append(previous)
            continue
        if previous:
            history.append(previous)
        version += 1
        next_pack["version"] = version
        data = encoded(next_pack)
        target = directory/f"{name}.v{version}.json"
        require(not target.exists() or target.read_bytes()==data, "Immutable pack collision")
        pending[target] = data
        result.append(dict(id=name, version=version, sha256=digest(data), bytes=len(data)))
    require({k for c in catalog["chapters"] for k in c["ids"]}==set(index),"Chapter coverage")
    # Dev snapshots keep monotonic references without shipping discarded drafts.
    # Once marked published, history stays append-only even without --release.
    draft = development and not old.get("published")
    obsolete = []
    if draft:
        for meta in history:
            path = directory/f"{meta['id']}.v{meta['version']}.json"
            require(path.resolve().parent == directory.resolve() and not path.is_symlink(), path)
            obsolete.append(path)
        history = []
    value = dict(schema=1,packs=result,history=history,index=index,**catalog)
    if not draft:
        value["published"] = True
    expected = encoded(value)
    if check:
        require(not pending and manifest.read_bytes()==expected, "Stale English packs or manifest")
    else:
        directory.mkdir(parents=True,exist_ok=True)
        for path,data in pending.items():
            if not path.exists():
                with path.open("xb") as f:
                    f.write(data)
        if not manifest.exists() or manifest.read_bytes()!=expected:
            staging = directory/"manifest.json.tmp"
            with staging.open("xb") as f:
                f.write(expected)
            staging.replace(manifest)
        # Only verified superseded drafts from the old manifest can be removed.
        for path in obsolete:
            path.unlink()
    return value


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check", action="store_true")
    cli.add_argument("--release", action="store_true", help="Freeze the published baseline and retain subsequent history")
    args = cli.parse_args()
    packs, catalog = project_files(compile_data(revised=True))
    manifest = publish(DEST,packs,catalog,args.check,development=not args.release)
    counts = Counter(m for p in packs.values() for x in p["items"] for m in x["modes"])
    print(len(manifest["packs"]), "packs,",len(manifest["index"]),"items,",dict(counts))


if __name__ == "__main__":
    main()
