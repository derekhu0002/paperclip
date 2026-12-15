export function isWindowsSshRemotePath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value);
}

export function normalizeSshRemotePath(value: string): string {
  return isWindowsSshRemotePath(value) ? value.replace(/\\/g, "/") : value;
}

export function sshConfigTargetsWindows(
  config: { remoteWorkspacePath: string; remoteCwd?: string | null },
): boolean {
  return isWindowsSshRemotePath(config.remoteWorkspacePath)
    || isWindowsSshRemotePath(config.remoteCwd ?? "");
}

/** Convert a Windows drive path to the POSIX form Git Bash uses in PATH lists. */
export function toGitBashPath(value: string): string {
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(value);
  if (drive) return `/${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, "/")}`;
  if (/^\\\\/.test(value)) return `//${value.slice(2).replace(/\\/g, "/")}`;
  return value;
}

export function windowsSshRunPidFilePath(
  config: { remoteWorkspacePath: string; remoteCwd?: string | null },
  runId: string,
): string | null {
  if (!sshConfigTargetsWindows(config)) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) return null;
  const base = normalizeSshRemotePath(config.remoteWorkspacePath).replace(/\/+$/, "");
  if (!base) return null;
  return `${base}/.paperclip-runtime/ssh-pids/${runId}.pid`;
}
