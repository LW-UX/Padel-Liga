import { readFile } from 'node:fs/promises';

// Package the exact tested CommonJS sources as a single ES module for the Edge runtime.
export async function edgeGenerator() {
  const files = ['../../js/qualification-threshold.js', './input.js', './check.js', './index.js'];
  const parts = ["import * as crypto from 'node:crypto';", "const modules = {'node:crypto':crypto};",
    'const require = name => modules[name];'];
  for (const path of files) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    parts.push(`modules['${path}'] = (() => { const module = {};\n${source}\nreturn module.exports; })();`);
  }
  return parts.join('\n') + "\nexport const {generateSchedule} = modules['./index.js'];";
}
