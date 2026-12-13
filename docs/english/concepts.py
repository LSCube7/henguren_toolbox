"""Curated links use source numbers, not sequence offsets or answer guesses."""
from collections import defaultdict
import re
import unicodedata

from extract import require

# One label per pattern. The original formula and examples remain in the source record.
LABELS = """
祈使句 + or|祈使句 + and|It’s time|强调句|It is ... for sb|It is ... of sb|首次经历与完成时|It is likely|It’s up to|想到某事
证明与结果|有待观察|自从某时以来|过多久才|据说与报道|浪费时间或金钱|有无意义|与其不如|令人惊讶|做某事无用
惯常做法|难怪|不足为奇|不言而喻|值得注意|宁愿与偏好|情绪与不定式|不得不|情绪与从句|形式宾语 it
喜恶与 it when|make it clear|想当然|appreciate it if|使之成为可能|认为做某事如何|确保|有消息称|尽管|为何不
无论|最重要的是|插入语与陈述语序|too ... to|enough to|only too|再怎么也不为过|原因是|chances are|越……越……
倍数与 as ... as|倍数与比较级|倍数与名词|so / such ... that|not until|not until 强调句|only 倒装|让步倒装|no sooner ... than|hardly ... when
not only ... but also|否定副词倒装|How 感叹句|What 感叹句|一去不复返|What if|on doing|when it comes to|the moment|the first time
How come|not that ... but that|whether ... or|不可否认|毫无疑问|不可能|没有证据|希望渺茫|没有意义|没有必要
没有比……更|不缺少|类比|with 复合结构|对过去的推测|也或也不|确实如此|情况同样如此|与其说不如说|确保将来发生
养成习惯|金科玉律|常识|无法预料|强调疑问句|从什么时候开始|礼貌请求|正如……也……
""".strip().replace("\n", "|").split("|")

# Printed exercise numbers are discontinuous. Multiple links are intentional.
EXERCISE = {
    1:[1],2:[2],3:[3],4:[95,4],5:[4],6:[5],7:[6],8:[7],9:[8],10:[9],
    11:[10],12:[12],13:[13],14:[14],15:[15],16:[16],17:[17],18:[18],19:[19],20:[20],
    21:[20],22:[21],23:[22],24:[23],25:[24],26:[25],27:[26],28:[27],29:[29],30:[31],
    31:[32],32:[33],33:[34],34:[35],35:[36],36:[37],37:[38],38:[39],39:[40],40:[41],
    41:[42],42:[43],43:[44],44:[45],45:[46],46:[47],47:[48],48:[49],49:[50],50:[51,38],
    51:[52],52:[53,15],53:[54],54:[55],55:[56],56:[57],57:[59],58:[60],59:[61],60:[63],
    61:[64],62:[65],63:[66],64:[67],65:[68],66:[69],67:[70],68:[71],69:[72],70:[73],
    71:[74],72:[75],73:[76],74:[77],75:[78],76:[79],78:[80],79:[81],80:[81],
    81:[82],82:[83],83:[84],84:[89],
}
LIFE = {2:[5],5:[55],21:[59],39:[22],45:[4],53:[59],57:[80],63:[26],
        65:[54],72:[49],83:[37],87:[44],93:[62]}


def normalize(text):
    return " ".join(unicodedata.normalize("NFKC", text).replace("’", "'").split())


def signature(item):
    # Never merge by prompt alone, fold case, or expand slash fragments.
    prompt = normalize(item["prompt"])
    if item["kind"] == "form":
        prompt = prompt.replace(" ", "")
    return (item["kind"], prompt, normalize(str(item["answer"])),
            *(item.get(k) for k in ("hint","base","note","alternative")))


def deduplicate(items):
    seen = {}
    for x in items:
        master = seen.setdefault(signature(x), x["id"])
        x["canonical"] = master
    return [x for x in items if x["canonical"]==x["id"]]


def concepts(unique, formation):
    index = {}
    def attach(key, label, item):
        data = index.setdefault(key, {"label":label,"members":[]})
        if item["id"] not in data["members"]:
            data["members"].append(item["id"])

    require(len(LABELS)==98 and set(EXERCISE)==set(range(1,85))-{77}, "pattern mapping")
    for x in unique:
        n = x["number"]
        patterns = []
        if x["kind"] == "pattern":
            patterns = [n]
        elif x["section"] == "exercise":
            patterns = EXERCISE[n]
        elif x["source"] == "sentences":
            patterns = LIFE.get(n, [])
        for p in patterns:
            attach(f"pattern:{p:03}", LABELS[p-1], x)

    # Lexical index. A shared spelling is a retrieval aid, not a claim of synonymy.
    words = defaultdict(list)
    phrases = defaultdict(list)
    for x in unique:
        if x["kind"] == "expression":
            for zh in x["prompt"].split("/"):
                if len(zh)>=3:
                    phrases[zh].append(x)
            for w in [x["answer"],x.get("base","")]:
                if re.fullmatch(r"[a-zA-Z-]+(?:\s*/\s*[a-zA-Z-]+)*",w):
                    for word in w.split("/"):
                        words[word.strip()].append(x)
        elif x["kind"] == "form":
            head = re.match(r"([a-zA-Z-]+)", x["prompt"])
            if head:
                words[head[1]].append(x)
            for slot in x["answer"]:
                for w in slot:
                    if w.isascii():
                        words[w].append(x)
        if x.get("hint"):
            for h in re.split(r"\s*[,，;；]\s*", x["hint"]):
                if h.lower() not in {"it","there","when","what","do","so","on","for","which","who","whose"}:
                    words[h].append(x)
    # Connect exact examples from the handout to exercises. Do not infer a
    # suffix merely because the last letters of a word happen to match.
    for x in unique:
        if x["kind"] != "reference":
            continue
        for unit in x["units"]:
            refs = unit["paragraphs"]
            if x["section"] in ("suffix","prefix"):
                examples = " ".join(formation.text(k) for k in refs[1:])
                terms = re.findall(r"\b([A-Za-z-]{3,})\s*[(（]", examples)
            else:
                terms = [formation.text(k) for k in refs if formation.rows[k].get("cell")]
            for term in terms:
                if term in words:
                    words[term].append(x)
                    unit.setdefault("terms", []).append(term)
    for w, members in words.items():
        if len({x["id"] for x in members})>1:
            for member in members:
                attach("word:"+w,w,member)
    for x in unique:
        if x["kind"] != "translation":
            continue
        for zh, members in phrases.items():
            if zh in x["prompt"]:
                for member in members + [x]:
                    attach("phrase:"+zh,zh,member)
    for x in unique:
        if "parent" in x:
            parent = next(t for t in unique if t["id"]==x["parent"])
            key = "compare:"+parent["id"]
            for member in (parent, x):
                attach(key,parent["prompt"]+" / "+x["prompt"],member)
    return index
