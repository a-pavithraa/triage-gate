// src/main.ts
import { homedir } from "node:os";
import { join as join4, resolve as resolve2 } from "node:path";

// src/approval.ts
import { appendFile, mkdir, readFile as readFile2, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

// ../triage-gate/hooks/blast.ts
var RISKY_PATH = /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|Dockerfile|docker-compose\.ya?ml)$|(^|\/)(migrations?|\.github\/workflows|terraform|infra)\/|\.(sql|tf)$/i;
var SENSITIVE_PATH = /auth|login|session|token|secret|credential|password|permission|acl|polic(y|ies)|security|crypto|(^|\/)\.env/i;
var TOO_GENERIC = new Set(["index", "main", "mod", "readme", "changelog", "license", "types", "utils", "test"]);
var SHORTEST_STEM = 4;
var CODE_FILE = /\.(c|cc|cpp|cs|go|h|hpp|java|js|jsx|kt|mjs|cjs|mts|cts|php|py|rb|rs|scala|swift|ts|tsx|vue|svelte)$/i;
function parseNumstat(numstat) {
  return numstat.split(/\r?\n/).filter((line) => line.trim() !== "").flatMap((line) => {
    const [added, removed, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (path === "" || added === undefined || removed === undefined) {
      return [];
    }
    return [
      {
        path,
        added: added === "-" ? 0 : Number(added),
        removed: removed === "-" ? 0 : Number(removed),
        isNew: false
      }
    ];
  });
}
var UNHASHED = /^0+$/;
function parseRaw(raw) {
  const parts = raw.split("\x00");
  const entries = [];
  for (let at = 0;at + 1 < parts.length; at += 2) {
    const meta = parts[at] ?? "";
    const path = parts[at + 1] ?? "";
    if (!meta.startsWith(":")) {
      break;
    }
    const [, , , blob = "", status = ""] = meta.slice(1).split(" ");
    entries.push({ path, blob: status.startsWith("D") ? null : UNHASHED.test(blob) ? undefined : blob });
  }
  return entries;
}
function stemOf(path) {
  const name = path.split("/").pop() ?? path;
  const stem = name.replace(/(\.d)?\.[^.]+$/, "");
  return !CODE_FILE.test(name) || stem.length < SHORTEST_STEM || TOO_GENERIC.has(stem.toLowerCase()) ? undefined : stem;
}
var escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var BY_CLASS_NAME = /\.(cs|java|kt|scala|swift|php)$/i;
function usersQuery(path) {
  const stem = stemOf(path);
  if (stem === undefined || /\.go$/i.test(path)) {
    return;
  }
  if (BY_CLASS_NAME.test(path)) {
    return ["-w", "-F", "-e", stem];
  }
  const name = escaped(stem);
  const pattern = /\.(c|cc|cpp|h|hpp)$/i.test(path) ? `#include *["<]([^">]*/)?${name}\\.(h|hpp)[">]` : /\.py$/i.test(path) ? `^ *(from|import) ([^ ]*[.])?${name}( |,|[.]|$)|^ *from [^ ]+ import (.*[ ,])?${name}( |,|$)` : /\.rs$/i.test(path) ? `^ *(pub )?(mod|use) ([^;]*::)?${name}( |;|::|,|})` : /\.rb$/i.test(path) ? `require(_relative)?[ (]*['"]([^'"]*/)?${name}(\\.rb)?['"]` : `['"][^'"]*/${name}(\\.[A-Za-z]+)?['"]`;
  return ["-E", "-e", pattern];
}
var withoutExtension = (path) => path.replace(/\.(d\.ts|[cm]?[jt]sx?|vue|svelte)$/i, "");
function resolved(from, spec) {
  const parts = [];
  for (const part of [...folderOf(from).split("/"), ...spec.split("/")]) {
    if (part === "..")
      parts.pop();
    else if (part !== "." && part !== "")
      parts.push(part);
  }
  return parts.join("/");
}
function names(line, from, target) {
  const specs = [...line.matchAll(/['"]([^'"]+)['"]/g)].map((found) => found[1] ?? "");
  return specs.some((spec) => spec.startsWith(".") ? withoutExtension(resolved(from, spec)) === withoutExtension(target) : withoutExtension(spec).endsWith(`/${stemOf(target)}`));
}
function countUsers(grepOutput, target) {
  const users = new Set;
  const isResolved = !BY_CLASS_NAME.test(target) && !/\.(c|cc|cpp|h|hpp|py|rs|rb)$/i.test(target);
  for (const line of grepOutput.split(/\r?\n/)) {
    const cut = line.indexOf(":");
    const from = line.slice(0, cut);
    if (cut > 0 && from !== target && CODE_FILE.test(from) && (!isResolved || names(line.slice(cut + 1), from, target))) {
      users.add(from);
    }
  }
  return users.size;
}
var lineCount = (text) => text === "" ? 0 : text.split(/\r?\n/).length - (text.endsWith(`
`) ? 1 : 0);
var folderOf = (path) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
var sharedFolder = (common, folder) => common === "" || folder === common || folder.startsWith(`${common}/`) ? common : sharedFolder(folderOf(common), folder);
function groupsOf(files) {
  const byTop = new Map;
  for (const { path } of files) {
    const top = folderOf(path).split("/").slice(0, 2).join("/");
    byTop.set(top, [...byTop.get(top) ?? [], folderOf(path)]);
  }
  return [...byTop.values()].map((folders) => {
    const shared = folders.reduce(sharedFolder);
    return { name: shared === "" ? "root" : shared, files: folders.length };
  }).sort((a, b) => b.files - a.files);
}
function blastOf(files) {
  const areas = [...new Set(files.map((file) => file.path.includes("/") ? file.path.split("/")[0] ?? "" : "."))];
  const widest = [...files].filter((file) => (file.usedBy ?? 0) > 0).sort((a, b) => (b.usedBy ?? 0) - (a.usedBy ?? 0))[0];
  return {
    files,
    lines: files.reduce((sum, file) => sum + file.added + file.removed, 0),
    areas,
    risky: files.filter((file) => RISKY_PATH.test(file.path)).map((file) => file.path),
    widest
  };
}

// ../triage-gate/hooks/change.ts
var UNTRACKED_READ = 30;
var FAN_IN_FILES = 15;
var EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var inside = (cwd) => cwd === undefined ? {} : { cwd };
var pathspec = (paths) => paths === undefined ? [] : ["--", ...paths];
async function hexOf(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function untrackedFiles(git, read, cwd, within) {
  const listed = await git(["ls-files", "--others", "--exclude-standard", ...pathspec(within)], inside(cwd)) ?? "";
  const paths = listed.split(/\r?\n/).filter(Boolean);
  return Promise.all(paths.map(async (path, at) => {
    const from = cwd === undefined ? path : `${cwd}/${path}`;
    const text = at < UNTRACKED_READ ? await read(from).catch(() => "") : "";
    const file = { path, added: lineCount(text), removed: 0, isNew: true };
    return { file, text };
  }));
}
async function stagedPaths(git, cwd) {
  const listed = await git(["diff", "--cached", "--name-only", "-z"], inside(cwd));
  return listed?.split("\x00").filter(Boolean).map((path) => `:/${path}`);
}
async function changeOf(git, read, scope, cwd, added) {
  const first = scope === "staged" ? "--cached" : "HEAD";
  const staged = added === undefined ? undefined : await stagedPaths(git, cwd);
  const limit = added === undefined || staged === undefined ? [] : pathspec([...staged, ...added]);
  const paths = limit.length === 0 ? undefined : added;
  const againstHead = await git(["diff", first, "--numstat", ...limit], inside(cwd));
  const hasHead = againstHead !== undefined || scope === "staged";
  const range = hasHead ? first : EMPTY_TREE;
  const numstat = hasHead ? againstHead : await git(["diff", EMPTY_TREE, "--numstat", ...limit], inside(cwd));
  if (numstat === undefined) {
    return;
  }
  const untracked = scope === "tree" ? await untrackedFiles(git, read, cwd, paths) : [];
  return { range, limit, ...paths === undefined ? {} : { paths }, tracked: parseNumstat(numstat), untracked };
}
async function fingerprintOf(git, { range, limit, untracked }, cwd) {
  const raw = await git(["diff", range, "--raw", "-z", "--no-abbrev", "--no-renames", ...limit], inside(cwd));
  const [prefix = "", up = ""] = (await git(["rev-parse", "--show-prefix", "--show-cdup"], inside(cwd)) ?? "").split(/\r?\n/);
  const changed = [
    ...parseRaw(raw ?? "").map(({ path, blob }) => ({ path, from: `${up}${path}`, blob })),
    ...untracked.map(({ file }) => ({ path: `${prefix}${file.path}`, from: file.path, blob: undefined }))
  ];
  const unhashed = changed.filter(({ blob }) => blob === undefined).map(({ from }) => from);
  const hashed = unhashed.length === 0 ? "" : await git(["hash-object", "--stdin-paths"], { ...inside(cwd), stdin: unhashed.join(`
`) });
  if (raw === undefined || hashed === undefined) {
    const diff = await git(["diff", range, ...limit], inside(cwd)) ?? "";
    return hexOf([diff, ...untracked.map(({ file, text }) => `${file.path}
${text}`)].join(`
`));
  }
  const blobs = hashed.split(/\r?\n/);
  let next = 0;
  const lines = changed.map(({ path, blob }) => `${path}	${blob === undefined ? blobs[next++] : blob ?? "-"}`);
  return hexOf(lines.sort().join(`
`));
}
async function usersOf(git, file, cwd) {
  const query = usersQuery(file.path);
  if (query === undefined || file.isNew) {
    return file;
  }
  const found = await git(["grep", "--full-name", ...query], inside(cwd)) ?? "";
  return { ...file, usedBy: countUsers(found, file.path) };
}
function withUsers(git, files, cwd) {
  return Promise.all(files.map((file, at) => at < FAN_IN_FILES ? usersOf(git, file, cwd) : file));
}

// src/git.ts
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
var MAX_OUTPUT = 64 * 1024 * 1024;
var nodeGit = () => (args, where = {}) => new Promise((resolve) => {
  const child = execFile("git", args, { cwd: where.cwd, encoding: "utf8", maxBuffer: MAX_OUTPUT }, (error, stdout) => resolve(error === null ? stdout : undefined));
  child.stdin?.end(where.stdin ?? "");
});
var readText = (path) => readFile(path, "utf8");

// src/approval.ts
var SELF_APPROVAL = /triage-hook\.mjs["']?\s+approve\b|triage-gate[\\/]+approved\b/;
var MOVED_ON = "The change has been edited since it was held. Ask the agent to commit again so it is judged again.";
async function stateDir(cwd) {
  const path = (await nodeGit()(["rev-parse", "--git-path", "triage-gate"], { cwd }))?.trim();
  if (path === undefined || path === "") {
    throw new Error(`${cwd} is not inside a git repository`);
  }
  const dir = isAbsolute(path) ? path : join(cwd, path);
  await mkdir(dir, { recursive: true });
  return dir;
}
async function recordHold(cwd, held) {
  await writeFile(join(await stateDir(cwd), "held.json"), JSON.stringify(held, null, 2));
}
async function approvedIn(cwd) {
  const listed = await readFile2(join(await stateDir(cwd), "approved"), "utf8").catch(() => "");
  return listed.split(/\r?\n/).filter(Boolean);
}
async function lastHold(cwd) {
  const text = await readFile2(join(await stateDir(cwd), "held.json"), "utf8").catch(() => {
    return;
  });
  return text === undefined ? undefined : JSON.parse(text);
}
async function approve(cwd) {
  const held = await lastHold(cwd);
  if (held === undefined) {
    return { ok: false, why: "Nothing is held in this repository." };
  }
  const git = nodeGit();
  const { scope, cwd: at, paths } = held.subject;
  const change = await changeOf(git, readText, scope, at, paths);
  const now = change === undefined ? undefined : await fingerprintOf(git, change, at);
  if (now !== held.fingerprint) {
    return { ok: false, why: MOVED_ON };
  }
  await appendFile(join(await stateDir(cwd), "approved"), `${held.fingerprint}
`);
  return { ok: true, reasons: held.reasons };
}

// src/codex.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";
var codexHooksFile = (env, home) => join2(env.CODEX_HOME ?? join2(home, ".codex"), "hooks.json");
var commandOf = (hookPath) => `node "${hookPath}"`;
var ours = (hookPath) => ({
  matcher: "^Bash$",
  hooks: [{ type: "command", command: commandOf(hookPath), timeout: 30, statusMessage: "triage-gate: judging the commit" }]
});
var isOurs = (group, hookPath) => group.hooks.some((hook) => hook.command === commandOf(hookPath));
var readHooks = (file) => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
function writeHooks(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(content, null, 2)}
`);
}
function installCodex(file, hookPath) {
  const content = readHooks(file);
  const groups = content.hooks?.PreToolUse ?? [];
  if (groups.some((group) => isOurs(group, hookPath))) {
    return "already there";
  }
  writeHooks(file, { ...content, hooks: { ...content.hooks, PreToolUse: [...groups, ours(hookPath)] } });
  return "added";
}
function uninstallCodex(file, hookPath) {
  const content = readHooks(file);
  const groups = content.hooks?.PreToolUse ?? [];
  const kept = groups.filter((group) => !isOurs(group, hookPath));
  if (kept.length === groups.length) {
    return "not there";
  }
  const { PreToolUse: _dropped, ...otherEvents } = content.hooks ?? {};
  writeHooks(file, { ...content, hooks: kept.length === 0 ? otherEvents : { ...otherEvents, PreToolUse: kept } });
  return "removed";
}

// src/decide.ts
import { resolve } from "node:path";

// ../triage-gate/hooks/shell.ts
var HEREDOC = /<<(?!<)-?\s*(['"]?)([A-Za-z_][\w-]*)\1/g;
var SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell"]);
var MOVES = new Set(["cd", "pushd", "set-location"]);
var LEADING_KEYWORDS = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{", "time"]);
var GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
function dropHeredocBodies(command) {
  const lines = command.split(`
`);
  const kept = [];
  for (let at = 0;at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    kept.push(line);
    for (const [, , end] of line.matchAll(HEREDOC)) {
      while (at + 1 < lines.length && (lines[at + 1] ?? "").trim() !== end) {
        at += 1;
      }
      at += 1;
    }
  }
  return kept.join(`
`);
}
function segmentsOf(source, isPosix) {
  const command = dropHeredocBodies(source);
  const segments = [[]];
  let word = "";
  let quote = "";
  let isStarted = false;
  const endWord = () => {
    if (isStarted) {
      segments[segments.length - 1]?.push(word);
    }
    word = "";
    isStarted = false;
  };
  const endSegment = () => {
    endWord();
    segments.push([]);
  };
  for (let at = 0;at < command.length; at += 1) {
    const char = command[at] ?? "";
    const next = command[at + 1] ?? "";
    if (quote !== "") {
      if (char === quote) {
        quote = "";
      } else if (isPosix && char === "\\" && quote === '"' && /[$`"\\]/.test(next)) {
        word += next;
        at += 1;
      } else {
        word += char;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
      isStarted = true;
    } else if (isPosix && char === "\\" && next === `
`) {
      at += 1;
    } else if (isPosix && char === "\\" && next !== "") {
      word += next;
      isStarted = true;
      at += 1;
    } else if (char === `
` || char === ";" || char === "|" || char === "&" || char === "(" || char === ")") {
      endSegment();
    } else if (/\s/.test(char)) {
      endWord();
    } else {
      word += char;
      isStarted = true;
    }
  }
  endWord();
  return segments.filter((words) => words.length > 0);
}
var isAssignment = (word) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
function commandWords(words) {
  const from = words.findIndex((word) => !isAssignment(word) && !LEADING_KEYWORDS.has(word));
  return from < 0 ? [] : words.slice(from);
}
var programOf = (word) => (word ?? "").replaceAll("\\", "/").split("/").pop()?.replace(/\.exe$/i, "").toLowerCase() ?? "";
var isAbsolute2 = (path) => /^([A-Za-z]:)?[\\/]/.test(path) || path.startsWith("~");
var under = (base, path) => {
  if (path === undefined)
    return base;
  if (base === undefined || isAbsolute2(path))
    return path;
  return `${base}/${path}`;
};
function gitCall(args) {
  let dir;
  let at = 0;
  while (at < args.length && (args[at] ?? "").startsWith("-")) {
    const option = args[at] ?? "";
    if (option === "-C") {
      dir = under(dir, args[at + 1]);
    }
    at += GIT_OPTIONS_WITH_VALUE.has(option) ? 2 : 1;
  }
  return { dir, verb: args[at], rest: args.slice(at + 1) };
}
var COMMIT_OPTIONS_WITH_VALUE = /^(-[a-zA-Z]*[mFCct]|--(message|file|author|date|fixup|squash|template|cleanup|reuse-message|reedit-message|trailer))$/;
var commitsAll = (word) => word === "--all" || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(word);
var REDIRECT = /^\d*(<<?-?|>>?)/;
var isBareRedirect = (word) => /^\d*(<<?-?|>>?)$/.test(word);
function commitsWorkingTree(args) {
  for (let at = 0;at < args.length; at += 1) {
    const word = args[at] ?? "";
    if (REDIRECT.test(word)) {
      if (isBareRedirect(word))
        at += 1;
      continue;
    }
    if (commitsAll(word) || word === "--" || /^(-[a-zA-Z]*[oi][a-zA-Z]*|--only|--include)$/.test(word))
      return true;
    if (COMMIT_OPTIONS_WITH_VALUE.test(word))
      at += 1;
    else if (!word.startsWith("-"))
      return true;
  }
  return false;
}
function addedBy(args) {
  const paths = [];
  let isUpdate = false;
  let isAll = false;
  for (let at = 0;at < args.length; at += 1) {
    const word = args[at] ?? "";
    if (word === "--") {
      paths.push(...args.slice(at + 1));
      break;
    }
    if (!word.startsWith("-"))
      paths.push(word);
    else if (word === "-u" || word === "--update")
      isUpdate = true;
    else if (word === "-A" || word === "--all")
      isAll = true;
    else if (/^(-[a-zA-Z]*[pie][a-zA-Z]*|--(patch|interactive|edit)|--pathspec-from-file.*)$/.test(word))
      return { scope: "tree", paths: [] };
  }
  if (paths.length > 0)
    return { scope: "tree", paths };
  return { scope: isUpdate && !isAll ? "tracked" : "tree", paths: [] };
}
function joinAdds(adds, commitDir) {
  if (adds.length === 0)
    return { scope: "tree" };
  if (adds.some((add) => add.paths.length === 0 || add.dir !== commitDir)) {
    return { scope: adds.every((add) => add.scope === "tracked" && add.dir === commitDir) ? "tracked" : "tree" };
  }
  return { scope: "tree", paths: adds.flatMap((add) => add.paths) };
}
function commitIn(command, isPosix = true, cwd) {
  let dir = cwd;
  const adds = [];
  for (const words of segmentsOf(command, isPosix)) {
    const [name, ...rest] = commandWords(words);
    const program = programOf(name);
    if (MOVES.has(program)) {
      dir = under(dir, rest.find((word) => !word.startsWith("-")));
    } else if (SHELLS.has(program)) {
      const script = rest[rest.findIndex((word) => /^-(c|command)$/i.test(word)) + 1];
      const inner = script === undefined ? undefined : commitIn(script, isPosix, dir);
      if (inner !== undefined)
        return inner;
    } else if (program === "git") {
      const call = gitCall(rest);
      if (call.verb === "add")
        adds.push({ ...addedBy(call.rest), dir: under(dir, call.dir) });
      if (call.verb === "commit") {
        const commitDir = under(dir, call.dir);
        if (adds.length === 0)
          return { cwd: commitDir, scope: commitsWorkingTree(call.rest) ? "tracked" : "staged" };
        if (commitsWorkingTree(call.rest))
          return { cwd: commitDir, scope: "tree" };
        return { cwd: commitDir, ...joinAdds(adds, commitDir) };
      }
    }
  }
  return;
}

