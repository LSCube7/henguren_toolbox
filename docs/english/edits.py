"""Editorial decisions for this edition. Source text stays in sources.json."""
from extract import require

DICT = "https://dictionary.cambridge.org/dictionary/english/"
GRAMMAR = "https://dictionary.cambridge.org/grammar/british-grammar/"
LINKS = {
    "memorize": DICT + "memorize?q=memorise",
    "swim": "https://dictionary.cambridge.org/us/dictionary/english/swim",
    "a/an": GRAMMAR + "a-an",
    "inversion": GRAMMAR + "negation_2",
    "not only": "https://dictionary.cambridge.org/us/grammar/british-grammar/not-only-but-also",
    "no longer": "https://dictionary.cambridge.org/us/grammar/british-grammar/no-longer-not-any-longer",
    "attention": DICT + "get-attract-catch-attention",
    "tell": DICT + "tell?q=tells",
    "spot": DICT + "spot?topic=places-and-locations",
    "trader": "https://dictionary.cambridge.org/us/dictionary/english/trader",
    "grown-up": "https://dictionary.cambridge.org/us/dictionary/english/grown-up",
    "antarctica": DICT + "antarctica?q=Antarctica",
}


def citations(keys):
    return {k: LINKS.get(k, DICT+k) for k in keys}


# Each tuple contains only revised fields, a rationale and evidence links.
FIXES = {
    "people-derived-349": (
        dict(prompt="令人开眼界的事物或经历", answer="an eye-opener", topicOverride="生活表达"),
        "原文末尾有叠字。eye-opener 指带来新认识的事物或经历，采用词典词头的连字符写法。保留人物讲义出处，练习时归入生活表达。",
        ["eye-opener"]),
    "formation-quiz-026": (
        dict(prompt="priority 的动词形式（优先处理）____", answer=[["prioritize", "prioritise"]]),
        "同组题目要求写出派生词，答案栏给出动词而非中文词义。补明题目要求，并接受两种拼写。",
        ["prioritize"]),
    "formation-conversion-273": (
        dict(paragraphEdits={"283":"We stopped there for a swim."}),
        "原句语法上可表示弯腰，但本表用来示范 swim 作名词。结合地点和目的，按停下来游泳解读。属于语境推定，保留原句。",
        ["stoop","stop","swim"]),
    "sentences-life-018": (
        dict(answer="Free Wi-Fi is available throughout the hotel.",
             alternative="Free wireless internet access is available everywhere in the hotel."),
        "Wi-Fi 已能表达无线网络，另一种说法保留 internet access。避免 connection 和 access 堆叠，两句都保留 available。",
        ["wi-fi"]),
    "sentences-life-025": (
        dict(answer="With a smart home assistant, you don’t have to bother looking for different remote controls.",
             alternative="With a smart home assistant, you don’t have to bother to look for all those remote controls."),
        "把省略号后的内容补全。两种句法分别保留 bother doing 和 bother to do，智能家居语境选 home assistant。",
        ["bother"]),
    "sentences-life-067": (
        dict(answer="The art gallery, once a community center, has become a popular spot on social media.",
             alternative="The art gallery converted from a community center has become an internet-famous spot."),
        "原文 in internet-famous spot 中缺少冠词。internet 以元音音素开头，用 an。主译用社交媒体上的热门地点表达网红景点。",
        ["a/an","spot"]),
    "sentences-life-091": (
        dict(answer="On such a low salary, he can’t afford to rent an apartment downtown.",
             alternative="He can’t afford to rent a flat in the city centre on his salary."),
        "表示经济上负担得起时让人作主语，工资作为条件。downtown 在这里作副词，另一句使用 in the city centre。",
        ["afford"]),
    "idioms-idiom-275": (
        dict(answer="catch everyone’s eye; attract everyone’s attention; be eye-catching",
             note="remarkable 偏重非凡、值得注意，语境强调不寻常时才适用。"),
        "删除未配对的右括号。前两种是动词搭配，eye-catching 是形容词，另列 remarkable 的语义限制。",
        ["attention","eye-catching"]),
    "patterns-pattern-012": (
        dict(prompt="It remains to be seen whether / what / how ...（是否、什么或如何尚待分晓）",
             examples=["It remains to be seen whether the plan will work.",
                       "It remains to be seen what will happen next.",
                       "The problem remains to be solved."],
             note="表示问题尚待解决时，用 The problem remains to be solved.，另见句型翻译第 12 题。"),
        "详解第 2 页第 12 题使用 seen whether。待观察的未知结果和待解决的问题应分别示范，避免把 seen 与 solved 任意互换。",
        ["remains-to-be-seen"]),
    "patterns-pattern-062": (
        dict(prompt="否定或限制性状语置于句首时用部分倒装，如 No longer / Under no circumstances + 助动词 + 主语 + 动词原形。",
             examples=["No longer did he work there.", "Under no circumstances should you open this door.",
                       "Not only did he work there, but he also settled there."],
             note="若要表达不仅工作而且定居，使用第 61 条 not only ... but also ...。"),
        "原例把不再和而且拼在一起。按本条标题保留 no longer 倒装，另给 not only 的完整例句。详解第 7 页第 59 题可对照。",
        ["inversion","no longer","not only"]),
    "patterns-pattern-094": (
        dict(prompt="There is no telling + 疑问词引导的从句（无法预料）",
             examples=["There is no telling what will happen next.",
                       "There is no telling whether they will agree."],
             note="从句用陈述语序。要表达无法预料，不把 that 列为默认引导词。"),
        "这里表达未知结果。按词典所示用疑问从句，并列举 what 和 whether 两种问法。",
        ["tell"]),
}

