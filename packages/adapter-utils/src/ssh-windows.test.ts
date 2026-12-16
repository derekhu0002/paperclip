import { describe, expect, it } from "vitest";
import {
  buildSshRemoteCommand,
  buildSshSpawnTarget,
  isWindowsSshRemotePath,
  normalizeSshRemotePath,
  parseSshRemoteExecutionSpec,
  sshConfigTargetsWindows,
  type SshRemoteExecutionSpec,
} from "./ssh.js";
import { toGitBashPath, windowsSshRunPidFilePath } from "./ssh-paths.js";

function windowsSpec(overrides: Partial<SshRemoteExecutionSpec> = {}): SshRemoteExecutionSpec {
  return {
    host: "windows.example.test",
    port: 22,
    username: "operator",
    remoteCwd: "D:/Projects/demo",
    remoteWorkspacePath: "D:\\Projects\\demo",
    privateKey: null,
    knownHosts: null,
    strictHostKeyChecking: true,
    ...overrides,
  };
}

function decodePowerShellCommand(remoteCommand: string): string {
  const prefix = "powershell.exe -NoProfile -NonInteractive -EncodedCommand ";
  expect(remoteCommand.startsWith(prefix)).toBe(true);
  return Buffer.from(remoteCommand.slice(prefix.length), "base64").toString("utf16le");
}

function decodeEmbeddedBashScript(powershellScript: string): string {
  const match = powershellScript.match(/FromBase64String\('([^']+)'\)/);
  expect(match?.[1]).toBeTruthy();
  return Buffer.from(match![1]!, "base64").toString("utf8");
}

describe("Windows SSH remote support", () => {
  it("detects and normalizes Windows absolute remote paths", () => {
    expect(isWindowsSshRemotePath("D:\\Projects\\paperclip")).toBe(true);
    expect(isWindowsSshRemotePath("D:/Projects/paperclip")).toBe(true);
    expect(isWindowsSshRemotePath("\\\\server\\share\\repo")).toBe(true);
    expect(isWindowsSshRemotePath("/srv/paperclip")).toBe(false);
    expect(normalizeSshRemotePath("D:\\Projects\\paperclip")).toBe("D:/Projects/paperclip");
    expect(normalizeSshRemotePath("/srv/paperclip")).toBe("/srv/paperclip");
    expect(sshConfigTargetsWindows(windowsSpec())).toBe(true);
    expect(sshConfigTargetsWindows({ remoteWorkspacePath: "/srv/paperclip", remoteCwd: "/srv/paperclip" })).toBe(false);
  });

  it("converts Windows launcher paths for Git Bash PATH entries", () => {
    expect(toGitBashPath("D:/Projects/demo/.paperclip-runtime/github/run")).toBe("/d/Projects/demo/.paperclip-runtime/github/run");
    expect(toGitBashPath("C:\\Users\\operator\\bin")).toBe("/c/Users/operator/bin");
    expect(toGitBashPath("/srv/paperclip")).toBe("/srv/paperclip");
  });

  it("keeps the POSIX shell wrapper for non-Windows targets", () => {
    const command = buildSshRemoteCommand({
      host: "linux.example.test",
      port: 22,
      username: "operator",
      remoteWorkspacePath: "/srv/paperclip",
      privateKey: null,
      knownHosts: null,
      strictHostKeyChecking: true,
    }, "printf '%s\\n' ok");
    expect(command).toBe(`sh -c 'printf '"'"'%s\\n'"'"' ok'`);
  });

  it("routes Windows targets through PowerShell to Git Bash with the script payload", async () => {
    const target = await buildSshSpawnTarget({
      spec: windowsSpec(),
      command: "opencode",
      args: ["run", "--dir", "D:/Projects/demo"],
      env: { SENTINEL_TEXT: "value with ' quote" },
    });
    const remoteCommand = String(target.args.at(-1) ?? "");
    const powershellScript = decodePowerShellCommand(remoteCommand);
    expect(powershellScript).toContain("PAPERCLIP_WINDOWS_BASH");
    expect(powershellScript).toContain("GitForWindows");
    expect(powershellScript).toContain("bin\\bash.exe");
    expect(powershellScript).toContain("[IO.File]::WriteAllText($tmpPath, $script");
    expect(powershellScript).toContain("& $bash -l $tmpPath");
    expect(powershellScript).toContain("Remove-Item -LiteralPath $tmpPath");
    expect(powershellScript).toContain("exit $code");

    const bashScript = decodeEmbeddedBashScript(powershellScript);
    expect(bashScript).toContain("cd 'D:/Projects/demo'");
    expect(bashScript).toContain(`export SENTINEL_TEXT='value with '"'"' quote' && exec 'opencode' 'run' '--dir' 'D:/Projects/demo'`);
    await target.cleanup();
  });

  it("records the Windows run process id before exec for remote stop proof", async () => {
    const target = await buildSshSpawnTarget({
      spec: windowsSpec(),
      command: "opencode",
      args: ["run"],
      env: { PAPERCLIP_RUN_ID: "run-123" },
    });
    const powershellScript = decodePowerShellCommand(String(target.args.at(-1) ?? ""));
    const bashScript = decodeEmbeddedBashScript(powershellScript);
    expect(windowsSshRunPidFilePath(windowsSpec(), "run-123")).toBe(
      "D:/Projects/demo/.paperclip-runtime/ssh-pids/run-123.pid",
    );
    expect(bashScript).toContain("mkdir -p 'D:/Projects/demo/.paperclip-runtime/ssh-pids'");
    expect(bashScript).toContain("cat /proc/$$/winpid");
    expect(bashScript).toContain("> 'D:/Projects/demo/.paperclip-runtime/ssh-pids/run-123.pid'");
    expect(bashScript).toContain("export PAPERCLIP_RUN_ID='run-123' && exec 'opencode' 'run'");
    await target.cleanup();
  });

  it("wraps runSshCommand scripts for Windows targets", () => {
    const remoteCommand = buildSshRemoteCommand(windowsSpec(), 'mkdir -p \'D:/Projects/demo\' && pwd -W');
    const bashScript = decodeEmbeddedBashScript(decodePowerShellCommand(remoteCommand));
    expect(bashScript).toBe('mkdir -p \'D:/Projects/demo\' && pwd -W');
  });

  it("normalizes parsed Windows SSH targets", () => {
    const parsed = parseSshRemoteExecutionSpec({
      host: "windows.example.test",
      port: 2222,
      username: "operator",
      remoteCwd: "D:\\Projects\\demo",
      remoteWorkspacePath: "D:\\Projects\\demo",
      strictHostKeyChecking: false,
    });
    expect(parsed?.remoteCwd).toBe("D:/Projects/demo");
    expect(parsed?.remoteWorkspacePath).toBe("D:/Projects/demo");
  });
});
