const TYPE = "application/x-ade-files";

/** Files of the tree are dragged by their paths inside the project. */
export function dragFiles(data: DataTransfer, paths: string[]): void {
  data.setData(TYPE, JSON.stringify(paths));
  data.effectAllowed = "copy";
}

export function draggedFiles(data: DataTransfer): string[] {
  const text = data.getData(TYPE);
  return text ? (JSON.parse(text) as string[]) : [];
}
