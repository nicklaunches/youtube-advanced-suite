/**
 * Whether a process with this id runs on this machine. A process of another user counts as running (the signal is
 * refused with EPERM, but the process is there).
 */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
