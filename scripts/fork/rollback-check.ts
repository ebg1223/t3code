// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch -- standalone script with no Effect runtime: spawns two packaged servers and prints progress
// Proves that stock T3 can still open a database the fork has used. Runs stock, the fork, then
// stock again on one T3 home, and fails if the fork changed T3's schema or migrations, or if
// stock does not start afterwards. FORK.md, "Data", has the rule this enforces.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

const FIXTURE_DB = NodePath.join(import.meta.dirname, "../fixtures/desktop-launch/statev2.sqlite");

const { values } = NodeUtil.parseArgs({
  options: {
    fork: { type: "string" },
    stock: { type: "string" },
    // Always copied, never opened in place.
    db: { type: "string", default: FIXTURE_DB },
    // A folder on the database's own filesystem lets a copy-on-write filesystem share its blocks.
    "scratch-dir": { type: "string", default: NodeOS.tmpdir() },
    // Large databases can take minutes to open the first time.
    "ready-seconds": { type: "string", default: "60" },
  },
});
if (!values.fork || !values.stock) {
  throw new Error("Usage: rollback-check.ts --fork <t3> --stock <t3> [--db <sqlite>]");
}
const readyMs = Number(values["ready-seconds"]) * 1_000;

const home = NodeFS.mkdtempSync(NodePath.join(values["scratch-dir"], "t3-rollback-check-"));
const database = NodePath.join(home, "userdata/statev2.sqlite");

const freePort = async () => {
  const server = NodeNet.createServer().listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  const address = server.address();
  server.close();
  await NodeEvents.EventEmitter.once(server, "close");
  if (address === null || typeof address === "string") throw new Error("No free port.");
  return address.port;
};

const serveOnce = async (label: string, executable: string) => {
  const port = await freePort();
  const child = NodeChildProcess.spawn(
    NodePath.resolve(executable),
    ["serve", "--host", "127.0.0.1", "--port", String(port), "--no-browser"],
    {
      cwd: home,
      stdio: ["ignore", "pipe", "pipe"],
      // No PATH and no inherited variables, so it cannot find real agents or a real T3 home.
      env: {
        PATH: "",
        HOME: home,
        TMPDIR: home,
        T3CODE_HOME: home,
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_DISABLE_AUTO_UPDATE: "true",
      },
    },
  );
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const exited = NodeEvents.EventEmitter.once(child, "exit");
  const deadline = Date.now() + readyMs;
  let ready = false;
  while (!ready && child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
    ready = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2_000) }).then(
      (response) => response.status === 200,
      () => false,
    );
    if (!ready) await NodeTimersPromises.setTimeout(250);
  }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    const stopped = await Promise.race([
      exited.then(() => true),
      NodeTimersPromises.setTimeout(30_000, false, { ref: false }),
    ]);
    if (!stopped) {
      child.kill("SIGKILL");
      await exited;
    }
  }
  if (!ready) {
    throw new Error(`${label} did not start.\n${output.split("\n").slice(-30).join("\n")}`);
  }
  console.log(`${label} started and stopped.`);
};

const inspect = () => {
  const db = new NodeSqlite.DatabaseSync(database, { readOnly: true });
  try {
    return {
      schema: db
        .prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name")
        .all()
        .map((row) => JSON.stringify(row)),
      migrations: db
        .prepare("SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id")
        .all()
        .map((row) => JSON.stringify(row)),
    };
  } finally {
    db.close();
  }
};

const difference = (before: ReadonlyArray<string>, after: ReadonlyArray<string>) => [
  ...before.filter((row) => !after.includes(row)).map((row) => `- ${row}`),
  ...after.filter((row) => !before.includes(row)).map((row) => `+ ${row}`),
];

try {
  NodeFS.mkdirSync(NodePath.dirname(database), { recursive: true });
  for (const suffix of ["", "-wal"]) {
    if (NodeFS.existsSync(values.db + suffix)) {
      NodeFS.copyFileSync(values.db + suffix, database + suffix, NodeFS.constants.COPYFILE_FICLONE);
    }
  }
  await serveOnce("Stock T3", values.stock);
  const before = inspect();
  await serveOnce("The fork", values.fork);
  const after = inspect();
  const changes = [
    ...difference(before.migrations, after.migrations),
    ...difference(before.schema, after.schema),
  ];
  if (changes.length > 0) {
    throw new Error(`The fork changed T3's database.\n${changes.join("\n")}`);
  }
  await serveOnce("Stock T3 after the fork", values.stock);
  console.log("Rollback check passed.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  NodeFS.rmSync(home, { recursive: true, force: true });
}
