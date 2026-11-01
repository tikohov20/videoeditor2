/** Files dropped on the projects screen, imported once the new project opens. */
let pending: File[] = [];

export function setPendingImport(files: File[]) {
  pending = files;
}

export function takePendingImport(): File[] {
  const f = pending;
  pending = [];
  return f;
}
