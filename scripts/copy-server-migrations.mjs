import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const target = resolve("dist/apps/server/migrations");
mkdirSync(target, { recursive: true });
cpSync(resolve("migrations"), target, { recursive: true });
