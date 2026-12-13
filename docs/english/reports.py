"""Readable review notes generated from the same fields as the practice inventory."""
from collections import Counter
from extract import require


def links(refs):
    return "、".join(f"[{k}]({v})" for k,v in refs.items())


def display(answer):
    if isinstance(answer, list):
        return "，".join(" / ".join(slot) for slot in answer)
    return answer or ""


def location(x):
    if "page" in x:
        return f"PDF 第 {x['page']} 页第 {x['number']} 条"
    if x["id"] == "formation-conversion-273":
        return "Word 第 283 段"
    return f"Word 第 {x['paragraphs'][0]} 段"


def corrections(payload):
    by_id = {x["id"]:x for x in payload["inventory"]}
    out = ["# 英语资料修订记录", "", "## 十一条复核意见", ""]
    for change in payload["revisions"]["changes"]:
        if change["kind"] != "correction":
            continue
        token = change["id"]
        item = by_id[token]
        before = change["before"]
        old = before.get("prompt",item["prompt"])
        new = item["prompt"]
        if "paragraphEdits" in item:
            old = payload["sources"]["formation"]["paragraphs"][283]["text"]
            new = item["paragraphEdits"]["283"]
        elif item["answer"]:
            old += "　"+display(before["answer"])
            new += "　"+display(item["answer"])
        out.extend([f"### {token} · {location(item)}", "", f"原文　{old}", "", f"修订　{new}", ""])
        if item.get("alternative"):
            out.extend(["备选　"+item["alternative"], ""])
        if item.get("examples") and "paragraphEdits" not in item:
            out.extend([*["- "+e for e in item["examples"]], ""])
        out.extend([change["reason"]+" 参见 "+links(change["sources"])+"。", ""])
    out.extend(["## 词语辨析与相关练习", ""])
    for title,g in payload["usage"].items():
        out.extend(["### "+title,"",g["note"],""])
        for member in g["members"]:
            x = by_id[member]
            change = next((r for r in payload["revisions"]["changes"]
                           if r["id"] == member and r["kind"] == "usage"), None)
            if change:
                before = change["before"]
                out.append(f"- 原文　{before['prompt']} → {before['answer']}")
            out.append(f"- {x['prompt']} → {display(x['answer'])}（{member}）")
        if g["sources"]:
            out.extend(["","参见 "+links(g["sources"])+"。"])
        out.append("")
    out.extend(["## 词形题拼写变体",""])
    for change in payload["revisions"]["changes"]:
        if change["kind"] == "spelling":
            out.append(f"- {change['id']}　{display(change['after']['answer'])}。参见 {links(change['sources'])}。")
    out.append("- formation-quiz-026　prioritize / prioritise，见上文修订记录。")
    return "\n".join(out)+"\n"


def translation_notes(payload):
    out = ["# 重点句型翻译对照稿", "",
           "保留题册编号。两份资料均缺第 77 题。参考译文经过选句和整理，讲义原译与注解另列，供对照自评。", ""]
    differences = payload["revisions"]["alignment"]
    for x in payload["inventory"]:
        if x["section"] != "exercise":
            continue
        n = x["number"]
        source = x["answerSource"]
        page, last = source["first"][0], source["last"][0]
        span = str(page) if page == last else f"{page}–{last}"
        out.extend([f"## {n}. {x['prompt']}（{x['hint']}）", "",
                    x["answer"], "", x["explanation"], ""])
        if n in differences:
            out.extend(["版本差异　"+differences[n]["reason"], ""])
        out.extend([f"**详解第 {span} 页原译**", ""])
        out.extend(["> "+s for s in source["translations"]])
        if source["notes"]:
            out.extend(["", "讲义附注", "", *["> "+s for s in source["notes"]]])
        out.append("")
    return "\n".join(out).rstrip()+"\n"


def finalize(payload, log, groups, differences, key):
    rows = payload["inventory"]
    previous = payload["review"]
    require(not any(x["status"] in {"review","missing_reference"} for x in rows),
            "Review status left unresolved")
    payload["sources"]["answerKey"] = key
    payload["revisions"] = dict(changes=log, alignment=differences, previousReview=previous)
    payload["usage"] = groups
    payload["review"] = dict(missingPrintedNumbers=previous["missingPrintedNumbers"],
                             missingReferences=[], issues={}, edits=previous["edits"],
                             resolved=list(previous["issues"]))
    topics = payload["catalog"]["topics"]
    ids = {x["id"]:x for x in rows}
    by_topic = {t["title"]:[] for t in topics}
    for topic in topics:
        for source in topic["sources"]:
            for section in source["sections"]:
                for _, token in section["entries"]:
                    target = ids[token].get("topicOverride", topic["title"])
                    by_topic[target].append(token)
    for topic in topics:
        topic["practiceIds"] = list(dict.fromkeys(by_topic[topic["title"]]))
    require(set().union(*map(set, by_topic.values())) == set(ids), "Catalog coverage")
    payload["catalog"]["version"] = 2


def summary(payload, base):
    counts = Counter(x["status"] for x in payload["inventory"])
    return base.split("## 可用范围")[0].replace("讲解和缺答案的练习", "讲解和练习") + (
        "## 修订版\n\n"
        "另有一份九页答案详解，只补充原题，不另计题量。\n\n"
        "- 11 条待核对内容均已处理，保留原文和依据。见[修订记录](corrections.md)。\n"
        "- 83 道重点句型翻译均附完整译句和考点。两份资料均跳过第 77 题。见[逐题对照](translations.md)。\n"
        "- 8 组相同中文提示及 3 组相同填空答案已分类，原题号保持不变。\n"
        f"- 按状态统计，对照自评 {counts['self_assess']} 条，逐空答案 {counts['keyed']} 条，"
        f"讲解材料 {counts['material']} 条。\n\n"
        "状态表示数据结构和作答方式。本轮核对范围为指定疑点、词语辨析与补交的翻译详解。\n"
    )
