"""Compile the local inventory. No inputs or outputs are served by the app."""
import argparse
from collections import Counter, defaultdict
import json
import re

from concepts import concepts, deduplicate, normalize
from extract import CN, ROOT, SUPPLEMENTS, extract, require

OUTPUT = ROOT / "phase1"
COUNTS = {"people":423, "daily":524, "names":122, "formation":137,
          "conversion":101, "sentences":100, "idioms":328, "patterns":181}
TITLES = {"people":"各类人物", "daily":"生活表达", "names":"节日及专名",
          "formation":"构词法", "conversion":"词性转换", "sentences":"生活翻译",
          "idioms":"成语及俗语", "patterns":"重点句型"}
FLAGS = {
    "sentences-life-018":"参考译法中 connection access 疑似重复，需核对",
    "sentences-life-025":"后半处备选译法以省略号结尾，不可作为完整答案",
    "sentences-life-067":"备选译法中的 in internet-famous spot 疑似笔误",
    "sentences-life-091":"末尾备选译法不完整，需核对主语及用法",
    "idioms-idiom-275":"参考译法中有多余右括号",
    "patterns-pattern-012":"公式末尾为斜线，需核对可接成分",
    "patterns-pattern-062":"例句中 No longer 和 but also 的搭配需复核",
    "patterns-pattern-094":"核实 There is no telling 后的从句引导词",
    "formation-conversion-273":"原文第 283 段 stooped 疑为 stopped",
    "formation-quiz-026":"题面要求动词义，答案给出动词，需确认练习方向",
}


def check_inventory(sources, items, unique, index):
    require({k:len(s.items) for k,s in sources.items()} == COUNTS, "source counts")
    ids = {x["id"]:x for x in items}
    require(len(ids)==len(items), "duplicate identifiers")
    primary = {x["id"] for x in unique}
    for src in sources.values():
        for k,row in src.rows.items():
            require(row.get("role") or row.get("usedBy"), (src.key, k, "unclassified"))
            for member in row.get("usedBy",[]):
                require(k in ids[member]["paragraphs"], member)
        for page, lines in enumerate(src.meta.get("pages",[]),1):
            covered = Counter()
            for x in src.items:
                if x["page"]==page and not x.get("parent"):
                    lo, hi = x["lines"]
                    covered.update(range(lo,hi+1))
            expected = set(range(1,len(lines)+1))
            if src.key=="patterns":
                expected.remove(len(lines))
                if page in (1,4):
                    expected.remove(1)
            require(set(covered)==expected and max(covered.values())==1, (src.key,page))
    for section,numbers in [("idiom",range(1,322)),("supplement",SUPPLEMENTS),
                            ("pattern",range(1,99)),("exercise",set(range(1,85))-{77}),
                            ("life",range(1,101)),("warmup",range(1,47)),
                            ("practice",range(1,57)),("quiz",range(1,31))]:
        seen = [x["number"] for x in items if x["section"]==section
                and not (section=="practice" and x["source"]=="daily")]
        require(sorted(seen)==sorted(numbers), section)
    require([x["number"] for x in sources["conversion"].items]==list(range(1,102)), "conversion")
    for x in items:
        token = x["id"]
        require(x["prompt"] and x["canonical"] in primary,token)
        if x.get("parent"):
            require(x["parent"] in primary,token)
        answer = x["answer"]
        if x["kind"] == "reference":
            require([k for unit in x["units"] for k in unit["paragraphs"]]==x["paragraphs"],token)
        elif x["kind"] == "form":
            require(len(answer)==x["prompt"].count("____") and all(all(slot) for slot in answer),token)
            if "explanationParagraph" in x:
                text = sources[x["source"]].text(x["explanationParagraph"]).lower()
                require(all(any(w.lower() in text for w in slot) for slot in answer),token)
        elif x["kind"] == "expression" or x["source"]=="sentences":
            require(re.search(CN,x["prompt"]) and answer and re.search("[A-Za-z]",answer),token)
            require(not re.search(r"\d{3}\.$",answer),token)
        elif x["section"]=="exercise":
            require(x.get("hint") and not answer,token)
    for key,c in index.items():
        members = c["members"]
        require(all(m in primary for m in members) and len(members)==len(set(members)),key)
    require(set(FLAGS)<=primary, "review ids")


