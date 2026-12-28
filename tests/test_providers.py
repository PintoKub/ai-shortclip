"""Other model providers: right address and key, nothing of the Claude login, honest costs, no job a model cannot do."""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "blocky")]

from pipeline import agents  # noqa: E402
from pipeline.events import Events  # noqa: E402
from shortclip import external, providers  # noqa: E402

M = "route:cheap-1"


class ProviderTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root = Path(t.name)
        (self.root / "config").mkdir()
        shutil.copy(ROOT / "config/models.json", self.root / "config/models.json")
        (self.root / "config/providers.json").write_text(json.dumps({"note": "n", "route": {
            "label": "Route", "base_url": "https://route.example/v1", "key_env": "TEST_ROUTE_KEY", "models": []}}))
        p = mock.patch.dict(os.environ, {"TEST_ROUTE_KEY": "k-1"})
        p.start()
        self.addCleanup(p.stop)

    def tested(self, **can):
        providers.add(M, 1, 10, self.root)
        d = providers.load(self.root)
        d["route"]["models"][0]["tested"] = {"can": can}
        providers._save(self.root, d)

    def test_claude_models_are_untouched(self):
        env = {"ANTHROPIC_API_KEY": "sk", "X": "1"}
        self.assertEqual(providers.launch("sonnet", env, self.root), ("sonnet", env))

    def test_the_claude_login_never_travels_to_another_provider(self):
        name, env = providers.launch(M, {"ANTHROPIC_API_KEY": "sk-secret", "CLAUDE_CODE_OAUTH_TOKEN": "tok", "CLAUDE_CODE_USER_EMAIL": "me@x", "PATH": "/bin"}, self.root)
        self.assertEqual((name, env["ANTHROPIC_BASE_URL"], env["ANTHROPIC_AUTH_TOKEN"], env["PATH"]), ("cheap-1", "https://route.example", "k-1", "/bin"))
        self.assertFalse(any(v in ("sk-secret", "tok", "me@x") for v in env.values()))
        self.assertNotEqual(env["CLAUDE_CONFIG_DIR"], str(Path.home() / ".claude"))

    def test_no_key_or_plain_http_or_unknown_provider_is_an_error_not_a_fallback(self):
        with mock.patch.dict(os.environ, {"TEST_ROUTE_KEY": ""}), self.assertRaisesRegex(providers.ProviderError, "TEST_ROUTE_KEY"):
            providers.launch(M, {}, self.root)
        with self.assertRaises(providers.ProviderError):
            providers.launch("nobody:x", {}, self.root)
        d = providers.load(self.root)
        d["route"]["base_url"] = "http://route.example"
        providers._save(self.root, d)
        with self.assertRaisesRegex(providers.ProviderError, "https"):
            providers.launch(M, {}, self.root)

    def test_costs_use_our_prices(self):
        res = {"total_cost_usd": 9.9, "usage": {"input_tokens": 1_000_000, "output_tokens": 100_000}}
        self.assertEqual(providers.cost_of("sonnet", res, self.root), (9.9, True))
        providers.add(M, root=self.root)
        self.assertEqual(providers.cost_of(M, res, self.root), (9.9, False))  # no price: only an estimate
        providers.add(M, "1", "10", self.root)
        self.assertEqual(providers.cost_of(M, res, self.root), (2.0, True))

    def test_a_model_only_gets_jobs_it_passed(self):
        self.tested(thai=True, files=False, image=False, search=False)
        self.assertEqual(external.set_models(self.root, {"packager": M})["packager"], M)
        for role in ("writer", "look", "research"):
            with self.assertRaises(ValueError, msg=role):
                external.set_models(self.root, {role: M})
        saved = json.loads((self.root / "config/models.json").read_text())
        self.assertFalse(any(":" in c["id"] for c in saved["choices"]), "provider models live in providers.json only")

    def test_the_test_catches_a_model_that_only_pretends(self):
        def liar(model, prompt, tools, cwd, schema, root):
            return {"answer": {"sentence": "ไข่ตุ๋นหัวเราะโจรส่งพัสดุ", "total": 42, "number": "1234567", "url": "https://made.up/"}, "text": "done", "cost": 0.01, "seen": "[]"}
        r = providers.test(M, self.root, run=liar)
        self.assertEqual(r["can"], {"thai": True, "files": False, "image": False, "search": False})
        self.assertEqual(providers.missing_for("look", M, self.root), ["files", "image"])

    def test_an_outage_is_not_recorded_as_a_weak_model(self):
        self.tested(thai=True)
        def down(*a):
            raise providers.ProviderError("HTTP 404 cooling off")
        with self.assertRaisesRegex(providers.ProviderError, "cooling off"):
            providers.test(M, self.root, run=down)
        self.assertEqual(providers.missing_for("packager", M, self.root), [])

    def test_an_expensive_run_is_stopped_by_our_own_count(self):
        fake = self.root / "bin/claude"
        fake.parent.mkdir()
        fake.write_text("#!/usr/bin/env python3\nimport json,time\nfor i in range(200):\n"
                        " print(json.dumps({'type':'assistant','message':{'id':str(i),'content':[],'usage':{'input_tokens':100000,'output_tokens':0}}}),flush=True); time.sleep(.02)\n")
        fake.chmod(0o755)
        providers.add(M, 1, 10, self.root)
        ep = self.root / "s/ep1"
        ep.mkdir(parents=True)
        real = {n: getattr(providers, n) for n in ("launch", "spec_of", "cost_of")}
        purse = agents.Purse(1.0)
        with mock.patch.object(agents, "ROOT", self.root), mock.patch.dict(os.environ, {"PATH": f"{fake.parent}:{os.environ['PATH']}"}), \
                mock.patch.object(providers, "launch", lambda m, e, r=None: real["launch"](m, e, self.root)), \
                mock.patch.object(providers, "spec_of", lambda m, r=None: real["spec_of"](m, self.root)), \
                mock.patch.object(providers, "cost_of", lambda m, x, r=None: real["cost_of"](m, x, self.root)), \
                self.assertRaises(agents.AgentError):
            agents.run(Events(ep), "packager", "clip-packager", "x", ep, purse, model=M)
        self.assertTrue(1.0 <= purse.spent < 2.0, purse.spent)

    def test_page_never_shows_the_key(self):
        from dashboard import flow_page
        with mock.patch.dict(os.environ, {"TEST_ROUTE_KEY": "very-secret-key"}):
            page = json.dumps(flow_page.models(self.root))
        self.assertNotIn("very-secret-key", page)
        self.assertIn('"key": true', page)
        for bad in ({"do": "use", "role": "owner", "model": M}, {"do": "add", "model": "route:../../x y"}, {"do": "add", "model": M, "price_in": "-3"}, {"do": "x"}):
            with self.assertRaises(flow_page.bs.StudioError, msg=str(bad)):
                flow_page.models_act(bad, self.root)


if __name__ == "__main__":
    unittest.main()
