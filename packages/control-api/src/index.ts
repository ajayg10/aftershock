import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { startControlApiServer } from "./server.js";

export * from "./server.js";

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  await startControlApiServer();
}
