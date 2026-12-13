"""Validate the revised handouts separately from the source-only fixture tests."""
import json
import unittest
from collections import Counter

from answer_key import blocks, check_hint
from build import compile_data


class RevisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = compile_data(revised=True)
        cls.data = {key[:-5]:json.loads(value) for key,value in cls.files.items() if key.endswith(".json")}
        cls.ids = {x["id"]:x for x in cls.data["inventory"]}
        cls.exercises = {x["number"]:x for x in cls.ids.values() if x["section"] == "exercise"}

    def test_sources_and_resolutions(self):
        self.assertEqual(len(self.data["sources"]), 9)
        self.assertEqual(len(self.ids), 1864)
        self.assertEqual(len(self.data["duplicates"]), 52)
        self.assertFalse(self.data["review"]["missingReferences"])
        self.assertFalse(self.data["review"]["issues"])
        edits = [x for x in self.data["revisions"]["changes"] if x["kind"]=="correction"]
        self.assertEqual(len(edits),11)
        self.assertCountEqual([x["id"] for x in edits], self.data["revisions"]["previousReview"]["issues"])
        for edit in edits:
            self.assertTrue(edit["reason"] and edit["sources"])
            self.assertNotEqual(edit["before"],edit["after"])
            for k,v in edit["after"].items():
                self.assertEqual(self.ids[edit["id"]][k],v)
        raw = self.data["sources"]["formation"]["paragraphs"]["283"]
        self.assertIn("stooped",raw["text"])
        self.assertIn("stopped",self.ids["formation-conversion-273"]["paragraphEdits"]["283"])

    def test_key_coverage(self):
        answers = blocks(self.data["sources"]["answerKey"]["pages"])
        self.assertEqual(set(self.exercises),set(range(1,85))-{77})
        self.assertIn("patterns-pattern-077",self.ids)
        self.assertEqual(set(self.data["revisions"]["alignment"]),{"43","59","70","81","83"})
        for n,x in self.exercises.items():
            self.assertEqual(x["status"],"self_assess")
            self.assertTrue(x["explanation"] and x["answer"])
            self.assertEqual(x["answerSource"]["first"],list(answers[n][0][:2]))
            self.assertEqual(x["answerSource"]["last"],list(answers[n][-1][:2]))
            self.assertTrue(x["answerSource"]["translations"])
            check_hint(n,x["hint"],x["answer"])
        with self.assertRaises(ValueError):
            check_hint(57,"no sooner","As soon as I opened my eyes, I saw it.")

    def test_cross_page_and_notes(self):
        self.assertIn("award sb",self.exercises[28]["answerSource"]["notes"][-1])
        for n in (41,67):
            key = self.exercises[n]["answerSource"]
            self.assertEqual(key["last"][0],key["first"][0]+1)
        self.assertTrue(self.exercises[41]["answerSource"]["translations"][0].startswith("Currently"))
        self.assertIn("architectural art",self.exercises[67]["answerSource"]["translations"][0])
        self.assertIn("Critical thinking not only matter a lot",self.exercises[59]["answerSource"]["translations"][0])
        self.assertIn("does critical thinking matter",self.exercises[59]["answer"])
        self.assertNotIn("×",self.exercises[2]["answer"])

    def test_usage_and_spelling(self):
        usages = self.data["usage"].values()
        previous = self.data["revisions"]["previousReview"]
        for pair in previous["samePrompt"]+previous["sameSlots"]:
            self.assertTrue(any(set(pair)<=set(group["members"]) for group in usages))
        self.assertEqual(self.ids["formation-quiz-026"]["answer"],[["prioritize","prioritise"]])
        self.assertEqual(self.ids["formation-warmup-002"]["answer"],[["misjudge"],["judgement","judgment"]])
        self.assertEqual(self.ids["names-geography-109"]["answer"],"the South Pole")
        self.assertEqual(self.ids["names-geography-108"]["answer"],"Antarctica")
        self.assertEqual(self.ids["daily-practice-496"]["answer"],"the Antarctic")

    def test_topics_and_concepts(self):
        topics = self.data["catalog"]["topics"]
        assigned = {x["title"] for x in topics if "people-derived-349" in x["practiceIds"]}
        self.assertEqual(assigned,{"生活表达"})
        self.assertEqual(Counter(x["status"] for x in self.ids.values()),
                         {"self_assess":1574,"keyed":187,"material":103})
        for key,group in self.data["concepts"].items():
            for token in group["members"]:
                self.assertIn(key,self.ids[token]["concepts"])
        self.assertIn("patterns-exercise-057",self.data["concepts"]["pattern:059"]["members"])


if __name__ == "__main__":
    unittest.main()