def expression_groups(answer):
    # Only separate top-level phrases. For example "do/make ... "
    # shares an object, and bracketed usage notes can contain semicolons.
    groups = []
    start = depth = 0
    for i, char in enumerate(answer):
        if char in "(（[":
            depth += 1
        elif char in ")）]":
            depth = max(0,depth-1)
        elif not depth and char in ";；":
            groups.append(answer[start:i].strip())
            start = i + 1
    groups.append(answer[start:].strip())
    return [part for part in groups if part]


def review(unique):
    homographs = defaultdict(list)
    forms = defaultdict(list)
    issues = {}
    for x in unique:
        token = x["id"]
        if x["kind"] == "expression":
            homographs[normalize(x["prompt"])].append(token)
            groups = expression_groups(x["answer"])
            if len(groups)>1:
                x["groups"] = groups
        if x["kind"] == "form":
            forms[str(x["answer"])].append(token)
        if token in FLAGS or "issue" in x:
            issues[token] = FLAGS.get(token,x.get("issue"))
        if x["section"]=="exercise":
            x["status"] = "missing_reference"
        elif token in issues:
            x["status"] = "review"
        elif x["kind"] in ("pattern","reference"):
            x["status"] = "material"
        elif x["kind"]=="form":
            x["status"] = "keyed"
        else:
            x["status"] = "self_assess"
    return {
        "missingPrintedNumbers":{"patterns-exercise":[77]},
        "missingReferences":[x["id"] for x in unique if x["status"]=="missing_reference"],
        "issues":issues,
        "samePrompt":[g for g in homographs.values() if len(g)>1],
        "sameSlots":[g for g in forms.values() if len(g)>1],
        "edits":{x["id"]:x["edit"] for x in unique if "edit" in x},
    }


def render(items, unique, index, review_list):
    rows = ["# 英语翻译资料清单", "",
            "按当前版本原件整理。计数包含讲解和缺答案的练习，不能用作已审核题量。", "",
            "| 来源 | 提取记录 | 合并到其他记录 | 保留 |","|---|---:|---:|---:|"]
    for key,title in TITLES.items():
        total = sum(x["source"]==key for x in items)
        kept = sum(x["source"]==key for x in unique)
        rows.append(f"| {title} | {total} | {total-kept} | {kept} |")
    rows.append(f"| 总计 | {len(items)} | {len(items)-len(unique)} | {len(unique)} |")
    rows.extend(["", "同一内容只计入首次出现的来源，所有出现位置均可反查。", "",
                 "## 可用范围",""])
    counts = Counter(x["kind"] for x in unique)
    slots = sum(len(x["answer"]) for x in unique if x["kind"]=="form")
    rows += [f"- {counts['expression']} 条词语与表达，含 321 个成语编号和 7 条附加表达。",
             f"- {counts['form']} 道词形与词义练习，合计 {slots} 个空。构词法另保留 5 组讲解。",
             "- 100 道生活翻译附原文译法。第 21 题同时保留倒装和常规语序。",
             "- 98 个句型，另有 83 道练习。原文从 76 跳至 78，均无所附译文，暂不用于对照评分。",
             "", "## 知识点", ""]
    for kind,label in [("pattern","句型"),("word","相同英文词语"),("phrase","中文表达复现"),("compare","原文对照")]:
        rows.append(f"- {label}共 {sum(k.startswith(kind+':') for k in index)} 组")
    rows += ["","例如 no sooner ... than 关联句型 59、句型翻译 57、生活翻译 21 和 53。",
             "", "## 审核状态", ""]
    statuses = Counter(x["status"] for x in unique)
    rows.extend([f"可供对照自评 {statuses['self_assess']} 条，含分空答案 {statuses['keyed']} 条，"
                 f"讲解材料 {statuses['material']} 条，需复核 {statuses['review']} 条，"
                 f"缺参考译文 {statuses['missing_reference']} 条。",
                 "这些标记反映原文结构，未作逐题语言审定。", "", "## 待核对", ""])
    ids = {x["id"]:x for x in unique}
    for token,issue in review_list["issues"].items():
        entry = ids[token]
        location = "PDF 第 %d 页" % entry["page"] if "page" in entry else "Word 第 %d 段" % entry["paragraphs"][0]
        rows.append(f"- {token}（{location}）　{issue}")
    for label,key in [("同题面不同译法","samePrompt"),("答案相同但题面不同","sameSlots")]:
        rows.extend(["",f"### {label}","","以下条目保持独立。",""])
        for group in review_list[key]:
            def describe(token):
                item = ids[token]
                value = item["answer"]
                if isinstance(value, list):
                    value = "、".join("/".join(slot) for slot in value)
                return f"{item['prompt']} → {value} ({token})"
            rows.append("- "+" / ".join(describe(t) for t in group))
    rows.extend(["","## 规范化记录",""])
    rows.extend(f"- {token}　{note}" for token,note in review_list["edits"].items())
    return "\n".join(rows)+"\n"


