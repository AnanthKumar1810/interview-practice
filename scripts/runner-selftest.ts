import assert from "node:assert/strict";
import { execute } from "../src/lib/docker-runner";
const cases = [
  {
    label: "correct computation",
    code: "def solve(x): return x+1",
    args: [2],
    accept: (r: any) => r.ok && r.value === 3,
  },
  {
    label: "infinite loop stops",
    code: "def solve():\n    while True: pass",
    args: [],
    accept: (r: any) => !r.ok,
  },
  {
    label: "network is unavailable",
    code: "def solve():\n    import socket\n    try:\n        socket.create_connection(('1.1.1.1',443),1)\n        return False\n    except OSError: return True",
    args: [],
    accept: (r: any) => r.ok && r.value === true,
  },
  {
    label: "root filesystem is read-only",
    code: "def solve():\n    try:\n        open('/probe','w').write('x')\n        return False\n    except OSError: return True",
    args: [],
    accept: (r: any) => r.ok && r.value === true,
  },
  {
    label: "excessive output is bounded",
    code: "def solve(): return 'x'*1000000",
    args: [],
    accept: (r: any) => !r.ok,
  },
  {
    label: "large allocations fail",
    code: "def solve(): return len(bytearray(400*1024*1024))",
    args: [],
    accept: (r: any) => !r.ok,
  },
];
for (const test of cases) {
  const result = await execute(test.code, test.args);
  assert.ok(test.accept(result), test.label);
  console.log(`PASS ${test.label}`);
}
console.log(
  "Runner checks passed. These checks do not certify resistance to kernel/container escapes.",
);
