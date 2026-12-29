/** The end of a path that stays visible when the path does not fit. */
const END_LENGTH = 20;
/** A shorter beginning may fit into the room that is always left for it, and then nothing would show the dots. */
const SHORT_START = 6;
const LONGER_START = 8;

/** Two parts of a path: the first gives way when there is no room, the second is the folder itself. */
export function splitPath(path: string): [string, string] {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const end = Math.max(separator, path.length - END_LENGTH, 0);
  const cut = end < SHORT_START && path.length > LONGER_START ? LONGER_START : end;
  return [path.slice(0, cut), path.slice(cut)];
}
