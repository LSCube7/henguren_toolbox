"""Rebuild the reviewed sample without modifying preserved raw source files."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/assets/js/notes'
if hashlib.sha256((OUT / 'raw/选必上.json').read_bytes()).hexdigest() != '8271427c8022ef74c7b167ed42a5b3302178488462957cf0068879ed418e60a5':
    raise SystemExit('Source changed: reconcile persistent IDs and review all affected questions before rebuilding.')
raw = json.loads((OUT / 'raw/选必上.json').read_text(encoding='utf-8-sig'))
annotations = raw['items'][0]['annotations']
def digest(value):
    return hashlib.sha256(value).hexdigest()
def read_output(name, fallback):
    path = OUT / name
    return json.loads(path.read_bytes()) if path.exists() else fallback

def write(name, value, newline='\n'):
    payload = json.dumps(value, ensure_ascii=False, indent=2) + '\n'
    (OUT / name).write_bytes(payload.replace('\n', newline).encode('utf-8'))

current_manifest = read_output('manifest.json', [])
if any(entry['id'] == 'lunyu-12' and entry['version'] > 1 for entry in current_manifest):
    raise SystemExit('This checkout contains the reviewed bank. Use build-reviewed.py.')

# Each tuple is correct text, followed by three deliberately reviewed distractors.
choices = {
 1: ['勤勉', '敏捷', '聪慧', '谨慎'],
 2: ['有才艺或德行的人', '熟悉道路方向的人', '拥有权势地位的人', '遵从他人命令的人'],
 3: ['如果', '但是', '而且', '因而'],
 5: ['明白', '比喻', '告知', '劝说'],
 6: ['质朴的本性', '天生的资质', '身体的状况', '社会的身份'],
 7: ['文采', '文字', '文章', '文书'],
 8: ['粗野鄙俗', '恬淡安静', '机敏圆滑', '严肃端庄'],
 9: ['虚饰浮夸', '质朴敦厚', '刚直固执', '敏捷善辩'],
 10: ['文采质朴配合适当', '文采压过质朴本性', '质朴胜过外在文采', '以外在文饰掩盖不足'],
 11: ['志向远大', '声名显赫', '学识渊博', '言辞华美'],
 12: ['盛土的竹筐', '运土的木车', '掘土的铁锹', '筑土的木板'],
 14: ['填平洼地', '平坦土地', '清理田地', '测量土地'],
 16: ['约束自己，使言行合于礼', '战胜别人，使众人服从礼', '放纵自己，使礼顺从人欲', '效法先王，使礼制重建'],
 17: ['一旦', '一天', '从前', '每天'],
 18: ['称许', '返回', '归属', '归还'],
 19: ['条目细则', '眼睛视力', '名称题目', '目标方向'],
 20: ['实践', '侍奉', '任职', '记述'],
 21: ['一个字', '一句话', '一次发言', '一个承诺'],
 22: ['老师对学生的称呼', '父亲对儿子的称呼', '长辈对幼童的称呼', '君主对臣子的称呼'],
 23: ['那', '这', '他', '谁'],
 24: ['激发人的感情', '兴办学校教育', '使国家兴盛', '发动众人起事'],
 25: ['观察政治得失、风俗盛衰', '观赏山水景物、自然风光', '观看礼乐表演、仪式场面', '审察字句章法、声韵格律'],
 26: ['提高人际交往能力', '聚集人群形成队伍', '划分人群辨别类别', '追随众人迎合意见'],
 27: ['讽刺时政', '埋怨亲友', '怨恨仇敌', '责备自己'],
 28: ['近', '远', '亲', '晚'],
}
reasons = {
 1:['误把勤于做事理解为动作迅速。','混同聪明与勤勉；教材此处释为勤勉。','谨慎是后文“慎”的意思。'],
 2:['把“道”误解为道路。','有权势不等于此处的有才艺或德行。','把道德修养误解为听从命令。'],
 3:['本句提出假设，不是转折。','本句不是递进关系。','前后不是因果连接。'],
 5:['误用“喻”的比喻义。','句中指自己明白，不是告知他人。','句中没有劝说的对象。'],
 6:['教材此处释为质朴、朴实，不是天赋才能。','这里谈质朴与文采的配合，不是在描述身体状况。','此处不指人的社会身份或地位。'],
 7:['这里不是书写符号。','这里不是一篇文章。','这里不是公文。'],
 8:['恬淡安静不等于质朴过度所显出的粗野鄙俗。','教材此处释为粗野鄙俗，不是机敏圆滑。','严肃端庄不是“质胜文”所致的粗鄙表现。'],
 9:['质朴敦厚与此处文采过度造成的虚饰浮夸不同。','此处批评虚饰，不是性格刚直固执。','此处不是赞许反应敏捷或善于辩论。'],
 10:['“彬彬”要求配合适当，不是文胜质。','这对应前文“质胜文”，不是文质兼备。','只有文饰掩盖不足，不能称为文质兼备。'],
 11:['此处说志向远大，不是已有显赫声名。','教材将“弘”落实为志向，不是知识的广博。','此处不评价言辞文采。'],
 12:['木车用于运输，但不是篑。','铁锹用于挖土，但不是篑。','木板可用于筑土，但不是篑。'],
 14:['把动宾结构误读为名词性短语。','此处是填洼，不是清理。','此处没有测量之意。'],
 16:['“克己”约束的是自己，不是战胜他人。','与约束自我的意思相反。','误将个人言行合礼理解为重建制度。'],
 17:['这是常见字面义，此处教材释为一旦。','句中不是追述过去。','句中不是表示每日重复。'],
 18:['误用“归”的返回义。','教材此处释为称许，不是归属于仁。','句中没有归还物品的意思。'],
 19:['误用“目”的器官义。','颜渊问的是具体细则，不是名称。','问的是实行仁的条目，不是目标。'],
 20:['这里宾语为“斯语”，不是侍奉某人。','颜渊表示按这些教诲去做，不是担任官职。','表示按教诲去做，不是把话记录下来。'],
 21:['“言”可泛指话语，但此处教材明确释为一个字，后文答“恕”。','此处不是计数发言次数。','此处没有许诺的意思。'],
 22:['此处孔子对学生说话，不是父子称谓。','虽可有其他称谓用法，此处专指学生。','说话者与听者不是君臣关系。'],
 23:['此处教材释为远指的“那”。','此处不是第三人称代词。','此处不是疑问代词。'],
 24:['误用“兴”的兴办义。','误用“兴”的兴盛义。','误用“兴”的发动义。'],
 25:['此处观察的是政治风俗，不是山水。','此处不是观看表演。','此处不是只分析诗的形式技巧。'],
 26:['此处强调交往能力，不是编成队伍。','此处没有分类的意思。','与人交往不等于盲从迎合。'],
 27:['此处指向时政，不是亲友。','此处不是私人仇怨。','此处不是自我责备。'],
 28:['与“迩”义相反，原句另有“远”。','侍奉父亲是近处之事，不把“迩”释成亲属。','此处不是表示时间晚。'],
}
dialogue = '颜渊问仁。子曰：“克己复礼为仁。一日克己复礼，天下归仁焉。为仁由己，而由人乎哉？”颜渊曰：“请问其目。”子曰：“非礼勿视，非礼勿听，非礼勿言，非礼勿动。”颜渊曰：“回虽不敏，请事斯语矣。”'
poetry = '子曰：“小子何莫学夫《诗》？《诗》可以兴，可以观，可以群，可以怨。迩之事父，远之事君。多识于鸟兽草木之名。”'
contexts = {
 1:'子曰：“君子食无求饱，居无求安，敏于事而慎于言，就有道而正焉，可谓好学也已。”',
 3:'子曰：“人而不仁，如礼何？人而不仁，如乐何？”',
 5:'子曰：“君子喻于义，小人喻于利。”',
 6:'子曰：“质胜文则野，文胜质则史。文质彬彬，然后君子。”',
 11:'曾子曰：“士不可以不弘毅，任重而道远。仁以为己任，不亦重乎？死而后已，不亦远乎？”',
 12:'子曰：“譬如为山，未成一篑，止，吾止也。譬如平地，虽覆一篑，进，吾往也。”',
 21:'子贡问曰：“有一言而可以终身行之者乎？”子曰：“其‘恕’乎！己所不欲，勿施于人。”'
}
for i in choices:
    if i == 2: contexts[i] = contexts[1]
    if 7 <= i <= 10: contexts[i] = contexts[6]
    if i == 14: contexts[i] = contexts[12]
    if 16 <= i <= 20: contexts[i] = dialogue
    if i >= 22: contexts[i] = poetry
questions, index = [], []
for i,a in enumerate(annotations, 1):
    aid = f'lunyu-12-a{i:03}'
    canonical = json.dumps(a,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode('utf-8')
    h = digest(canonical)
    entry = {'annotationId':aid,'rawFile':'raw/选必上.json','rawPointer':f'/items/0/annotations/{i-1}','term':a['term'],'sourceHash':h,'noteId':f"lunyu-12-p{a['textbook_page']}-{a['source_note_label']}",'disposition':'included' if i in choices else 'deferred','reason':'教材语境与脚注已核对；已逐项审查干扰项。' if i in choices else ('纯通假字说明，首版暂缓。' if i==15 else '整句解释，首版暂缓。')}
    index.append(entry)
    if i not in choices: continue
    sentence=contexts[i]
    start=sentence.index(a['term'])
    target={'text':a['term'],'start':len(sentence[:start].encode('utf-16-le'))//2,'end':len(sentence[:start+len(a['term'])].encode('utf-16-le'))//2}
    options=[{'id':f'{aid}-o{n+1}','text':t,'explanation':a['definition'] if n==0 else reasons[i][n-1]} for n,t in enumerate(choices[i])]
    # Stable, varied positions in the authored pack; the UI may shuffle once per session.
    shift=i%4
    options=options[shift:]+options[:shift]
    questions.append({'id':f'lunyu-12-q{i:03}','revision':1,'annotationId':aid,'noteId':entry['noteId'],'bookId':'selective-upper','book':'选必上','workId':'lunyu-12','title':'《论语》十二章','sentence':sentence,'target':target,'options':options,'correctOptionId':f'{aid}-o1','explanation':f"这里的“{a['term']}”应按教材释义理解：{a['definition']}",'definition':a['definition'],'sourceNoteTerm':a['source_note_term'],'sourceNoteDefinition':a['source_note_definition'],'textbookPage':a['textbook_page'],'sourceNoteLabel':a['source_note_label'],'sourceHash':h,'needsReview':False,'review':{'status':'approved','reviewer':'Codex content-review agent','reviewedAt':'2026-09-13','basis':'已目视核对本地选必上.pdf印刷44—45页（PDF第49—50页）的语境和脚注，并逐项审阅答案与干扰项；主代理已进行第二次内容检查并修订形式或语义风险项。这是代理审核，不代表用户人工验收。'}})
pack={'schemaVersion':1,'id':'lunyu-12','version':1,'bookId':'selective-upper','book':'选必上','title':'《论语》十二章','questions':questions}
# The original pack's CRLF bytes are part of its published v1 digest.
write('lunyu-12.json', pack, newline='\r\n')
sample = {'id':pack['id'],'version':1,'bookId':pack['bookId'],'book':pack['book'],'title':pack['title'],'questionCount':len(questions),'sha256':digest((OUT/'lunyu-12.json').read_bytes())}
write('manifest.json', [sample, *(entry for entry in current_manifest if entry['id'] != sample['id'])])
source_index = read_output('source-index.json', {
    'schemaVersion':1,
    'hashRule':'SHA-256 of UTF-8 json.dumps(annotation, ensure_ascii=False, sort_keys=True, separators=(comma, colon)); no trailing newline. Annotation IDs are persistent, never regenerated after source reorder.',
    'sources':[{'file':'raw/选必上.json','sha256':digest((OUT/'raw/选必上.json').read_bytes())}],
    'annotations':[],
})
source_index['annotations'] = index + [entry for entry in source_index['annotations'] if not entry['annotationId'].startswith('lunyu-12-')]
write('source-index.json', source_index)
print(f'Generated {len(questions)} questions and {len(index)} dispositions.')
practice = ['# 论语十二章试做稿', '']
review = ['# 论语十二章审核稿', '', '审核身份：Codex 内容代理；主代理已进行第二次内容检查；用户人工验收待完成。', '']
for number, q in enumerate(questions, 1):
    start, end = q['target']['start'], q['target']['end']
    sentence = q['sentence']
    practice.extend([f"## {number}. {q['target']['text']}", sentence[:start] + '**' + q['target']['text'] + '**' + sentence[end:], ''])
    review.extend([f"## {number}. {q['id']}：{q['target']['text']}", sentence, '', f"教材释义：{q['definition']}", f"原始完整脚注：〔{q['sourceNoteTerm']}〕{q['sourceNoteDefinition']}", f"来源：选必上第{q['textbookPage']}页，JSON标签{q['sourceNoteLabel']}。", ''])
    for number, option in enumerate(q['options']):
        practice.append(f"{chr(65+number)}. {option['text']}")
        kind = '正确' if option['id'] == q['correctOptionId'] else '干扰'
        review.append(f"- {option['text']}（{kind}）：{option['explanation']}")
    practice.append('')
    review.append('')
(ROOT / 'docs/notes/sample-practice.md').write_text('\n'.join(practice), encoding='utf-8')
(ROOT / 'docs/notes/sample-review.md').write_text('\n'.join(review), encoding='utf-8')
