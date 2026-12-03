// Una rama en su propia carpeta, lista para trabajar.
//
//   npm run worktree -- <rama>                crea (o reabre) ../rumbo-<rama> y corre setup
//   npm run worktree -- <rama> --base <otra>  rama nueva desde <otra> en vez de main
//   npm run worktree -- rm <rama>             borra la carpeta y, si está fusionada, la rama
//
// También se lee la variable BASE. Los archivos ignorados que cada carpeta necesita
// (.env y similares) se copian según .worktreeinclude, el mismo archivo que lee
// Claude Code. Solo usa módulos de Node para que corra igual en Windows, sin bash.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

const USAGE = `Uso:
  npm run worktree -- <rama> [--base <otra>]
  npm run worktree -- rm <rama>`;

function git(
  args: string[],
  opts: { cwd?: string; capture?: boolean; input?: string } = {},
): { ok: boolean; status: number; out: string } {
  const r = spawnSync("git", args, {
    cwd: opts.cwd,
    input: opts.input,
    encoding: "utf8",
    stdio: [opts.input === undefined ? "inherit" : "pipe", opts.capture ? "pipe" : "inherit", "inherit"],
  });
  if (r.error) {
    console.error(`No se pudo correr git: ${r.error.message}`);
    return { ok: false, status: 1, out: "" };
  }
  return { ok: r.status === 0, status: r.status ?? 1, out: r.stdout ?? "" };
}

// La carpeta principal: aunque el script corra desde otro worktree, las carpetas
// nuevas quedan al lado de ella y los archivos se copian desde ella.
function mainCheckout(): string {
  const r = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { capture: true });
  if (!r.ok) process.exit(r.status);
  return path.dirname(path.resolve(r.out.trim()));
}

function folderFor(main: string, branch: string): string {
  return `${main}-${branch.replaceAll("/", "-")}`;
}

