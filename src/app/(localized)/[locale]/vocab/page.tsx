import { LearningOwnerGate } from "@/app/components/LearningOwnerGate";
import { VocabClient } from "@/app/vocab/VocabClient";

export default function VocabPage() {
  return <LearningOwnerGate><VocabClient /></LearningOwnerGate>;
}
