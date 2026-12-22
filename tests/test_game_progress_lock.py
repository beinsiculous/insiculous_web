"""Web Lock coordination and storage-blocked fallback for game-progress mutations."""
import json
import unittest

from helpers import REPOSITORY_ROOT, STDIN_PRELUDE, run_node

LOCK_MODULE = (REPOSITORY_ROOT / "src" / "lib" / "game-progress-lock.js").as_uri()


class ProgressLockTests(unittest.TestCase):
    def test_busy_exclusive_lock_never_runs_the_mutation(self):
        script = (
            f'import {{ withExclusiveGameProgressMutation }} from {json.dumps(LOCK_MODULE)};'
            + 'Object.defineProperty(globalThis,"navigator",{value:{locks:{request:(_n,_o,c)=>c(null)}},configurable:true});'
            + 'let ran=false; const result=await withExclusiveGameProgressMutation(()=>{ran=true});'
            + 'process.stdout.write(JSON.stringify({result,ran}));'
        )
        self.assertEqual(run_node(script, []), {"result": {"status": "busy"}, "ran": False})

    def test_no_lock_api_allows_only_the_explicit_fallback(self):
        script = (
            f'import {{ withExclusiveGameProgressMutation }} from {json.dumps(LOCK_MODULE)};'
            + 'Object.defineProperty(globalThis,"navigator",{value:{},configurable:true});'
            + 'const refused=await withExclusiveGameProgressMutation(()=>1);'
            + 'const allowed=await withExclusiveGameProgressMutation(()=>1,{allowWithoutLock:true});'
            + 'process.stdout.write(JSON.stringify({refused,allowed}));'
        )
        self.assertEqual(run_node(script, []), {"refused": {"status": "unavailable"},
                                                "allowed": {"status": "ok", "value": 1}})

    def test_fallback_fence_blocks_only_game_writes(self):
        script = (
            f'import {{ fenceGameSaves }} from {json.dumps(LOCK_MODULE)};'
            + 'const writes=[]; globalThis.Storage=class { setItem(key,value){writes.push([key,value])} };'
            + 'const storage=new Storage(); fenceGameSaves();'
            + 'storage.setItem("beinsiculous.games.bratdog.scores","bad");'
            + 'storage.setItem("beinsiculous.achievements","ok");'
            + 'process.stdout.write(JSON.stringify(writes));'
        )
        self.assertEqual(run_node(script, []), [["beinsiculous.achievements", "ok"]])

    def test_fenced_storage_probe_does_not_report_writes_available(self):
        script = (
            f'import {{ fenceGameSaves, gameStorageWritable }} from {json.dumps(LOCK_MODULE)};'
            + 'globalThis.Storage=class { setItem(){} removeItem(){} };'
            + 'globalThis.localStorage=new Storage(); fenceGameSaves();'
            + 'process.stdout.write(JSON.stringify(gameStorageWritable()));'
        )
        self.assertFalse(run_node(script, []))


if __name__ == "__main__":
    unittest.main()