# Groups are for comparing usages. Members are not inferred answer aliases.
GROUPS = [
    ("成年人", ["grown-up"], "adult 语体中性，grown-up 常用于日常说法，尤其是儿童谈论大人。grown up 还可作形容词。", [
        ("people-core-008","成年人（中性名词）","adult"),
        ("people-derived-311","大人（口语，名词）","grown-up")]),
    ("代表", ["representative","delegate"], "representative 可泛指代为发言或行事的人。delegate 常指受委派或选出参加会议的人。", [
        ("people-core-171","代表他人或团体发言、办事的人","representative"),
        ("people-extra-404","获选派出席会议的代表","delegate")]),
    ("理发师", ["hairdresser","barber"], "hairdresser 可剪发或做造型。barber 常提供男士剪发、修面等服务。按服务场景区分，不能仅凭从业者性别判断。", [
        ("people-derived-317","理发师，发型师（剪发、造型）","hairdresser"),
        ("people-extra-400","理发师（尤指剪发、修面）","barber")]),
    ("商人", ["trader","merchant"], "trader 强调买卖交易，也用于金融交易。merchant 常见于商品经营和大宗贸易。一般语境存在重叠。", [
        ("people-derived-387","交易商，买卖商品或证券的人","trader"),
        ("people-extra-416","经营商品贸易的商人","merchant")]),
    ("风雨无阻", ["come-rain-or-shine"], "描述不受坏天气影响可用 regardless of the weather。强调无论遇到什么情况都照常进行，可用 rain or shine。", [
        ("daily-2021-1-473","不论天气如何（介词短语）","regardless of the weather; regardless of bad weather"),
        ("idioms-idiom-069","风雨无阻，照常进行（习语）","rain or shine; come rain or shine")]),
    ("世界博览会", ["expo"], "同一概念的普通写法与正式名称用法。泛称可加不定冠词，特指时冠词随语境变化，不把大小写差异当成新词义。", [
        ("daily-2021-1-483","一届世界博览会（泛称）","a world expo"),
        ("names-society-126","世界博览会（名称）","World Expo")]),
    ("南极与北极", ["antarctic","south-pole","antarctica","north-pole"], "极地地区、地理极点和大洲分开。the Antarctic 包括周围海域，Antarctica 是洲名。极点通常带 the。", [
        ("daily-practice-496","南极地区","the Antarctic"),
        ("names-geography-109","南极点","the South Pole"),
        ("names-geography-108","南极洲","Antarctica"),
        ("names-geography-110","北极点","the North Pole")]),
    ("山脉", ["range"], "地理语境明确时 range 足以指山脉。单独出现时 mountain range 更清楚，复数依句意变化。", [
        ("names-geography-067","山脉（地理语境，单词）","range"),
        ("names-geography-069","山脉（完整词组，单数）","mountain range")]),
    ("顾客与消费者", ["customer","client","shopper","consumer"], "customer 侧重购买，client 侧重委托或服务关系，shopper 强调购物行为，consumer 强调消费和使用。", [
        ("people-core-061","购买商品或服务的顾客","customer"),
        ("people-core-047","委托专业服务的客户","client"),
        ("people-derived-372","正在购物或选购商品的人","shopper"),
        ("people-derived-265","消费者，商品或服务的使用者","consumer")]),
    ("旅行者", ["tourist","traveller"], "tourist 强调游览，traveller 或 traveler 更宽泛，passenger 关注乘坐交通工具，visitor 还可以指访客。", [
        ("people-core-199","旅游者，旅行者（注意出行目的）","tourist; traveller; traveler"),
        ("people-core-146","乘客，搭乘交通工具的旅客","passenger"),
        ("people-core-204","访客，参观者","visitor")]),
    ("青少年", ["teenager","adolescent"], "teenager 侧重 13 至 19 岁，adolescent 侧重青春期的发育阶段。", [
        ("people-core-006","青少年","adolescent; teenager")]),
    ("记者", ["journalist","reporter"], "journalist 范围较广，reporter 侧重采集和报道新闻。", [
        ("people-core-109","记者","journalist; reporter")]),
    ("顾问", ["adviser"], "adviser 和 advisor 是同一名词的拼写变体，可以互换。", [
        ("people-derived-224","顾问，提供专业意见的人","adviser; advisor")]),
    ("医生", ["physician"], "doctor 泛指医生。physician 在不同英语地区范围有差别，可以特指内科医生。surgeon 强调手术。", [
        ("people-core-067","医生（泛称）","doctor"),
        ("people-core-152","医师，尤指内科医生","physician"),
        ("people-core-194","外科医生","surgeon")]),
]

