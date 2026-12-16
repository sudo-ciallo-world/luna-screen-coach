import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[2]
env = os.environ.copy()
env.pop("ELECTRON_RUN_AS_NODE", None)
with (root / "runtime/repair-app.stdout.log").open("ab") as out, \
        (root / "runtime/repair-app.stderr.log").open("ab") as err:
    process = subprocess.Popen(
        [str(root / "node_modules/electron/dist/electron.exe"), str(root),
         "--start-hidden"],
        cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
        creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP,
        close_fds=True,
    )
    (root / "runtime/app.pid").write_text(str(process.pid) + "\n")
    print(json.dumps({"startedPid": process.pid, "startup": "hidden"}), flush=True)
    raise SystemExit(process.wait())
