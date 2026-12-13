import { chapters, mastery, type Grade, type Mode, type Question, type QuestionRef, type ResponseRecord, type Round } from "./english-quiz.ts";
import { referenceKey } from "./client-english-packs.ts";

export type ReviewEntry = {
  key: string;
  ref: QuestionRef;
  mode: Mode;
  question?: Question;
  chapters: typeof chapters;
  attempts: { roundId: string; response: ResponseRecord }[];
  grade: Grade;
  concepts: string[];
  search: string;
};
export const all = "*";
export const initialFilters = { roundId:"", topic:all, chapter:all, mode:all, grade:all, concept:all, search:"" };
export type ReviewFilters = typeof initialFilters;

const memberships = new Map<string, typeof chapters>();
for (const chapter of chapters) {
  for (const id of chapter.ids) {
    const existing = memberships.get(id) ?? [];
    if (!existing.includes(chapter)) existing.push(chapter);
    memberships.set(id,existing);
  }
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().trim().replace(/[’‘]/g,"'").replace(/\s+/g," ");
}

function conceptsFor(q: Question | undefined, sources: typeof chapters) {
  if (!q) return [];
  const concepts = [
    ...(q.core ?? []),
    ...(q.frame ? [q.answer] : []),
    ...(q.concepts ?? []).filter(k => /^(word|phrase):/.test(k)).map(k => k.split(":")[1]),
    ...(q.hint ? [q.hint] : [])
  ];
  return [...new Set(concepts.length ? concepts : sources.map(c => c.title))];
}

export function reviewEntries(rounds: Round[], questions: Map<string, Question>) {
  const grouped = new Map<string,ReviewEntry>();
  for (const r of rounds) {
    r.responses.forEach((response,i) => {
      const ref = r.refs[i];
      const id = referenceKey(ref);
      const key = id + ":" + r.mode;
      let entry = grouped.get(key);
      if (!entry) {
        const q = questions.get(id);
        const question = q?.modes.includes(r.mode) ? q : undefined;
        const sources = memberships.get(ref.id) ?? [];
        const concepts = conceptsFor(question,sources);
        entry = { key, ref, mode:r.mode, attempts:[], question, chapters:sources, concepts,
          grade:response.grade, search:normalize([ref.id,question?.prompt,question?.answer,question?.sample,
            question?.alternative,question?.explanation,...concepts,...(question?.slots?.flat() ?? []),
            ...sources.map(c => c.title)].join(" ")) };
        grouped.set(key,entry);
      }
      entry.attempts.push({roundId:r.id,response});
    });
  }
  const rows = [...grouped.values()];
  for (const row of rows) {
    row.attempts.sort((a,b) => b.response.time - a.response.time || b.roundId.localeCompare(a.roundId));
    row.grade = mastery(row.attempts[0].response);
    row.search += " " + normalize(row.attempts.flatMap(a => a.response.input ?? []).join(" "));
  }
  return rows.sort((a,b) => b.attempts[0].response.time - a.attempts[0].response.time || a.key.localeCompare(b.key));
}

export function filteredEntries(entries: ReviewEntry[], filters: ReviewFilters) {
  const { mode, grade, topic, chapter, concept } = filters;
  const query = normalize(filters.search);
  return entries.filter(row =>
    (mode === all || row.mode === mode) &&
    (grade === all || (grade === "review" ? row.grade !== "yes" : row.grade === grade)) &&
    (concept === all || (row.grade !== "yes" && row.concepts.includes(concept))) &&
    (topic === all && chapter === all || row.chapters.some(c =>
      (topic === all || c.topic === topic) && (chapter === all || c.id === chapter))) &&
    (!query || row.search.includes(query)));
}

// Different modes retain independent scoring and instructions. Reuse the
// verified version and choice order without copying a previous answer.
export function groupByMode(entries: ReviewEntry[]) {
  // The same item from two published versions needs two rounds. An ID may
  // occur only once in a round, even if the content revision has changed.
  const occurrences = new Map<string,number>();
  const groups = new Map<string,ReviewEntry[]>();
  for (const row of entries) {
    if (!row.question) continue;
    const key = row.mode + ":" + row.ref.id;
    const index = occurrences.get(key) ?? 0;
    occurrences.set(key,index+1);
    const group = row.mode + ":" + index;
    const rows = groups.get(group) ?? [];
    rows.push(row);
    groups.set(group,rows);
  }
  return [...groups.values()];
}

export function replayGroups(entries: ReviewEntry[]) {
  return groupByMode(entries).map(rows => {
    const round: Round = {
      id:crypto.randomUUID(), startedAt:Date.now(), mode:rows[0].mode, hints:false, cursor:0,
      responses:[], refs:rows.map(row => row.ref)
    };
    return { round, questions:rows.flatMap(row => row.question ?? []) };
  });
}
