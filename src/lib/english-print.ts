import { createRound, modes, shuffled, type Mode, type Question, type QuestionRef } from "./english-quiz.ts";

export type Item = { mode: Mode; ref: QuestionRef };
export type Paper = { code: string; items: Item[] };
export type Section = { source: "review" | "chapter"; mode: Mode; count: string; shuffle: boolean };
export type Pool = { section: Section; ids: string[] };

export function validCount({ section, ids }: Pool) {
  return /^[1-9]\d*$/.test(section.count) && Number(section.count) <= ids.length;
}

// Reserve filtered items first. If two modes share candidates, move an earlier
// choice to a free alternative before reporting insufficient unique questions.
export function assemble(pools: Pool[], review: Item[]): Paper {
  if (!pools.length || pools.some(p => !validCount(p))) throw new Error("ENGLISH_COUNT");
  const candidates = pools.map(({ section, ids }) => section.shuffle ? shuffled(ids) : ids);
  const owners = new Map<string,number>();
  function reserve(index: number, visited: Set<number>): boolean {
    visited.add(index);
    for (const id of candidates[index]) {
      if (!owners.has(id)) {
        owners.set(id,index);
        return true;
      }
    }
    for (const id of candidates[index]) {
      const owner = owners.get(id);
      if (owner !== undefined && !visited.has(owner) && reserve(owner,visited)) {
        owners.set(id,index);
        return true;
      }
    }
    return false;
  }
  const priority = pools.map((_,i) => i).sort((a,b) =>
    Number(pools[a].section.source === "chapter") - Number(pools[b].section.source === "chapter"));
  for (const i of priority) {
    for (let n = 0; n < Number(pools[i].section.count); n++) {
      if (!reserve(i,new Set())) throw new Error("ENGLISH_OVERLAP");
    }
  }
  const history = new Map([...review].reverse().map(({mode,ref}) => [mode + ":" + ref.id,ref]));
  const items = pools.flatMap(({section:{mode,source}},i) => {
    const ids = candidates[i].filter(id => owners.get(id) === i);
    const refs = source === "chapter" ? createRound(ids,mode,ids.length,false,false).refs : ids.map(id => {
      const ref = history.get(mode + ":" + id);
      if (!ref) throw new Error("ENGLISH_VERSION");
      return ref;
    });
    return refs.map(ref => ({mode,ref}));
  });
  return { code:crypto.randomUUID().slice(0,8).toUpperCase(), items };
}

function validItem(value: unknown): value is Item {
  if (!value || typeof value !== "object" || !("mode" in value) || !modes.some(m => m === value.mode) ||
      !("ref" in value) || !value.ref || typeof value.ref !== "object") return false;
  const ref = value.ref;
  if (!("id" in ref) || typeof ref.id !== "string" || !/^[a-z0-9]+-[a-z0-9-]+$/i.test(ref.id) ||
      !("revision" in ref) || !Number.isSafeInteger(ref.revision) ||
      !("version" in ref) || !Number.isSafeInteger(ref.version)) return false;
  if (value.mode !== "choice") return !("order" in ref);
  return "order" in ref && Array.isArray(ref.order) && ref.order.length === 4 &&
    [0,1,2,3].every(i => Array.isArray(ref.order) && ref.order.includes(i));
}

export function readPaper(json: string): Paper | undefined {
  try {
    const paper: unknown = JSON.parse(json);
    if (paper && typeof paper === "object" && "code" in paper && typeof paper.code === "string" &&
        /^[0-9A-F]{8}$/.test(paper.code) && "items" in paper && Array.isArray(paper.items) &&
        paper.items.length && paper.items.every(validItem)) return {code:paper.code,items:paper.items};
  } catch {
    // The saved entry remains removable even when it cannot be opened.
  }
}

export function paperExplanation(q: Question) {
  // The original workbook number does not match the mixed paper's numbering.
  return q.explanation?.replace(/^(?:【(?:详解|解析)】)?\d+[．、.]\s*/u,"");
}

export function solution({mode,ref}: Item, q: Question) {
  if (mode === "choice" && ref.order) {
    return String.fromCharCode(65 + ref.order.indexOf(0)) + ". " + q.options?.[0];
  }
  if (q.slots && ["structure","form","multi","spell"].includes(mode)) {
    return q.slots.map((slot,i) => (q.slots?.length === 1 ? "" : "("+(i+1)+") ") + slot.join(" / ")).join("   ");
  }
  return q.answer;
}
