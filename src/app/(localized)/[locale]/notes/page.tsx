import { LearningOwnerGate } from "@/app/components/LearningOwnerGate";
import { NotesClient } from "@/app/notes/NotesClient";

export default function NotesPage() {
  return <LearningOwnerGate><NotesClient /></LearningOwnerGate>;
}
