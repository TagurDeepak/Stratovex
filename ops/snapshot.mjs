// Offline PostgreSQL physical copy. Source must stay stopped throughout.
import {
  cp,
  readFile,
  lstat,
  mkdir,
  readdir,
  realpath,
} from "node:fs/promises";
import {
  resolve,
  join,
  relative,
  dirname,
  basename,
  isAbsolute,
} from "node:path";
const [, , src, dest] = process.argv;
if (!src || !dest)
  throw Error("Usage: node ops/snapshot.mjs STOPPED_PGDATA NEW_DIRECTORY");
const from = await realpath(src);
const to = join(
  await realpath(dirname(resolve(dest))),
  basename(resolve(dest)),
);
const rel = relative(from, to);
if (
  !isAbsolute(rel) &&
  !rel.startsWith(".." + (process.platform === "win32" ? "\\" : "/"))
)
  throw Error("Destination must be outside PGDATA");
const version = (await readFile(join(from, "PG_VERSION"), "utf8")).trim();
if (!/^\d+$/.test(version) || (await readdir(join(from, "pg_tblspc"))).length)
  throw Error("Expected self-contained PostgreSQL cluster");
async function checkStopped() {
  if ((await readdir(from)).includes("postmaster.pid"))
    throw Error("Stop PostgreSQL first");
}
await checkStopped();
await mkdir(to, { mode: 0o700 });
for (const entry of await readdir(from)) {
  await cp(join(from, entry), join(to, entry), {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: async (p) => {
      if ((await lstat(p)).isSymbolicLink())
        throw Error("External links unsupported");
      return true;
    },
  });
}
await checkStopped();
console.log("Cold copy complete, PostgreSQL", version);
