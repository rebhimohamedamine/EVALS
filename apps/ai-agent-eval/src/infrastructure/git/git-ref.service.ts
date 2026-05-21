import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function resolveGitRef(params: {
  repositoryPath: string;
  ref: string;
}): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", params.ref], {
    cwd: params.repositoryPath,
    windowsHide: true,
  });
  const sha = stdout.trim();
  if (!/^[0-9a-f]{40}$/i.test(sha)) {
    throw new Error(`Could not resolve git ref ${params.ref}`);
  }
  return sha;
}

export async function getGitDirtyState(repositoryPath: string): Promise<{
  dirty: boolean;
  porcelain: string;
}> {
  const { stdout } = await execFileAsync("git", ["status", "--porcelain"], {
    cwd: repositoryPath,
    windowsHide: true,
  });
  return {
    dirty: stdout.trim().length > 0,
    porcelain: stdout,
  };
}
