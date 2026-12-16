"""Offline contract tests. No model weights or conversion packages required."""
import hashlib
from pathlib import Path
import re
import tempfile
import unittest

from build_pack import INPUTS, OUTPUTS, SOURCES, digest, manifest, stage


class PackTests(unittest.TestCase):
    def test_pins_and_language_routes(self):
        languages = []
        for suffix, source in SOURCES.items():
            self.assertEqual(source["model"], f"Helsinki-NLP/opus-mt-en-{suffix}")
            self.assertRegex(source["revision"], r"^[0-9a-f]{40}$")
            self.assertEqual(set(source["files"]), INPUTS)
            for name, pin in source["files"].items():
                pattern = r"sha256:[0-9a-f]{64}" if name == "pytorch_model.bin" else r"git:[0-9a-f]{40}"
                self.assertIsNotNone(re.fullmatch(pattern, pin))
            languages.extend(source["languages"])
        self.assertCountEqual(languages, "lv lt sv et sk el he ga mt".split())
        self.assertEqual(SOURCES["bat"]["languages"], {"lv": ">>lav<<", "lt": ">>lit<<"})
        self.assertEqual(SOURCES["gmq"]["languages"], {"sv": ">>swe<<"})

    def test_weights_and_config_are_verified_before_conversion(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in INPUTS:
                (root / name).write_bytes(b"test\n")
            pins = {k: "git:9daeafb9864cf43055ae93beb0afd6c7d144bfa4" for k in INPUTS}
            pins["pytorch_model.bin"] = "sha256:" + hashlib.sha256(b"test\n").hexdigest()
            (root / "untrusted.py").write_text("raise Exception()")
            stage(root, root / "verified", {"files": pins})
            self.assertEqual({p.name for p in (root / "verified").iterdir()}, INPUTS)
            for name in ["config.json", "pytorch_model.bin"]:
                (root / name).write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "Digest mismatch"):
                    stage(root, root / ("failed-" + name), {"files": pins})
                (root / name).write_bytes(b"test\n")

    def test_full_manifest_is_content_addressed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(len(OUTPUTS), 6)
            for name in OUTPUTS:
                target = root / name
                target.parent.mkdir(exist_ok=True)
                target.write_bytes(b"data")
            first = manifest(root, SOURCES["bat"])
            self.assertEqual(first["bytes"], 24)
            self.assertEqual(first["files"]["config.json"]["sha256"], digest(root / "config.json"))
            (root / "config.json").write_bytes(b"edit")
            self.assertNotEqual(first["build"], manifest(root, SOURCES["bat"])["build"])
            (root / "config.json").unlink()
            with self.assertRaises(ValueError):
                manifest(root, SOURCES["bat"])


if __name__ == "__main__":
    unittest.main()
