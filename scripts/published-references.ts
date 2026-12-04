import ts from "typescript";

interface PublishedReference {
  readonly file: string;
  readonly fragment: string;
}

export function publishedReference(value: string, base: URL): PublishedReference | undefined {
  const url = new URL(value, base);
  if (url.origin !== base.origin || url.protocol !== base.protocol) {
    return undefined;
  }

  const path = decodeURIComponent(url.pathname);
  if (path.includes("\0") || path.includes("\\") || path.split("/").some((part) => part === "." || part === "..")) {
    throw new Error(`invalid published path ${JSON.stringify(path)}`);
  }
  return {
    file: (path.endsWith("/") ? `${path}index.html` : path).slice(1),
    fragment: decodeURIComponent(url.hash.slice(1)),
  };
}

export function moduleSpecifiers(file: string, source: string): readonly string[] {
  const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const imports: string[] = [];
  function visit(node: ts.Node): void {
    const specifier =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
    if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
      imports.push(specifier.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(root);
  return imports;
}
