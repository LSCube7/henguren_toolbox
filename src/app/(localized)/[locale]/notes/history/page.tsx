import { LearningOwnerGate } from "@/app/components/LearningOwnerGate";
import { NotesHistoryClient } from "@/app/notes/history/NotesHistoryClient";

export default function NotesHistoryPage() {
  return <LearningOwnerGate><NotesHistoryClient /></LearningOwnerGate>;
}
