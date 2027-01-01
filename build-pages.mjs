import { copyFile, cp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const out = resolve(process.argv[2] || 'dist');
// Require a new directory so the deployment contains only public assets.
await mkdir(out);
await copyFile('git-editor.html', out + '/index.html');
await copyFile('git-editor.html', out + '/git-editor.html');
await cp('public', out + '/public', { recursive: true });
await cp('node_modules/monaco-editor/min', out + '/monaco/min', { recursive: true });
console.log(out);
