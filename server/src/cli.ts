/**
 * Server CLI: `bun src/cli.ts <command>`.
 *   seed-dev [--force]                      test users and recipes (only with a local PUBLIC_URL)
 *   seed-demo [--photos DIR] [--force]      English demo library for screenshots (demo@panko.test)
 *   create-admin --email E --name N         creates an admin (password from PANKO_ADMIN_PASSWORD or random)
 *   backup --out FILE                       consistent copy of the database (VACUUM INTO)
 *   gc                                      run tombstone and blob GC now
 */
import { existsSync } from "node:fs";
import { loadConfig } from "./config";
import { seedDev } from "./seed";
import { seedDemo } from "./seed-demo";
import { createServices } from "./services";
import { randomToken } from "./util";

function args(argv: string[]): { cmd: string | undefined; flags: Record<string, string | true> } {
  const flags: Record<string, string | true> = {};
  const [cmd, ...rest] = argv;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!a.startsWith("--")) continue;
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[a.slice(2)] = next;
      i++;
    } else flags[a.slice(2)] = true;
  }
  return { cmd, flags };
}

const str = (v: string | true | undefined) => (typeof v === "string" ? v : undefined);

async function main() {
  const { cmd, flags } = args(process.argv.slice(2));
  const config = { ...loadConfig(), disableTimers: true };
  const s = createServices(config);
  try {
    switch (cmd) {
      case "seed-dev": {
        const r = await seedDev(s, { force: flags.force === true });
        console.log(`Test data ready. Password for everyone: ${r.password}`);
        for (const u of r.users) console.log(`  ${u.email} — ${u.role}`);
        console.log(`  Shared space: ${r.sharedSpaceId}`);
        break;
      }
      case "seed-demo": {
        const r = await seedDemo(s, { photos: str(flags.photos), force: flags.force === true });
        console.log(`Demo library ready: ${r.email} / ${r.password} (${r.photos} photos added)`);
        break;
      }
      case "create-admin": {
        const email = str(flags.email);
        if (!email) throw new Error("Missing --email");
        const password = process.env.PANKO_ADMIN_PASSWORD || randomToken("").slice(0, 20);
        s.accounts.checkPassword(password);
        const u = await s.accounts.createUser({ email, name: str(flags.name) ?? email.split("@")[0]!, password, isAdmin: true, verified: true });
        console.log(`Admin creado: ${u.email}`);
        if (!process.env.PANKO_ADMIN_PASSWORD) console.log(`Generated password (change it after signing in): ${password}`);
        break;
      }
      case "backup": {
        const out = str(flags.out);
        if (!out) throw new Error("Missing --out");
        if (existsSync(out)) throw new Error(`${out} already exists; not overwriting`);
        s.db.query("VACUUM INTO ?1").run(out);
        console.log(`Backup written to ${out} (blobs are in ${config.dataDir}/blobs)`);
        break;
      }
      case "gc": {
        const n = s.gcTombstones();
        const b = s.gcBlobs();
        console.log(`GC: ${n} tombstones purged, ${b.unlinked} links and ${b.deleted} blobs removed`);
        break;
      }
      default:
        console.log("Comandos: seed-dev, seed-demo, create-admin, backup, gc");
        process.exitCode = cmd ? 1 : 0;
    }
  } catch (e) {
    console.error(`Error: ${(e as Error).message}`);
    process.exitCode = 1;
  } finally {
    s.close();
  }
}

await main();