// ../triage-gate/hooks/jev.ts
var yesNo = (instructions, yes, no) => ({
  type: "noul",
  instructions,
  criteria: { true: yes, false: no }
});
var QUESTIONS = {
  behaviour: yesNo("Does this diff change behaviour that a user or a caller of this code can observe?", "Inputs, outputs, errors, side effects or what a person sees differ after this diff.", "Only refactoring, renaming, formatting, comments or documentation."),
  security: yesNo("Does this diff change authentication, authorization, secrets, input validation or other security-relevant code?", "Code that decides who may do what, handles credentials, or validates untrusted input changed.", "No security-relevant code changed."),
  data: yesNo("Does this diff change how data is stored, migrated, deleted or what its schema is?", "Persistence, schemas, migrations or deletion of stored data changed.", "Stored data and its shape are untouched."),
  money: yesNo("Does this diff change payments, billing, prices or monetary calculations?", "Code that charges, refunds, prices or sums money changed.", "No code that handles money changed."),
  concurrency: yesNo("Does this diff change concurrency, locking, retries, caching or timing?", "Threads, async ordering, locks, retries, caches or timeouts changed.", "Nothing about ordering, timing or caching changed."),
  publicApi: yesNo("Does this diff change an interface other code depends on: an exported signature, an HTTP endpoint, a CLI flag or a file format?", "Something other code or other people call or read changed shape.", "Only internal code changed."),
  tested: yesNo("Does this diff add or change tests that exercise the behaviour it changes?", "Test files in the diff cover the changed behaviour.", "The diff has no tests for what it changes."),
  mixed: yesNo("Does this diff mix unrelated changes that would be easier to review separately?", "It holds several unrelated changes.", "It is one coherent change."),
  readability: {
    type: "score",
    instructions: "How hard is this diff for a reviewer to read and understand?",
    criteria: [
      "Clear: small steps, good names, intent obvious from the code.",
      "Mostly clear: a few spots need a second look.",
      "Effortful: dense logic or unclear names; the intent needs explaining.",
      "Hard: tangled control flow, several concerns interleaved, intent unclear."
    ]
  }
};
var placeText = (at) => at.line === undefined ? at.path : `${at.path}:${at.line}`;

