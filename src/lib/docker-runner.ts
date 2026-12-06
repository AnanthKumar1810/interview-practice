import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
export type Execution =
  { ok: true; value: unknown } | { ok: false; status: string };
export function dockerArguments(name: string, image: string) {
  return [
    "run",
    "--rm",
    "-i",
    "--name",
    name,
    "--network",
    "none",
    "--read-only",
    "--user",
    "65534:65534",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--memory",
    "128m",
    "--memory-swap",
    "128m",
    "--cpus",
    "1",
    "--pids-limit",
    "16",
    "--ulimit",
    "nofile=64:64",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=16m,uid=65534,gid=65534",
    image,
  ];
}
async function cleanup(name: string) {
  await new Promise<void>((resolve) => {
    const child = spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
    child.once("error", () => resolve());
    child.once("exit", () => resolve());
    setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 3000).unref();
  });
}
export async function execute(
  code: string,
  args: unknown[],
): Promise<Execution> {
  const image = process.env.RUNNER_IMAGE ?? "interview-practice-runner:local",
    name = `interview-${randomUUID()}`;
  try {
    return await new Promise<Execution>((resolve) => {
      const child = spawn("docker", dockerArguments(name, image), {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "",
        size = 0,
        settled = false;
      const done = (result: Execution) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        done({ ok: false, status: "time_limit" });
      }, 6000);
      child.on("error", () => done({ ok: false, status: "runner_error" }));
      child.stdin.on("error", () => {});
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > 65536) {
          child.kill("SIGKILL");
          done({ ok: false, status: "output_limit" });
        } else stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        size += chunk.length;
        if (size > 65536) {
          child.kill("SIGKILL");
          done({ ok: false, status: "output_limit" });
        }
      });
      child.on("close", (exit) => {
        if (exit !== 0)
          return done({
            ok: false,
            status: exit === 137 ? "memory_limit" : "runtime_error",
          });
        try {
          const parsed = JSON.parse(stdout);
          if (parsed.ok === true && Object.hasOwn(parsed, "value"))
            done({ ok: true, value: parsed.value });
          else
            done({
              ok: false,
              status: ["time_limit", "output_limit", "runtime_error"].includes(
                parsed.status,
              )
                ? parsed.status
                : "runtime_error",
            });
        } catch {
          done({ ok: false, status: "runtime_error" });
        }
      });
      child.stdin.end(JSON.stringify({ code, args }));
    });
  } finally {
    await cleanup(name);
  }
}
