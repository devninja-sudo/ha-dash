import { spawn } from "node:child_process";

const children = [
  ["server", ["run", "dev:server"]],
  ["web", ["run", "dev:web"]],
].map(([name, args]) => {
  const child = spawn("npm", args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  child.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(`${name} development process exited with code ${code}`);
      stopChildren();
      process.exitCode = code;
    }
  });

  return child;
});

function stopChildren() {
  for (const child of children) {
    if (child.exitCode === null) child.kill("SIGTERM");
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopChildren();
  });
}