// ../triage-gate/hooks/verdict.ts
var MANY_LINES = 400;
var SOME_LINES = 150;
var MANY_FILES = 10;
var SOME_FILES = 5;
var MANY_AREAS = 4;
var WIDE_USE = 10;
var SOME_USE = 4;
var LIKELY = 0.7;
var UNSURE = 0.4;
var UNLIKELY = 0.3;
var HARD = 0.5;
var EFFORTFUL = 0.25;
var HOLD_AT = 5;
var READ_AT = 2;
var SENSITIVE = ["security", "data", "money", "concurrency", "publicApi"];
var CAPS = { size: 3, reach: 2, risk: 2, quality: 2 };
function flagsOf(blast, jev) {
  if (jev.status !== "judged") {
    return [];
  }
  const find = (key) => jev.judgments.find((one) => one.key === key);
  const where = (at) => at === undefined ? {} : { at };
  const flags = jev.judgments.filter((one) => SENSITIVE.includes(one.key) && one.value >= UNSURE).map((one) => ({
    key: one.key,
    label: one.label,
    said: one.value >= LIKELY ? `likely touches ${one.label}` : `may touch ${one.label}`,
    isLikely: one.value >= LIKELY,
    ...where(one.at)
  }));
  const behaviour = find("behaviour");
  if ((behaviour?.value ?? 0) >= LIKELY && (find("tested")?.value ?? 1) < UNLIKELY) {
    flags.push({
      key: "untested",
      label: "untested behaviour change",
      said: "changes behaviour without tests for it",
      isLikely: true,
      ...where(behaviour?.at)
    });
  }
  if (jev.hardToRead >= EFFORTFUL) {
    const isHard = jev.hardToRead >= HARD;
    flags.push({
      key: "readability",
      label: "hard to follow",
      said: isHard ? "hard to follow" : "parts take effort to follow",
      isLikely: isHard,
      ...where(jev.hardestAt)
    });
  }
  if ((find("mixed")?.value ?? 0) >= LIKELY) {
    const groups = groupsOf(blast.files);
    flags.push({
      key: "mixed",
      label: "mixes changes",
      said: "mixes unrelated changes",
      isLikely: true,
      ...groups.length > 1 ? { groups } : {}
    });
  }
  return flags;
}
var groupsLine = (groups) => groups.map(({ name, files }) => `${name} (${files} ${files === 1 ? "file" : "files"})`).join(" · ");
function reasonOf(flag) {
  if (flag.key === "mixed") {
    return `Jev: ${flag.said}${flag.groups === undefined ? "" : `: ${groupsLine(flag.groups)}`}; splitting it would help`;
  }
  return `Jev: ${flag.said}${flag.at === undefined ? "" : `, mostly in ${placeText(flag.at)}`}`;
}
function verdictOf(blast, jev) {
  const reasons = [];
  const tally = { size: 0, reach: 0, risk: 0, quality: 0 };
  const add = (kind, weight, reason) => {
    tally[kind] = Math.min(CAPS[kind], tally[kind] + weight);
    reasons.push(reason);
  };
  if (blast.lines >= MANY_LINES)
    add("size", 2, `${blast.lines} lines changed`);
  else if (blast.lines >= SOME_LINES)
    add("size", 1, `${blast.lines} lines changed`);
  if (blast.files.length >= MANY_FILES)
    add("size", 2, `${blast.files.length} files changed`);
  else if (blast.files.length >= SOME_FILES)
    add("size", 1, `${blast.files.length} files changed`);
  if (blast.areas.length >= MANY_AREAS)
    add("size", 1, `spans ${blast.areas.length} areas: ${blast.areas.join(", ")}`);
  const used = blast.widest?.usedBy ?? 0;
  if (blast.widest !== undefined && used >= WIDE_USE)
    add("reach", 2, `${blast.widest.path} is used by ${used} other files`);
  else if (blast.widest !== undefined && used >= SOME_USE)
    add("reach", 1, `${blast.widest.path} is used by ${used} other files`);
  if (blast.risky.length > 0)
    add("reach", 1, `touches build, config or schema: ${blast.risky.join(", ")}`);
  for (const flag of flagsOf(blast, jev)) {
    const isRisk = SENSITIVE.includes(flag.key);
    const weight = (isRisk || flag.key === "readability") && flag.isLikely ? 2 : 1;
    add(isRisk ? "risk" : "quality", weight, reasonOf(flag));
  }
  const sensitive = blast.files.filter((file) => SENSITIVE_PATH.test(file.path)).map((file) => file.path);
  const security = jev.status === "judged" ? jev.judgments.find((one) => one.key === "security")?.value ?? 0 : 0;
  if (sensitive.length > 0)
    reasons.push(`changes sensitive code: ${sensitive.join(", ")}`);
  if (security >= LIKELY)
    reasons.push("held for review because Jev judges it likely to touch security");
  const points = tally.size + tally.reach + tally.risk + tally.quality;
  const bySize = points >= HOLD_AT ? "hold" : points >= READ_AT ? "read" : "pass";
  const verdict = security >= LIKELY ? "hold" : sensitive.length > 0 && bySize === "pass" ? "read" : bySize;
  return { verdict, points, reasons };
}

