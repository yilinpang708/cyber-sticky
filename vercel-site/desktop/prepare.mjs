import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const output = join(here, 'dist');
const files = ['index.html', 'app.js', 'peel.js', 'peel.css', 'styles.css'];

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const file of files) await cp(join(root, file), join(output, file));

const htmlPath = join(output, 'index.html');
const html = await readFile(htmlPath, 'utf8');
await writeFile(htmlPath, html.replaceAll('href="/', 'href="./').replaceAll('src="/', 'src="./'));

