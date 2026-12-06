"""Verify trusted, repository-owned reference fixtures through the Python entrypoint.

This is NOT a host-mode execution option for learner submissions. It accepts no
user code or paths and must never be exposed as an API or worker fallback.
Docker resource/network boundaries are not exercised by this check.
"""
import json
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
bank = json.loads((root / "data/problems.json").read_text())
count = 0
for problem in bank:
    for case in problem["cases"]:
        process = subprocess.run(
            [sys.executable, str(root / "runner/entry.py")],
            input=json.dumps({"code": problem["reference"], "args": case["args"]}),
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        )
        result = json.loads(process.stdout)
        assert result.get("ok") is True, (problem["id"], result)
        assert type(result["value"]) is type(case["expected"])
        assert result["value"] == case["expected"], (problem["id"], case, result)
        count += 1
print(f"PASS {count} trusted reference cases through the Python entrypoint")
print(f"Interpreter: {sys.version.split()[0]}; Docker isolation remains unverified")