// src/decide.ts
var SHELLS2 = { Bash: true, PowerShell: false, execute_bash: true, execute_pwsh: false };
var SELF_APPROVAL_TEXT = "Approving a held commit is the user's call, from their own terminal. Tell the user the commit is held and why.";
var HOLD_TEXT = (reasons, approveCommand, reviewCommand) => `triage-gate held this commit for human review. Why: ${reasons.join("; ")}. Do not retry the commit or work around this hold. Before the user approves, run ${reviewCommand} (in the background if your tool allows it) and show them its findings. Tell the user: they can read the change, and run ${approveCommand} in their own terminal to let this exact change through.`;
var commandFor = (verb) => `node "${(process.argv[1] ?? "triage-hook.mjs").replace(/\\/g, "/")}" ${verb}`;
async function decide(payload, approvedIn) {
  const isPosix = SHELLS2[payload.tool_name ?? ""];
  const command = payload.tool_input?.command;
  if (isPosix === undefined || typeof command !== "string") {
    return { kind: "none" };
  }
  if (SELF_APPROVAL.test(command)) {
    return { kind: "refuse", reason: SELF_APPROVAL_TEXT };
  }
  const toolCwd = payload.tool_input?.cwd;
  const cwd = typeof toolCwd === "string" && toolCwd !== "" ? resolve(payload.cwd ?? ".", toolCwd) : payload.cwd;
  const commit = commitIn(command, isPosix, cwd);
  if (commit === undefined) {
    return { kind: "none" };
  }
  const git = nodeGit();
  const change = await changeOf(git, readText, commit.scope, commit.cwd, commit.paths);
  if (change === undefined || change.tracked.length === 0 && change.untracked.length === 0) {
    return { kind: "none" };
  }
  const files = await withUsers(git, [...change.tracked, ...change.untracked.map(({ file }) => file)], commit.cwd);
  const blast = blastOf(files);
  const { verdict, reasons } = verdictOf(blast, { status: "off" });
  if (verdict !== "hold") {
    return { kind: "pass", verdict, reasons };
  }
  const fingerprint = await fingerprintOf(git, change, commit.cwd);
  if ((await approvedIn(commit.cwd ?? ".")).includes(fingerprint)) {
    return { kind: "pass", verdict, reasons };
  }
  const subject = {
    scope: commit.scope,
    ...commit.cwd === undefined ? {} : { cwd: commit.cwd },
    ...commit.paths === undefined ? {} : { paths: commit.paths }
  };
  await recordHold(commit.cwd ?? ".", { fingerprint, subject, reasons, blast });
  return { kind: "hold", reason: HOLD_TEXT(reasons, commandFor("approve"), commandFor("review")), fingerprint, subject, reasons };
}

