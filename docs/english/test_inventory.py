"""Local source-fixture regression checks, run alongside build.py --check."""
import json
import unittest

from build import compile_data, expression_groups
from concepts import deduplicate


class InventoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = compile_data()
        cls.records = {x["id"]:x for x in json.loads(cls.files["inventory.json"])}
        cls.duplicates = json.loads(cls.files["duplicates.json"])
        cls.index = json.loads(cls.files["concepts.json"])
        cls.sources = json.loads(cls.files["sources.json"])

    def test_coverage_and_provenance(self):
        self.assertEqual(len(self.sources), 8)
        self.assertEqual(len(self.records), 1864)
        self.assertEqual(len(self.duplicates), 52)
        occurrences = [n for r in self.records.values() for n in r["occurrences"]]
        self.assertEqual(len(occurrences),1916)
        self.assertEqual(len(set(occurrences)),1916)
        for x in self.duplicates:
            self.assertIn(x["id"],self.records[x["canonical"]]["occurrences"])
        for x in list(self.records.values())+self.duplicates:
            src = self.sources[x["source"]]
            if "page" in x:
                start,end = x["lines"]
                lines = src["pages"][x["page"]-1]
                self.assertTrue(lines[start-1].startswith(str(x["number"])+"."))
                self.assertLessEqual(end,len(lines))
            else:
                for k in x["paragraphs"]:
                    self.assertIn(x["id"],src["paragraphs"][str(k)]["usedBy"])

    def test_catalog_preserves_each_source_after_merging(self):
        topics = json.loads(self.files["catalog.json"])["topics"]
        self.assertEqual(len(topics),5)
        pairs = [(token,canonical) for topic in topics for source in topic["sources"]
                 for section in source["sections"] for token,canonical in section["entries"]]
        self.assertCountEqual(pairs,[(n,x["id"]) for x in self.records.values()
                                    for n in x["occurrences"]])
        self.assertIn(("formation-practice-035","formation-warmup-001"),pairs)
        self.assertIn(("names-geography-052","people-core-016"),pairs)

    def test_no_unjustified_answer(self):
        exercises = [x for x in self.records.values() if x["section"]=="exercise"]
        self.assertEqual(len(exercises),83)
        self.assertNotIn("patterns-exercise-077",self.records)
        self.assertIn("patterns-pattern-077",self.records)
        self.assertTrue(all(x["status"]=="missing_reference" and x["answer"] is None for x in exercises))
        self.assertEqual(self.records["patterns-exercise-070"]["hint"],"Whether")
        self.assertEqual(self.records["patterns-exercise-059"]["hint"],"not only, matter")

    def test_slots_and_restarted_numbering(self):
        forms = [x for x in self.records.values() if x["kind"]=="form"]
        self.assertEqual(sum(len(x["answer"]) for x in forms),289)
        self.assertEqual(self.records["conversion-conversion-035"]["answer"],
                         [[v] for v in "freezing frozen freeze froze frozen freezing".split()])
        self.assertEqual(self.records["formation-warmup-041"]["answer"],[["varied","various"],["variety"]])
        self.assertEqual(self.records["formation-warmup-007"]["initials"],["","","f",""])
        x = self.records["conversion-conversion-042"]
        self.assertEqual(x["answer"],[["advertisement"]])
        self.assertEqual(x["explanationParagraph"],109)
        self.assertEqual(self.records["formation-quiz-026"]["status"],"review")

    def test_prompt_and_answer_boundaries(self):
        self.assertEqual(self.records["daily-2021-1-476"]["prompt"],"5G网络")
        self.assertEqual(self.records["daily-exam-054"]["hint"],"expose")
        self.assertTrue(self.records["sentences-life-021"]["alternative"].startswith("The alarm"))
        self.assertTrue(self.records["sentences-life-019"]["note"].startswith("cf."))
        self.assertNotIn("cf.",self.records["sentences-life-019"]["answer"])
        self.assertEqual(expression_groups("a/b (甲;乙)；c; d"),["a/b (甲;乙)","c","d"])
        self.assertEqual(self.records["people-derived-349"]["status"],"review")

    def test_supplement_and_page_break(self):
        self.assertNotIn("适得其反",self.records["idioms-idiom-187"]["answer"])
        self.assertEqual(self.records["idioms-supplement-187"]["parent"],"idioms-idiom-187")
        self.assertTrue(self.records["idioms-idiom-224"]["answer"].endswith("life"))
        self.assertTrue(self.sources["idioms"]["pages"][6][-1].endswith("225."))

    def test_conservative_merge(self):
        sample = [dict(kind="expression", prompt="甲", answer=a, id=i)
                  for i,a in enumerate(["x","x ", "X","y","x/y"])]
        self.assertEqual([x["id"] for x in deduplicate(sample)],[0,2,3,4])
        self.assertEqual(self.records["formation-warmup-001"]["occurrences"],
                         ["formation-warmup-001","formation-practice-035"])
        self.assertEqual(len([x for x in self.records.values() if x["prompt"]=="南极"]),2)

    def test_concept_edges(self):
        self.assertEqual(set(self.index["pattern:059"]["members"]),{
            "patterns-pattern-059","patterns-exercise-057","sentences-life-021","sentences-life-053"})
        self.assertIn("patterns-exercise-057",self.index["phrase:欣喜若狂"]["members"])
        for key,entry in self.index.items():
            for token in entry["members"]:
                self.assertIn(key,self.records[token]["concepts"])
        for x in self.records.values():
            for key in x["concepts"]:
                self.assertIn(x["id"],self.index[key]["members"])


if __name__=="__main__":
    unittest.main()
