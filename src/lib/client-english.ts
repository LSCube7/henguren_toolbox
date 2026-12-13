"use client";

import { initializeLearningStorage, readLearningPartition, updateLearningPartition } from "./client-learning-storage";
import { emptyEnglish, replaceRound, type Round, type LocalEnglish } from "./english-quiz";

export type EnglishSession = LocalEnglish & { owner: string };

export async function readEnglish(): Promise<EnglishSession> {
  await initializeLearningStorage();
  const { owner, english } = await readLearningPartition();
  return { owner, ...(english ?? emptyEnglish) };
}

export function saveEnglish({ owner, serial }: EnglishSession, round: Round) {
  return updateLearningPartition(owner, partition => {
    const english = replaceRound(partition.english ?? emptyEnglish, serial, round);
    return { partition: { ...partition, english }, result: { owner, ...english } };
  }, false, round.responses.length > round.cursor);
}