// src/kiro.ts
import { existsSync as existsSync2, mkdirSync as mkdirSync2, readFileSync as readFileSync2, rmSync, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join3 } from "node:path";
var FILE = "triage-gate.json";
var kiroHooksDir = (home) => join3(home, ".kiro", "hooks");
var isVersionedCopy = (hookPath) => /[\\/]\.claude[\\/]plugins[\\/]cache[\\/]/.test(hookPath);
var VERSIONED_COPY_WARNING = "Warning: this file is in the Claude Code plugin cache, which is replaced on every plugin update. If the file is gone, Kiro blocks every shell command. Run install-kiro from a clone of the repository instead, or run uninstall-kiro before updating.";
var hookFile = (hookPath) => ({
  version: "v1",
  hooks: [
    {
      name: "triage-gate",
      trigger: "PreToolUse",
      matcher: "shell",
      action: { type: "command", command: `node "${hookPath}" --kiro` },
      timeout: 30
    }
  ]
});
function installKiro(dir, hookPath) {
  const path = join3(dir, FILE);
  const content = `${JSON.stringify(hookFile(hookPath), null, 2)}
`;
  if (existsSync2(path) && readFileSync2(path, "utf8") === content) {
    return "already there";
  }
  mkdirSync2(dir, { recursive: true });
  writeFileSync2(path, content);
  return "added";
}
function uninstallKiro(dir) {
  const path = join3(dir, FILE);
  if (!existsSync2(path)) {
    return "not there";
  }
  rmSync(path);
  return "removed";
}

