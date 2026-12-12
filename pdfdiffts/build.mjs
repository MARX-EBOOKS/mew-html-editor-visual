import { mkdir, readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';

const entries = ['pdf-selection-diff', 'pdf-connection', 'pdf-review-provider'];
const root = new URL('./', import.meta.url);
const config = JSON.parse(await readFile(new URL('tsconfig.json', root), 'utf8'));
const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, '.');

function preserveSingleLines(context) {
  return file => {
    const line = offset => file.getLineAndCharacterOfPosition(offset).line;
    const visit = node => {
      if ((ts.isBlock(node) || ts.isIfStatement(node) || ts.isIterationStatement(node, false))
        && line(node.getStart(file)) === line(node.end)) ts.setEmitFlags(node, ts.EmitFlags.SingleLine);
      return ts.visitEachChild(node, visit, context);
    };
    return ts.visitNode(file, visit);
  };
}

async function bundle(entry) {
  const included = new Set();
  const chunks = [];
  async function append(name) {
    if (included.has(name)) return;
    included.add(name);
    const source = await readFile(new URL(name + '.ts', root), 'utf8');
    const file = ts.createSourceFile(name + '.ts', source, options.target, true);
    let from = 0, body = '';
    for (const statement of file.statements) {
      if (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly) {
        const dependency = /^\.\/([\w-]+)\.js$/.exec(statement.moduleSpecifier.text)?.[1];
        if (dependency && !entries.includes(dependency)) {
          const bindings = statement.importClause?.namedBindings;
          if (!bindings || !ts.isNamedImports(bindings) || bindings.elements.some(element => element.propertyName))
            throw new Error('Use unaliased named imports for internal modules in ' + name);
          await append(dependency);
        } else continue;
      } else if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) && name !== entry)) continue;
      body += source.slice(from, statement.getFullStart());
      from = statement.end;
    }
    chunks.push((body + source.slice(from)).trim());
  }

  await append(entry);
  const input = chunks.join('\n\n');
  const { outputText, diagnostics } = ts.transpileModule(input, {
    compilerOptions: options, fileName: entry + '.ts', reportDiagnostics: true,
    transformers: { before: [preserveSingleLines] }
  });
  if (diagnostics.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: file => file, getCurrentDirectory: ts.sys.getCurrentDirectory, getNewLine: () => '\n'
  }));
  const strict = entry === 'pdf-review-provider' ? "'use strict';\n\n" : '';
  const file = ts.createSourceFile(entry + '.js', strict + outputText, options.target, true, ts.ScriptKind.JS);
  const settings = { ...ts.getDefaultFormatCodeSettings(), indentSize: 2, tabSize: 2, newLineCharacter: '\n' };
  const edits = ts.formatting.formatDocument(file, ts.formatting.getFormatContext(settings, ts.sys));
  let result = file.text;
  for (const { span: { start, length }, newText } of edits.reverse())
    result = result.slice(0, start) + newText + result.slice(start + length);
  return result.trimEnd() + '\n';
}

const scripts = await Promise.all(entries.map(bundle));
await mkdir(new URL('dist/', root), { recursive: true });
await Promise.all(entries.map((entry, i) => writeFile(new URL('dist/' + entry + '.js', root), scripts[i])));
