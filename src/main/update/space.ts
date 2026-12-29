import { stat, statfs } from "node:fs/promises";
import { t } from "@shared/texts";

interface Need {
  /** A folder that is there. */
  folder: string;
  bytes: number;
}

/** Fails if one of the disks has too little space; what goes to the same disk is counted together. */
export async function refuseWithoutSpace(needs: Need[]): Promise<void> {
  const disks = new Map<number, Need>();
  for (const { folder, bytes } of needs) {
    const { dev } = await stat(folder);
    const known = disks.get(dev);
    disks.set(dev, { folder: known?.folder ?? folder, bytes: bytes + (known?.bytes ?? 0) });
  }
  for (const { folder, bytes } of disks.values()) {
    const { bavail, bsize } = await statfs(folder);
    if (bavail * bsize < bytes) throw new Error(t().update.noSpace(Math.ceil(bytes / 1024 ** 2), folder));
  }
}