// src/review.ts
import { spawn as spawnChild, spawnSync } from "node:child_process";

// ../triage-gate/hooks/review.ts
var FILES_REVIEWED = 15;
var FINDINGS_ASKED = 5;
var GUIDE_CHARS = 8000;
function reviewScope(judged, focus) {
  const blast = judged?.blast;
  const pointed = judged === null ? [] : flagsOf(judged.blast, judged.jev).map((flag) => flag.at?.path);
  const isFlagged = (path) => SENSITIVE_PATH.test(path) || (blast?.risky.includes(path) ?? false) || blast?.widest?.path === path || pointed.includes(path);
  const bySize = [...blast?.files ?? []].sort((a, b) => b.added + b.removed - (a.added + a.removed));
  const flagged = bySize.filter((file) => isFlagged(file.path));
  const files = [...flagged, ...bySize.filter((file) => !isFlagged(file.path))].slice(0, FILES_REVIEWED).map((file) => file.path);
  const changed = blast?.files.length ?? 0;
  const covers = files.length === 0 ? "every uncommitted change" : files.length === changed ? `the ${changed} changed ${changed === 1 ? "file" : "files"}` : flagged.length === 0 ? `the ${files.length} largest of ${changed} changed files` : `${files.length} of ${changed} changed files, flagged ones first, then the largest`;
  return { files, label: focus === "" ? covers : `${covers}, focus: ${focus}` };
}
function reviewPrompt(judged, focus, intent = { asks: [] }) {
  const { files } = reviewScope(judged, focus);
  return [
    "Review the uncommitted changes in this repository. Do not change any files.",
    files.length > 0 ? `Review only these files, and read others only when one of these calls them:
${files.join(`
`)}` : "",
    intent.asks.length > 0 ? `What the user asked for, in their own words, oldest first:
${intent.asks.map((ask) => `> ${ask.replaceAll(`
`, " ")}`).join(`
`)}` : "",
    intent.brief === undefined ? "" : `The implementer's own summary of what was built. Check the code against it; it may be wrong:
${intent.brief}`,
    intent.asks.length > 0 || intent.brief !== undefined ? "Report where the code does not do what was asked, as well as plain bugs." : "",
    intent.guide === undefined ? "" : `The repository's review guide (REVIEW.md, as committed). Follow it. Where it is more specific than the rules below, it wins:
${intent.guide}`,
    judged !== null && judged.reasons.length > 0 ? `An earlier triage flagged: ${judged.reasons.join("; ")}.` : "",
    focus === "" ? "" : `Focus on: ${focus}`,
    [
      "Report a finding only when you can trace it. Start at a supported entry point: a user action, a route the app calls, a job, an event, or data the schema allows. Follow it through the changed lines to a wrong result someone would see.",
      "Then look for the strongest reason it cannot happen: an earlier guard, a type, a database constraint, server-side validation, or a caller that never sends that value. Drop the finding if one holds.",
      "Leave out style, naming, formatting and anything a linter or type checker would catch."
    ].join(" "),
    `Report at most ${FINDINGS_ASKED} findings, one per cause, the most serious first. Write one or two sentences of summary, then a line "Review comments:", then each finding in exactly this shape:`,
    `- [P1] <short title> -- <file>:<line>
  <the entry point, what happens, and the wrong result>`,
    "Use P1 only when the wrong result reaches a normal user doing normal work, or breaks a rule the repository writes down; use P0 if it loses data or breaks security. A rare setup, such as an unusual time zone, a tiny screen or years-old data, is P2 at most, as is a real nit not worth a fix round. Use P3 for a bug the code had before this change. Zero findings is a valid result: if nothing survives, say so and list none."
  ].filter(Boolean).join(`

`);
}
var FINDING = /^- \[(P\d)\] (.+?) (?:—|--) (\S+?:\d+(?:-\d+)?)\s*$/;
var COMMENTS_HEADING = /^(full )?review comments?:\s*$/i;
function parseReview(text) {
  const findings = [];
  const summary = [];
  for (const line of text.split(/\r?\n/)) {
    const found = FINDING.exec(line);
    const last = findings[findings.length - 1];
    if (found !== null) {
      findings.push({ priority: found[1] ?? "", title: found[2] ?? "", at: found[3] ?? "", body: "" });
    } else if (last !== undefined) {
      last.body = `${last.body} ${line.trim()}`.trim();
    } else if (!COMMENTS_HEADING.test(line.trim())) {
      summary.push(line);
    }
  }
  return { summary: summary.join(`
`).trim(), findings };
}
var listOf = (findings) => findings.map((one) => `- [${one.priority}] ${one.title} (${one.at})
  ${one.body}`).join(`
`);
function fixPrompt(findings, reviewer = "Codex") {
  return [
    `${reviewer} reviewed the uncommitted change. Its P tags are a hint and often overstate; P3 means ${reviewer} thinks the code had it before this change. Judge each finding yourself:`,
    [
      "1. Trace it in the code from a supported entry point to the wrong result, or name the guard that stops it.",
      "2. Fix it only if the trace holds and the wrong result reaches a normal user doing normal work, loses data, breaks security, or breaks a rule the repository writes down. If REVIEW.md exists, its severity rules decide.",
      "3. Otherwise change no code. Answer it in one line: wrong, intentional, rare, or there before this change, with the reason. Record a follow-up worth keeping where the repository keeps known gaps."
    ].join(`
`),
    "Fix the whole class of bug, but nothing beyond it without asking me. Rejecting a finding is a valid outcome.",
    `Findings:
${listOf(findings)}`,
    "Finish with a table: finding, verdict (fixed, wrong, intentional, rare, pre-existing), how often times how bad (each 1 to 10), and the guard or the fix."
  ].join(`

`);
}

