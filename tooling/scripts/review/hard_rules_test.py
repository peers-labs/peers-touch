#!/usr/bin/env python3
"""Exercise hard-rule scope through real fixture-tree scans."""

import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


class HardRuleScopeTest(unittest.TestCase):
    def scan(self, files):
        with tempfile.TemporaryDirectory(prefix="pt-hard-rules-") as directory:
            root = Path(directory)
            for relative, text in files.items():
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding="utf-8")
            return subprocess.run(
                [str(ROOT / "tooling/scripts/review/hard-rules.sh"),
                 "--fixture-dir", directory],
                cwd=ROOT, capture_output=True, text=True, check=False,
            )

    def test_portability_preserves_only_dated_historical_evidence(self):
        home_path = "/" + "Users" + "/fixture/project/source.ts"
        result = self.scan({
            "docs/context/implementation-reports/20261118-source.json":
                '{"source": "' + home_path + '"}\n',
            "docs/context/implementation-reports/20261118-source.md": home_path,
        })
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for relative in (
            "docs/architecture/design.md",
            "docs/context/implementation-reports/current-plan.md",
            "docs/context/implementation-reports/20261118-config.yaml",
            "docs/context/implementation-reports/nested/20261118-source.md",
            "tooling/skills/pt-sample/SKILL.md",
            "config/runtime.json",
        ):
            with self.subTest(path=relative):
                result = self.scan({relative: home_path})
                self.assertEqual(result.returncode, 1)
                self.assertEqual(
                    result.stdout.count("[user-home-absolute-path]"), 1,
                    result.stdout,
                )

    def test_vendor_does_not_exempt_secrets_or_authored_minified_source(self):
        bad_source = "console.log('trace'); try {} catch (error) {}\n"
        for prefix in ("vendor", "third_party", "node_modules"):
            with self.subTest(prefix=prefix):
                result = self.scan({f"docs/prototype/{prefix}/library.min.js": bad_source})
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                result = self.scan({
                    f"docs/prototype/{prefix}/library.min.js":
                        bad_source + "const password = 'fixture-only';\n",
                })
                self.assertEqual(result.returncode, 1)
                self.assertIn("[secret-exposure]", result.stdout)
                self.assertNotIn("[debug-statement]", result.stdout)
                self.assertNotIn("[silent-error]", result.stdout)
        for relative in (
            "docs/prototype/_shared/js/library.min.js",
            "apps/desktop/src/vendorish/library.min.js",
            "docs/context/implementation-reports/20261118-check.js",
        ):
            with self.subTest(path=relative):
                result = self.scan({relative: bad_source})
                self.assertEqual(result.returncode, 1)
                self.assertIn("[debug-statement]", result.stdout)
                self.assertIn("[silent-error]", result.stdout)

    def test_protocol_output_is_not_debug_output(self):
        result = self.scan({
            "tooling/session.mjs": "process.stdout.write(JSON.stringify({ok:true}) + '\\n');\n",
            "tooling/setup.sh": "python3 <<'PY'\nimport sys\nsys.stdout.write('value\\n')\nPY\n",
        })
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_explicit_synthetic_credentials_are_limited_to_test_files(self):
        result = self.scan({
            "apps/desktop/src/example.test.tsx":
                "const response = { secret: 'pt-test-only:issued' };\n",
            "packages/example/example.spec.js":
                "const password = 'pt-test-only:password';\n",
            "packages/ui/composite/src/example/example.copy.ts":
                "const en = { secret: 'App Secret', password: 'Password' };\n"
                "const zh = { secret: '密钥，仅显示一次' };\n",
        })
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

        known_token = "ghp_" + "A" * 36
        for relative, text in (
            ("apps/desktop/src/example.ts", "const secret = 'pt-test-only:issued';"),
            ("apps/desktop/src/example.test.tsx", "const response = { secret: 'unmarked-value' };"),
            ("apps/desktop/src/example.spec.js", "const password = 'pt-test-only:issued.extra';"),
            ("packages/example/example.copy.ts", "const secret = 'unmarked-value';"),
            ("packages/example/example.copy.ts", "const en = { secret: '" + known_token + "' };"),
            ("apps/desktop/src/example.test.tsx",
             "const response = { secret: 'pt-test-only:" + known_token + "' };"),
            ("apps/desktop/src/example.test.tsx",
             "const secret = 'pt-test-only:issued'; const password = 'unmarked-value';"),
        ):
            with self.subTest(path=relative, source=text):
                result = self.scan({relative: text})
                self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                self.assertIn("[secret-exposure]", result.stdout)


if __name__ == "__main__":
    unittest.main()