SPELLINGS = {
    "judgement":"judgment", "memorize":"memorise", "authorize":"authorise",
    "categorize":"categorise", "neighbourhood":"neighborhood", "recognise":"recognize",
    "honourable":"honorable", "harmonize":"harmonise",
}


def edit_inventory(items, review):
    ids = {x["id"]:x for x in items}
    log = []

    def change(token, kind, fields, reason, keys):
        x = ids[token]
        before = {k:x.get(k) for k in fields}
        x.update(fields)
        log.append(dict(id=token, kind=kind, before=before, after=fields,
                        reason=reason, sources=citations(keys)))

    require(set(review["issues"]) == set(FIXES), "Unresolved review queue")
    for token, (patch, reason, keys) in FIXES.items():
        x = ids[token]
        status = {"pattern":"material","reference":"material","form":"keyed"}.get(x["kind"],"self_assess")
        changes = dict(patch, status=status)
        if "issue" in x:
            changes["issue"] = None
        if token == "formation-conversion-273":
            changes["examples"] = [patch["paragraphEdits"]["283"]]
        if token == "idioms-idiom-275":
            changes["groups"] = patch["answer"].split("; ")
        change(token, "correction", changes, reason, keys)

    groups = {}
    for title, keys, note, entries in GROUPS:
        members = []
        for token, prompt, answer in entries:
            members.append(token)
            change(token, "usage", dict(prompt=prompt, answer=answer, groups=answer.split("; "),
                                         usage=note), note, keys)
        groups[title] = dict(members=members, note=note, sources=citations(keys))
    for pair in review["samePrompt"]:
        require(any(set(pair) <= set(g["members"]) for g in groups.values()), pair)
    for pair in review["sameSlots"]:
        first, second = (ids[t] for t in pair)
        require(first["answer"] == second["answer"], pair)
        title = " / ".join(slot[0] for slot in first["answer"])
        groups[title] = dict(members=pair, note="题干不同但目标词形和顺序相同。合练时可按组抽一题，按原资料练习时保留各自题号。", sources={})
    for x in items:
        if x["kind"] != "form":
            continue
        slots = [slot+[SPELLINGS[w] for w in slot if w in SPELLINGS] for slot in x["answer"]]
        if slots != x["answer"]:
            change(x["id"], "spelling", {"answer":slots},
                   "仅在原词对应的空位补充拼写变体，其他空位的答案顺序不变。",
                   [SPELLINGS[w] if w in {"judgement","recognise","honourable"} else w
                    for slot in x["answer"] for w in slot if w in SPELLINGS])
    return log, groups