// Devuelve false si el nombre no sirve para una carpeta de Windows.
function checkName(branch: string): boolean {
  const name = branch.replaceAll("/", "-");
  if (/[<>:"|?*\\]/.test(name)) {
    console.error(`El nombre «${branch}» tiene caracteres que Windows no acepta en una carpeta (<>:"|?*\\).`);
    return false;
  }
  if (!/^[a-z0-9-]+$/.test(name)) {
    console.warn(
      `==> Aviso: la carpeta también es el host (<carpeta>.localhost); conviene un nombre en minúsculas, con números, - y /.`,
    );
  }
  return true;
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    let real = path.resolve(p);
    try {
      real = realpathSync(real);
    } catch {
      // Una carpeta borrada a mano sigue registrada en git: se compara su ruta tal cual.
    }
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(a) === norm(b);
}

function isWorktree(main: string, dir: string): boolean {
  const r = git(["worktree", "list", "--porcelain"], { cwd: main, capture: true });
  return r.out
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .some((line) => samePath(line.slice("worktree ".length), dir));
}

function branchExists(main: string, ref: string): boolean {
  return git(["show-ref", "--verify", "--quiet", ref], { cwd: main }).ok;
}

function printReady(dir: string): void {
  console.log(`==> Listo: cd ${dir} && npm run dev`);
}

function create(branch: string, base: string): number {
  if (!checkName(branch)) return 1;
  const main = mainCheckout();
  const dir = folderFor(main, branch);

  if (existsSync(dir)) {
    if (!isWorktree(main, dir)) {
      console.error(`${dir} ya existe y no es un worktree de este repositorio. No se hizo nada.`);
      return 1;
    }
    printReady(dir);
    return 0;
  }

  // Sin esto, una rama de otra persona que todavía no bajaste se crearía como rama
  // nueva desde main, con el mismo nombre.
  const remotes = git(["remote"], { cwd: main, capture: true }).out.split("\n");
  if (remotes.includes("origin") && !git(["fetch", "origin", "--quiet"], { cwd: main }).ok) {
    console.warn("==> Aviso: no se pudo traer origin; se sigue con las ramas que ya hay.");
  }
  // Una carpeta borrada a mano sigue registrada en git, que se niega a crearla otra vez.
  git(["worktree", "prune"], { cwd: main });

  const exists =
    branchExists(main, `refs/heads/${branch}`) || branchExists(main, `refs/remotes/origin/${branch}`);
  const add = exists
    ? git(["worktree", "add", dir, branch], { cwd: main })
    : git(["worktree", "add", "-b", branch, dir, base], { cwd: main });
  if (!add.ok) return add.status;

  copyIncluded(main, dir);

  if (!runSetup(dir)) {
    console.error(`==> Falló npm run setup en ${dir}. Cuando lo arregles, corre ahí: npm run setup`);
    return 1;
  }
  printReady(dir);
  return 0;
}

function remove(branch: string): number {
  const main = mainCheckout();
  const dir = folderFor(main, branch);

  // npm run cambia el directorio a la raíz del paquete; INIT_CWD es donde estaba la terminal.
  const cwds = [process.cwd(), process.env.INIT_CWD].filter((p): p is string => !!p);
  const inside = cwds.some((cwd) => {
    const rel = path.relative(path.resolve(dir), path.resolve(cwd));
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
  if (inside) {
    console.error(`Estás dentro de ${dir}: corre el comando desde otra carpeta (por ejemplo, ${main}).`);
    return 1;
  }

  // Sin --force: git se niega si hay cambios o archivos nuevos sin cometer. Los
  // ignorados (la base, node_modules, .env) se borran con la carpeta.
  if (!git(["worktree", "remove", dir], { cwd: main }).ok) {
    console.error("==> No se borró nada.");
    return 1;
  }
  console.log(`==> Se borró ${dir}`);

  if (branchExists(main, `refs/heads/${branch}`) && !git(["branch", "-d", branch], { cwd: main }).ok) {
    console.log(`==> La rama ${branch} sigue ahí: no está fusionada.`);
  }
  return 0;
}

// Copia los archivos que calzan con .worktreeinclude y que, además, git ignora: un
// archivo sin cometer que no está ignorado no se copia.
function copyIncluded(main: string, dir: string): void {
  if (!existsSync(path.join(main, ".worktreeinclude"))) return;
  const listed = git(["ls-files", "-z", "--others", "--ignored", "--exclude-from=.worktreeinclude"], {
    cwd: main,
    capture: true,
  });
  if (!listed.ok || listed.out === "") return;
  // check-ignore sale con 1 cuando ninguno está ignorado: no es un error.
  const ignored = git(["check-ignore", "-z", "--stdin"], { cwd: main, capture: true, input: listed.out });
  const files = ignored.out
    .split("\0")
    .filter((f) => f !== "" && !f.split("/").some((part) => part === "node_modules" || part === ".venv"));
  for (const file of files) {
    const to = path.join(dir, file);
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(path.join(main, file), to, { preserveTimestamps: true });
    console.log(`==> Copiado ${file}`);
  }
}

function runSetup(dir: string): boolean {
  // En Windows npm es npm.cmd, que Node no lanza sin shell. Con npm run, npm deja la
  // ruta de su propio programa en npm_execpath: Node lanza Node, sin shell.
  const execpath = process.env.npm_execpath;
  const r = execpath
    ? spawnSync(process.execPath, [execpath, "run", "setup"], { cwd: dir, stdio: "inherit" })
    : spawnSync("npm", ["run", "setup"], { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
  if (r.error) console.error(`No se pudo correr npm: ${r.error.message}`);
  return r.status === 0;
}

function usage(): number {
  console.error(USAGE);
  return 1;
}

function cli(argv: string[]): number {
  if (argv[0] === "rm") {
    const branch = argv[1];
    return argv.length === 2 && branch && !branch.startsWith("-") ? remove(branch) : usage();
  }

  let base = process.env.BASE || "main";
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--base") {
      const next = argv[++i];
      if (!next) return usage();
      base = next;
    } else if (arg.startsWith("-")) {
      return usage();
    } else {
      rest.push(arg);
    }
  }
  return rest.length === 1 ? create(rest[0]!, base) : usage();
}

process.exit(cli(process.argv.slice(2)));
