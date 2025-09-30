import { mkdir, rm, cp, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const root = resolve(__dirname, '..');
const srcDir = resolve(root, 'src');
const distDir = resolve(root, 'dist');

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
}

async function clean() {
  await rm(distDir, { recursive: true, force: true });
}

async function copyFileRel(relativePath) {
  const from = resolve(srcDir, relativePath);
  const to = resolve(distDir, relativePath);
  await ensureDir(dirname(to));
  await cp(from, to);
}

async function writeConfig() {
  // Prefer user's config.json if present; otherwise ship example
  try {
    const cfg = await readFile(resolve(srcDir, 'config.json'), 'utf8');
    await writeFile(resolve(distDir, 'config.json'), cfg);
  } catch {
    const example = await readFile(resolve(srcDir, 'config.example.json'), 'utf8');
    await writeFile(resolve(distDir, 'config.json'), example);
  }
}

async function build() {
  await clean();
  await ensureDir(distDir);
  await Promise.all([
    copyFileRel('manifest.json'),
    copyFileRel('background.js'),
    copyFileRel('popup.html'),
    copyFileRel('popup.js')
  ]);
  await writeConfig();
  console.log('Built to', distDir);
}

build().catch(err => {
  console.error(err);
  process.exit(1);
});



