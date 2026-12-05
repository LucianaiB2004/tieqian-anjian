// 文件过滤：扩展名白名单、单文件上限、忽略目录、二进制检测
import { readdir, stat, readFile } from 'node:fs/promises';
import { join, relative, basename, extname } from 'node:path';

export const MAX_FILE = 1024 * 1024;
export const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', 'dist', 'build', '.next', '.nuxt', 'venv', '.venv', '__pycache__', '.idea', '.vscode', 'target', '.gradle', 'vendor', '.cache', 'coverage']);
export const TEXT_EXT = new Set(['.env', '.txt', '.md', '.markdown', '.log', '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.properties', '.xml', '.html', '.htm', '.css', '.scss', '.sh', '.bash', '.zsh', '.ps1', '.bat', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.rb', '.swift', '.sql', '.csv', '.tsv', '.tf', '.gradle', '.dockerfile', '.example', '.sample', '.local', '.development', '.production']);
const TEXT_NAMES = new Set(['dockerfile', 'makefile', '.env', '.npmrc', '.pypirc', '.netrc', '.gitconfig', '.bashrc', '.zshrc', '.profile', 'procfile', 'gemfile', '.gitignore', '.dockerignore', '.editorconfig']);

export function isTextName(path) {
  const b = basename(path).toLowerCase();
  if (TEXT_NAMES.has(b) || b.startsWith('.env')) return true;
  return TEXT_EXT.has(extname(b));
}

/** 路径级预过滤（不读内容）。返回跳过原因或 null */
export function preSkip(path, size) {
  const parts = path.split('/');
  const dir = parts.slice(0, -1).find(p => SKIP_DIRS.has(p));
  if (dir) return `忽略目录 ${dir}`;
  if (!isTextName(path)) return '非文本类型';
  if (size > MAX_FILE) return '超过 1 MB';
  return null;
}

export function looksBinary(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/** 把 {path, data:Buffer|null, size, reason?} 列表分成可扫描和跳过两类 */
export function classify(items) {
  const included = []; const skipped = [];
  for (const it of items) {
    const reason = it.reason || preSkip(it.path, it.size ?? it.data?.length ?? 0) || (it.data && looksBinary(it.data) ? '二进制文件' : null);
    if (reason || !it.data) skipped.push({ path: it.path, reason: reason || '无内容' });
    else included.push({ path: it.path, text: it.data.toString('utf8') });
  }
  return { included, skipped };
}

/** 读取本机文件夹（只读），忽略目录不进入 */
export async function readFolder(root, { maxEntries = 5000 } = {}) {
  const out = [];
  async function walk(dir) {
    for (const d of await readdir(dir, { withFileTypes: true })) {
      if (out.length >= maxEntries) return;
      const abs = join(dir, d.name);
      const rel = relative(root, abs).split('\\').join('/');
      if (d.isSymbolicLink()) { out.push({ path: rel, size: 0, data: null, reason: '符号链接' }); continue; }
      if (d.isDirectory()) {
        if (SKIP_DIRS.has(d.name)) { out.push({ path: rel + '/', size: 0, data: null, reason: `忽略目录 ${d.name}` }); continue; }
        await walk(abs); continue;
      }
      if (!d.isFile()) continue;
      const st = await stat(abs);
      const pre = preSkip(rel, st.size);
      out.push(pre ? { path: rel, size: st.size, data: null, reason: pre } : { path: rel, size: st.size, data: await readFile(abs) });
    }
  }
  await walk(root);
  return out;
}