TOPICS = [
    ("生活表达", ["daily"]),
    ("专题词汇", ["people","names"]),
    ("构词与词性", ["conversion","formation"]),
    ("成语与俗语", ["idioms"]),
    ("句型与翻译", ["patterns","sentences"]),
]
SECTIONS = {
    "daily": {"exam":"高考真题 2010–2023","practice":"小试牛刀",
              **{f"{year}-{n}":f"{year} {name}" for year in range(2021,2024)
                 for n,name in [(1,"一模"),(2,"二模")]}},
    "people":{"core":"考纲原词","derived":"考纲词的衍生词等","extra":"旧版词汇手册"},
    "names":{"china":"中国节日","west":"西方主要节日","geography":"天文地理","society":"社会与生活"},
    "conversion":{"conversion":"词性转换"},
    "formation":{"warmup":"课前热身练","overview":"核心考点概览","suffix":"后缀","prefix":"前缀",
                 "conversion":"转化","compound":"合成","quiz":"当堂知识检测","practice":"课后巩固提高"},
    "idioms":{"idiom":"编号条目","supplement":"随文补充"},
    "patterns":{"pattern":"句型整理","exercise":"句型翻译"},
    "sentences":{"life":"生活类翻译"},
}


def catalog(sources):
    topics = []
    for title, keys in TOPICS:
        groups = []
        for key in keys:
            sections = []
            for section,label in SECTIONS[key].items():
                entries = sorted((x for x in sources[key].items if x["section"]==section),
                                 key=lambda x:x["number"])
                require(entries, (key,section))
                sections.append({"id":section,"title":label,
                                 "entries":[[x["id"],x["canonical"]] for x in entries]})
            groups.append({"id":key,"title":TITLES[key],"sections":sections})
        topics.append({"title":title,"sources":groups})
    return {"version":1,"topics":topics}


def compile_data(*, revised=False):
    sources = extract()
    items = [x for src in sources.values() for x in src.items]
    unique = deduplicate(items)
    index = concepts(unique,sources["formation"])
    check_inventory(sources,items,unique,index)
    review_list = review(unique)
    if revised:
        from answer_key import align, read_key
        from edits import edit_inventory
        from reports import finalize, corrections, translation_notes, summary

        answer_source = read_key()
        differences = align(unique, answer_source)
        log, groups = edit_inventory(unique, review_list)
        # Rebuild the lexical index from the revised prompts and answer slots.
        for x in unique:
            for unit in x.get("units", []):
                unit.pop("terms", None)
        index = concepts(unique, sources["formation"])
        for name, group in groups.items():
            index["usage:"+name] = dict(label=name, members=group["members"])
    provenance = defaultdict(list)
    for x in items:
        provenance[x["canonical"]].append(x["id"])
    reverse = defaultdict(list)
    for key, entry in index.items():
        for token in entry["members"]:
            reverse[token].append(key)
    for x in unique:
        x["concepts"] = reverse[x["id"]]
        x["occurrences"] = provenance[x["id"]]
    payload = {
        "catalog":catalog(sources),
        "sources":{k:s.meta for k,s in sources.items()},
        "inventory":unique,
        "duplicates":[x for x in items if x["canonical"]!=x["id"]],
        "concepts":index, "review":review_list,
    }
    if revised:
        finalize(payload, log, groups, differences, answer_source)
    files = {k+".json":json.dumps(v,ensure_ascii=False,indent=2)+"\n" for k,v in payload.items()}
    files["summary.md"] = render(items,unique,index,review_list)
    if revised:
        files["summary.md"] = summary(payload, files["summary.md"])
        files["corrections.md"] = corrections(payload)
        files["translations.md"] = translation_notes(payload)
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check existing output without writing")
    args = parser.parse_args()
    files = compile_data(revised=True)
    if not args.check:
        OUTPUT.mkdir(exist_ok=True)
    for name, content in files.items():
        target = OUTPUT/name
        data = content.encode("utf8")
        if args.check:
            require(target.is_file() and target.read_bytes()==data, f"missing or stale: {name}")
        else:
            target.write_bytes(data)
    print(files["summary.md"].split("## 待核对")[0])


if __name__ == "__main__":
    main()