// src/review.ts
var REVIEW_TIMEOUT_MS = 600000;
var DIFF_CHARS = 60000;
var KIRO_PROGRESS = /^\[tool\] /;
var isWindows = process.platform === "win32";
var REVIEWERS = {
  codex: { name: "Codex", argv: ["codex", "exec", "review", "-"] },
  claude: {
    name: "Claude",
    argv: ["claude", "-p", "--allowedTools", "Read Grep Glob Bash(git diff:*) Bash(git status:*) Bash(git show:*) Bash(git log:*)"]
  },
  kiro: { name: "Kiro", argv: ["kiro-cli", "chat", "--no-interactive", "--trust-tools=fs_read,grep,glob"], cannotRunGit: true }
};
var onPath = (cli) => spawnSync(isWindows ? "where" : "which", [cli], { stdio: "ignore" }).status === 0;
function reviewerOf(env, installed) {
  const asked = env.TRIAGE_REVIEWER?.toLowerCase();
  if (asked !== undefined && REVIEWERS[asked] !== undefined) {
    return REVIEWERS[asked];
  }
  return ["codex", "claude", "kiro"].map((key) => REVIEWERS[key]).find((one) => one !== undefined && installed(one.argv[0] ?? ""));
}
var nodeSpawn = (argv, input, cwd, timeoutMs) => new Promise((resolve) => {
  const child = spawnChild(isWindows ? "cmd.exe" : argv[0] ?? "", isWindows ? ["/d", "/c", ...argv] : argv.slice(1), { cwd });
  const said = { stdout: "", stderr: "" };
  let isTimedOut = false;
  const timer = setTimeout(() => {
    isTimedOut = true;
    if (isWindows && child.pid !== undefined) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill();
    }
  }, timeoutMs);
  child.stdout.on("data", (chunk) => said.stdout += String(chunk));
  child.stderr.on("data", (chunk) => said.stderr += String(chunk));
  child.on("error", (error) => {
    clearTimeout(timer);
    resolve({ code: null, stdout: said.stdout, stderr: `${said.stderr}${error.message}`, isTimedOut });
  });
  child.on("close", (code) => {
    clearTimeout(timer);
    resolve({ code, ...said, isTimedOut });
  });
  child.stdin.end(input);
});
async function diffFor(cwd) {
  const diff = await nodeGit()(["diff", "HEAD"], { cwd }) ?? "";
  const cut = diff.length > DIFF_CHARS ? `${diff.slice(0, DIFF_CHARS)}
[diff cut at ${DIFF_CHARS} characters]` : diff;
  return `

You cannot run git, so here is the uncommitted diff against HEAD. Files git does not track yet are not in it: read those whole.
${cut}`;
}
async function runReview(cwd, focus, reviewer, spawn) {
  const held = await lastHold(cwd);
  if (held?.blast === undefined) {
    return "Nothing is held in this repository. Ask the agent to commit again so the change is judged first.";
  }
  if (reviewer === undefined) {
    return "No reviewer found. Install the Codex CLI, Claude Code or Kiro CLI, or set TRIAGE_REVIEWER to codex, claude or kiro.";
  }
  const at = held.subject.cwd ?? cwd;
  const guide = (await nodeGit()(["show", "HEAD:REVIEW.md"], { cwd: at }))?.trim();
  const judged = { ...held, verdict: "hold", points: 0, jev: { status: "off" }, isPatchCut: false };
  const prompt = reviewPrompt(judged, focus, { asks: [], ...guide ? { guide: guide.slice(0, GUIDE_CHARS) } : {} });
  const diff = reviewer.cannotRunGit ? await diffFor(at) : "";
  const ran = await spawn(reviewer.argv, `${prompt}${diff}`, at, REVIEW_TIMEOUT_MS);
  if (ran.isTimedOut || ran.code !== 0) {
    const why = ran.isTimedOut ? "timed out after 10 minutes" : `exited with ${ran.code ?? "no code"}: ${ran.stderr.trim().split(/\r?\n/).pop() ?? ""}`;
    return `The review did not run: ${reviewer.name} ${why}. This is not a clean review; tell the user.`;
  }
  const said = ran.stdout.split(/\r?\n/).filter((line) => !KIRO_PROGRESS.test(line)).join(`
`);
  const { summary, findings } = parseReview(said);
  return findings.length === 0 ? `${reviewer.name} reviewed the change and found no issues.
${summary}`.trim() : `${summary}

${fixPrompt(findings, reviewer.name)}`.trim();
}

