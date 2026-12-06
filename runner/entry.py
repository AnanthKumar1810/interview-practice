"""One disposable container receives one input. Expected outputs stay outside it."""
import json
import resource
import subprocess
import sys

payload = json.loads(sys.stdin.buffer.read(65537))
code = payload["code"]
args = payload["args"]
if not isinstance(code, str) or len(code) > 30000:
    raise ValueError("Invalid code size")

wrapper = r'''
import contextlib, json, sys
data=json.load(sys.stdin)
namespace={"__name__":"__candidate__"}
with contextlib.redirect_stdout(sys.stderr):
    exec(compile(data["code"],"<candidate>","exec"),namespace)
    result=namespace["solve"](*data["args"])
sys.stdout.write(json.dumps(result,allow_nan=False,separators=(",",":")))
'''

def limits():
    resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
    resource.setrlimit(resource.RLIMIT_AS, (96 * 1024 * 1024, 96 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))

try:
    result = subprocess.run(
        [sys.executable, "-I", "-c", wrapper],
        input=json.dumps({"code": code, "args": args}).encode(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=3,
        preexec_fn=limits,
        check=False,
    )
    if result.returncode != 0:
        print(json.dumps({"ok": False, "status": "runtime_error"}))
    elif len(result.stdout) > 16384:
        print(json.dumps({"ok": False, "status": "output_limit"}))
    else:
        value = json.loads(result.stdout)
        print(json.dumps({"ok": True, "value": value}, allow_nan=False))
except subprocess.TimeoutExpired:
    print(json.dumps({"ok": False, "status": "time_limit"}))
except Exception:
    print(json.dumps({"ok": False, "status": "runtime_error"}))
