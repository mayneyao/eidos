export interface FileTitlebarPresentation {
  documentPath: string | null
  title: string
  editorLabel?: string
  pending: boolean
}

function fileName(relativePath: string): string {
  return relativePath.split("/").at(-1) ?? relativePath
}

export function fileTitlebarPresentation(
  spaceName: string,
  activeDocumentPath: string | null,
  pendingDocumentPath: string | null,
  editor?: { documentPath: string; label: string } | null
): FileTitlebarPresentation {
  const documentPath = pendingDocumentPath ?? activeDocumentPath
  const name = documentPath ? fileName(documentPath) : spaceName
  const editorLabel =
    documentPath &&
    !pendingDocumentPath &&
    editor?.documentPath === documentPath
      ? editor.label
      : undefined
  return {
    documentPath,
    title: name,
    ...(editorLabel ? { editorLabel } : {}),
    pending: pendingDocumentPath !== null,
  }
}