// src/main.ts
var USAGE = `triage-hook: holds a risky git commit an agent is about to make.
  (no argument)  run as a PreToolUse hook: reads the payload on stdin
  approve        let the held change through, run in the repository from your own terminal
  review [focus] review the held change in a fresh codex, claude or kiro-cli run (TRIAGE_REVIEWER picks one)
  install-codex  add this hook to Codex's hooks.json ($CODEX_HOME or ~/.codex)
  uninstall-codex  remove it again
  install-kiro   write ~/.kiro/hooks/triage-gate.json
  uninstall-kiro remove it again
  --kiro         run as a Kiro PreToolUse hook: a hold exits 2 with the reason on stderr`;
var thisFile = () => resolve2(process.argv[1] ?? "triage-hook.mjs").replace(/\\/g, "/");
async function stdinText() {
  const chunks = [];
  for await (const chunk of process.stdin)
    chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
var denied = (reason) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
async function hook(isKiro) {
  try {
    const decision = await decide(JSON.parse(await stdinText()), approvedIn);
    if (decision.kind !== "hold" && decision.kind !== "refuse") {
      return;
    }
    if (isKiro) {
      process.stderr.write(decision.reason);
      process.exitCode = 2;
    } else {
      process.stdout.write(denied(decision.reason));
    }
  } catch {
    process.exitCode = 0;
  }
}
async function approveHere() {
  const approved = await approve(process.cwd());
  if (approved.ok) {
    process.stdout.write(`Approved for this exact change: ${approved.reasons.join("; ")}.
Ask the agent to run the commit again.
`);
  } else {
    process.stderr.write(`${approved.why}
`);
    process.exitCode = 1;
  }
}
var [verb] = process.argv.slice(2);
if (verb === undefined || verb === "--kiro") {
  await hook(verb === "--kiro");
} else if (verb === "approve") {
  await approveHere();
} else if (verb === "review") {
  const focus = process.argv.slice(3).join(" ");
  process.stdout.write(`${await runReview(process.cwd(), focus, reviewerOf(process.env, onPath), nodeSpawn)}
`);
} else if (verb === "install-codex") {
  const file = codexHooksFile(process.env, homedir());
  const done = installCodex(file, thisFile());
  process.stdout.write(done === "added" ? `Added to ${file}. In Codex, run /hooks and trust it; Codex asks again after each update of this plugin.
` : `Already in ${file}.
`);
} else if (verb === "uninstall-codex") {
  const file = codexHooksFile(process.env, homedir());
  process.stdout.write(uninstallCodex(file, thisFile()) === "removed" ? `Removed from ${file}.
` : `Not in ${file}.
`);
} else if (verb === "install-kiro") {
  const dir = kiroHooksDir(homedir());
  process.stdout.write(`${installKiro(dir, thisFile()) === "added" ? "Added" : "Already"} ${join4(dir, "triage-gate.json")}. Kiro loads it at the next session start.
`);
  if (isVersionedCopy(thisFile())) {
    process.stderr.write(`${VERSIONED_COPY_WARNING}
`);
  }
} else if (verb === "uninstall-kiro") {
  const dir = kiroHooksDir(homedir());
  process.stdout.write(uninstallKiro(dir) === "removed" ? `Removed ${join4(dir, "triage-gate.json")}.
` : `Not installed in ${dir}.
`);
} else {
  process.stderr.write(`${USAGE}
`);
  process.exitCode = 1;
}
