"""The tracked pre-push hook keeps creation-chain playgrounds local without blocking cleanup."""
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

HOOK = Path(__file__).resolve().parents[1] / "hooks" / "pre-push"
ZERO = "0" * 40
COMMIT = "1" * 40


class PrePushHookTests(unittest.TestCase):
    def push(self, remote_ref, local_sha=COMMIT):
        return subprocess.run(
            [str(HOOK), "origin", "https://example.invalid/repository.git"],
            input=f"refs/heads/jesse {local_sha} {remote_ref} {ZERO}\n",
            text=True, capture_output=True,
        )

    def test_protected_remote_refs_are_refused_even_from_another_local_branch(self):
        for branch in ["fortknightdev", "forknifedev"]:
            result = self.push(f"refs/heads/{branch}")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("parked local-only", result.stderr)

    def test_ordinary_refs_and_protected_deletes_are_allowed(self):
        self.assertEqual(self.push("refs/heads/jesse").returncode, 0)
        self.assertEqual(self.push("refs/heads/fortknightdev", ZERO).returncode, 0)

    def test_hook_is_executable(self):
        self.assertTrue(os.access(HOOK, os.X_OK))

class RealPrePushHookTests(unittest.TestCase):
    def test_real_git_push_enforces_remote_names_and_allows_cleanup(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            work = root / "work"
            remote = root / "remote.git"
            work.mkdir()
            environment = os.environ.copy()
            environment.update({"HOME": str(root), "GIT_CONFIG_GLOBAL": str(root / "global"),
                                "GIT_CONFIG_SYSTEM": str(root / "system")})
            (root / "global").touch()
            (root / "system").touch()
            def git(*arguments, check=True):
                return subprocess.run(["git", *arguments], cwd=work, env=environment,
                                      text=True, capture_output=True, check=check)

            git("init", "--quiet")
            git("config", "user.name", "Test Person")
            git("config", "user.email", "test@example.com")
            (work / "file.txt").write_text("content\n", encoding="utf-8")
            git("add", "file.txt")
            git("commit", "--quiet", "-m", "initial")
            git("remote", "add", "origin", str(remote))
            subprocess.run(["git", "init", "--bare", "--quiet", str(remote)], check=True)
            installed = work / ".git" / "hooks" / "pre-push"
            installed.write_bytes(HOOK.read_bytes())
            installed.chmod(0o755)

            git("push", "--quiet", "origin", "HEAD:ordinary")
            for branch in ["fortknightdev", "forknifedev"]:
                result = git("push", "origin", f"HEAD:{branch}", check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("parked local-only", result.stderr)
            commit = git("rev-parse", "HEAD").stdout.strip()
            subprocess.run(["git", "--git-dir", str(remote), "update-ref", "refs/heads/fortknightdev", commit], check=True)
            git("push", "--quiet", "origin", ":fortknightdev")


if __name__ == "__main__":
    unittest.main()
