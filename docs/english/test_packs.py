"""Exercise history and data-integrity failures without touching actual releases."""
import json
import re
import tempfile
import unittest
from pathlib import Path

from packs import DEST, MODES, publish, read_version


class ReleaseTests(unittest.TestCase):
    def test_real_files_and_selection_index(self):
        manifest = json.loads((DEST/"manifest.json").read_bytes())
        items = {}
        for meta in manifest["packs"]:
            for x in read_version(DEST,meta)["items"]:
                self.assertNotIn(x["id"],items)
                items[x["id"]] = x
                self.assertEqual(manifest["index"][x["id"]],
                                 [x["revision"],sum(1<<MODES.index(m) for m in x["modes"])])
                if x["kind"]=="expression":
                    self.assertIn("recall",x["modes"])
                if "choice" in x["modes"]:
                    self.assertIn(x["options"][0],x["answer"])
                    self.assertEqual(len(set(x["options"])),4)
                    if x["options"][0] == "on rainy days":
                        self.assertTrue(all(w.split()[0] in {"in","at","during","on","before","after"}
                                            for w in x["options"]))
                if "slots" in x:
                    self.assertNotIn("force",x["slots"][0] if x["prompt"]=="引力" else [])
                self.assertNotIn("answerSource",x)
        self.assertEqual(len(items),1864)
        self.assertEqual(set(items),set(manifest["index"]))
        self.assertSetEqual(set(items),{t for c in manifest["chapters"] for t in c["ids"]})
        for meta in manifest["history"]:
            read_version(DEST,meta)

    def test_writing(self):
        manifest = json.loads((DEST/"manifest.json").read_bytes())
        items = {x["id"]:x for meta in manifest["packs"] if meta["id"] in {"patterns","sentences"}
                 for x in read_version(DEST,meta)["items"]}
        self.assertEqual(len(items),281)
        self.assertNotIn("patterns-exercise-077",items)
        for token, item in items.items():
            if item["kind"] == "pattern":
                self.assertEqual(item["modes"],["pattern","structure"])
                self.assertEqual(item["frame"].count("____"),len(item["slots"]))
                self.assertNotIn("____",item["sample"])
                self.assertTrue(item["explanation"])
                self.assertNotRegex(item["prompt"],r"[a-zA-Z（）()]|倒装|语序|时态|完成时|完成式|从句|宾语|谓语|定语|形容词|强调句")
                self.assertIn(item["prompt"][-1], "。？！”")
                for slot in item["slots"]:
                    for answer in slot:
                        self.assertNotRegex(item["prompt"],r"(?i)\b"+re.escape(answer)+r"\b")
            else:
                self.assertEqual(item["modes"],["translate"])
                self.assertTrue(item["hint"] and item["explanation"])
                self.assertEqual(item["core"],[items[k]["answer"] for k in item["related"]])
                if token.startswith("patterns-"):
                    self.assertTrue(item["related"])
            for other in item["related"]:
                self.assertIn(token,items[other]["related"])
                self.assertNotEqual(items[other]["kind"],item["kind"])

    def test_drafts_and_release_boundary(self):
        row = dict(id="demo-a", prompt="a", answer="a", kind="expression", modes=["recall"])
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            def make(draft=True, check=False):
                return publish(d, {"demo":dict(id="demo", items=[row])},
                               {"chapters":[{"ids":["demo-a"]}]}, check, development=draft)
            make()
            row["answer"] = "b"
            with self.assertRaises(ValueError):
                make(check=True)
            self.assertTrue((d/"demo.v1.json").exists())
            self.assertEqual(make()["history"], [])
            self.assertFalse((d/"demo.v1.json").exists())
            self.assertTrue(make(False)["published"])
            row["answer"] = "c"
            self.assertEqual(make()["history"][0]["version"], 2)
            self.assertTrue((d/"demo.v2.json").exists())

    def test_append_only_release_and_corruption(self):
        rows = [dict(id="test-"+k,prompt=k,answer=k,modes=["recall"],kind="expression")
                for k in ("a","b")]
        packs = {"test":{"id":"test","title":"test","items":rows}}
        catalog = {"chapters":[{"ids":[x["id"] for x in rows]}]}
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            old = publish(directory,packs,catalog,False)
            self.assertEqual(old,publish(directory,packs,catalog,True))
            rows[1]["answer"]="updated"
            with self.assertRaises(ValueError):
                publish(directory,packs,catalog,True)
            new = publish(directory,packs,catalog,False)
            self.assertEqual(new["history"],old["packs"])
            self.assertEqual(new["packs"][0]["version"],2)
            self.assertEqual(new["index"],{"test-a":[1,1],"test-b":[2,1]})
            self.assertEqual(read_version(directory,new["history"][0])["items"][1]["answer"],"b")
            self.assertEqual(new,publish(directory,packs,catalog,True))
            (directory/"test.v1.json").write_bytes(b"invalid")
            with self.assertRaises(ValueError):
                publish(directory,packs,catalog,False)
            self.assertEqual(read_version(directory,new["packs"][0])["items"][1]["answer"],"updated")
            with self.assertRaises(FileNotFoundError):
                read_version(directory,dict(id="test",version=3))


if __name__ == "__main__":
    unittest.main()
