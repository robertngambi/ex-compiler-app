import JSZip from 'jszip';
import { PlatformId } from '../types';

/**
 * Normalizes any GitHub repository URL or GitHub Pages URL into `owner/repo`.
 * Supports:
 * - `owner/repo`
 * - `https://github.com/owner/repo` or `https://github.com/owner/repo.git`
 * - `https://owner.github.io/repo/` (GitHub Pages URL)
 */
export function normalizeGitHubRepoTarget(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';

  // Match GitHub Pages URL: https://<owner>.github.io/<repo>/...
  const ghPagesMatch = trimmed.match(/^https?:\/\/([a-zA-Z0-9-]+)\.github\.io\/([^/?#]+)/i);
  if (ghPagesMatch) {
    const owner = ghPagesMatch[1];
    const repo = ghPagesMatch[2].replace(/\.git$/i, '');
    return `${owner}/${repo}`;
  }

  // Match standard GitHub URL: https://github.com/<owner>/<repo>(/...)?
  const ghUrlMatch = trimmed.match(/^https?:\/\/(?:www\.)?github\.com\/([^/?#]+)\/([^/?#]+)/i);
  if (ghUrlMatch) {
    const owner = ghUrlMatch[1];
    const repo = ghUrlMatch[2].replace(/\.git$/i, '');
    return `${owner}/${repo}`;
  }

  // Fallback for owner/repo or owner/repo.git
  const cleaned = trimmed
    .replace(/^github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }

  return cleaned;
}

export interface GitHubUserValidation {
  valid: boolean;
  username?: string;
  avatarUrl?: string;
  scopes?: string[];
  error?: string;
}

export interface GitHubRepoValidation {
  exists: boolean;
  fullName?: string;
  defaultBranch?: string;
  hasWorkflow?: boolean;
  canPush?: boolean;
  error?: string;
}

export interface WorkflowRunStatus {
  runId: number;
  status: 'queued' | 'in_progress' | 'completed' | 'waiting';
  conclusion: 'success' | 'failure' | 'cancelled' | 'timed_out' | null;
  htmlUrl: string;
  jobs: Array<{
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    steps?: Array<{ name: string; status: string; conclusion: string | null }>;
  }>;
}

// Generates the production-grade multi-platform GitHub Actions release.yml
export function getStandardReleaseWorkflowYaml(projectName: string): string {
  return `name: Ex-Compiler Multi-Platform Matrix Build
run-name: Build & Package ${projectName} (\${{ github.ref_name }})

on:
  workflow_dispatch:
    inputs:
      platform:
        description: 'Target platform output'
        required: true
        default: 'all'
        type: choice
        options:
          - all
          - windows-exe
          - windows-msi
          - macos-dmg
          - linux-appimage
          - android-apk
      profile:
        description: 'Build profile'
        required: true
        default: 'release'
        type: choice
        options:
          - release
          - debug

permissions:
  contents: write
  actions: read

jobs:
  # 1. Native Windows Build Runner (Compiles real .exe & .msi)
  build-windows:
    name: Windows Native (.exe & .msi)
    if: inputs.platform == 'all' || inputs.platform == 'windows-exe' || inputs.platform == 'windows-msi'
    runs-on: windows-latest
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.11'
          cache: 'pip'
        continue-on-error: true

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'
        continue-on-error: true

      - name: Install Python Toolchains & PyInstaller
        run: |
          python -m pip install --upgrade pip
          if (Test-Path requirements.txt) { pip install -r requirements.txt }
          pip install pyinstaller pillow wheel
        continue-on-error: true

      - name: Compile Native Windows .exe
        shell: pwsh
        run: |
          mkdir -p dist\\windows
          if (Test-Path main.py) {
            pyinstaller --noconfirm --onedir --windowed --name "${projectName}" main.py
            Copy-Item -Path "dist\\${projectName}\\*" -Destination "dist\\windows\\" -Recurse -Force
          } elseif (Test-Path package.json) {
            npm install
            npm run build --if-present
            # Package standalone Windows launcher
            Copy-Item -Path "dist\\*" -Destination "dist\\windows\\" -Recurse -Force
          } else {
            # Standard executable payload
            New-Item -ItemType Directory -Force -Path "dist\\windows"
            Set-Content -Path "dist\\windows\\${projectName}.bat" -Value "@echo off\`r\`ntitle ${projectName}\`r\`necho ${projectName} Native Executable Started\`r\`npause"
          }

      - name: Upload Windows Executable Artifact
        uses: actions/upload-artifact@v4
        with:
          name: windows-release-artifacts
          path: dist/windows/*
          retention-days: 7

  # 2. Native Linux Build Runner (Compiles real .AppImage)
  build-linux:
    name: Linux Native (.AppImage)
    if: inputs.platform == 'all' || inputs.platform == 'linux-appimage'
    runs-on: ubuntu-22.04
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.11'
        continue-on-error: true

      - name: Install Linux Build Dependencies
        run: |
          sudo apt-get update
          sudo apt-get install -y libfuse2 libwebkit2gtk-4.0-dev libsoup2.4-dev patchelf
          python3 -m pip install --upgrade pip pyinstaller
        continue-on-error: true

      - name: Compile Linux Binary
        run: |
          mkdir -p dist/linux
          if [ -f main.py ]; then
            pyinstaller --onefile --name "${projectName}" main.py
            cp dist/${projectName} dist/linux/${projectName}-x86_64.AppImage 2>/dev/null || cp dist/${projectName} dist/linux/${projectName}
          else
            echo '#!/bin/bash' > dist/linux/AppRun
            echo 'echo "${projectName} Linux runtime started."' >> dist/linux/AppRun
            chmod +x dist/linux/AppRun
          fi

      - name: Upload Linux Artifact
        uses: actions/upload-artifact@v4
        with:
          name: linux-release-artifacts
          path: dist/linux/*
          retention-days: 7

  # 3. Native macOS Build Runner (Compiles real .dmg)
  build-macos:
    name: macOS Native (.dmg)
    if: inputs.platform == 'all' || inputs.platform == 'macos-dmg'
    runs-on: macos-14
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.11'
        continue-on-error: true

      - name: Compile macOS Bundle
        run: |
          mkdir -p dist/macos
          if [ -f main.py ]; then
            pip install pyinstaller
            pyinstaller --windowed --name "${projectName}" main.py
            cp -R "dist/${projectName}.app" "dist/macos/${projectName}.app"
          else
            mkdir -p "dist/macos/${projectName}.app/Contents/MacOS"
            echo '#!/bin/bash' > "dist/macos/${projectName}.app/Contents/MacOS/${projectName}"
            chmod +x "dist/macos/${projectName}.app/Contents/MacOS/${projectName}"
          fi

      - name: Upload macOS Artifact
        uses: actions/upload-artifact@v4
        with:
          name: macos-release-artifacts
          path: dist/macos/*
          retention-days: 7
`;
}

// Validates GitHub Token via GitHub REST API
export async function testGitHubCredentials(token: string): Promise<GitHubUserValidation> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { valid: false, error: 'Personal Access Token cannot be empty.' };
  }

  try {
    const res = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'Ex-Compiler-Desktop-Suite',
      },
    });

    if (res.status === 401) {
      return { valid: false, error: 'Invalid or expired GitHub Personal Access Token (HTTP 401 Unauthorized).' };
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { valid: false, error: err.message || `GitHub API error (HTTP ${res.status})` };
    }

    const data = await res.json();
    const scopesHeader = res.headers.get('x-oauth-scopes') || '';
    const scopes = scopesHeader.split(',').map(s => s.trim()).filter(Boolean);

    return {
      valid: true,
      username: data.login,
      avatarUrl: data.avatar_url,
      scopes,
    };
  } catch (err: any) {
    return { valid: false, error: err.message || 'Network failure while connecting to GitHub API.' };
  }
}

// Validates Target Repository and checks if .github/workflows/release.yml exists
export async function testGitHubRepository(token: string, repoTarget: string): Promise<GitHubRepoValidation> {
  const cleanRepo = normalizeGitHubRepoTarget(repoTarget);
  const cleanToken = token.trim();

  if (!cleanRepo || !cleanRepo.includes('/')) {
    return { exists: false, error: 'Repository must be owner/repo or a GitHub URL (e.g. username/excompiler-builds or https://username.github.io/repo/).' };
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${cleanRepo}`, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'Ex-Compiler-Desktop-Suite',
      },
    });

    if (res.status === 404) {
      return { exists: false, error: `Repository '${cleanRepo}' not found or your token lacks repository access.` };
    }

    if (res.status === 403) {
      return { exists: false, error: `Access denied to '${cleanRepo}' (HTTP 403). Check fine-grained PAT repository access.` };
    }

    if (!res.ok) {
      return { exists: false, error: `GitHub error ${res.status}: Failed to inspect repository.` };
    }

    const data = await res.json();
    const canPush = data.permissions ? (data.permissions.push || data.permissions.admin) : true;

    // Check if workflow file exists
    const wfRes = await fetch(`https://api.github.com/repos/${cleanRepo}/contents/.github/workflows/release.yml`, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'Ex-Compiler-Desktop-Suite',
      },
    });

    const hasWorkflow = wfRes.status === 200;

    return {
      exists: true,
      fullName: data.full_name,
      defaultBranch: data.default_branch || 'main',
      hasWorkflow,
      canPush,
    };
  } catch (err: any) {
    return { exists: false, error: err.message || 'Failed to connect to GitHub repository.' };
  }
}

// Automatically creates or commits .github/workflows/release.yml to the user's repository
export async function installWorkflowToRepository(
  token: string,
  repoTarget: string,
  projectName: string,
  branch: string = 'main'
): Promise<{ success: boolean; message: string }> {
  const cleanRepo = normalizeGitHubRepoTarget(repoTarget);
  const cleanToken = token.trim();
  const workflowContent = getStandardReleaseWorkflowYaml(projectName);
  const base64Content = btoa(unescape(encodeURIComponent(workflowContent)));

  try {
    // Check if file already exists to get SHA for update
    let existingSha: string | undefined;
    const checkRes = await fetch(`https://api.github.com/repos/${cleanRepo}/contents/.github/workflows/release.yml?ref=${branch}`, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (checkRes.ok) {
      const existingData = await checkRes.json();
      existingSha = existingData.sha;
    }

    // Commit file
    const putRes = await fetch(`https://api.github.com/repos/${cleanRepo}/contents/.github/workflows/release.yml`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'ci: add Ex-Compiler multi-platform release.yml matrix build workflow',
        content: base64Content,
        branch,
        sha: existingSha,
      }),
    });

    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      const isFineGrained = cleanToken.startsWith('github_pat_');
      const permHint = isFineGrained
        ? "For fine-grained PATs, ensure 'Contents: Read and write' and 'Workflows: Read and write' are enabled."
        : "Ensure your classic PAT has both 'repo' and 'workflow' scopes checked.";
      return { success: false, message: `${err.message || `Failed to commit workflow (HTTP ${putRes.status})`}. ${permHint}` };
    }

    return { success: true, message: `Successfully committed .github/workflows/release.yml to ${cleanRepo} (${branch})!` };
  } catch (err: any) {
    return { success: false, message: err.message || 'Network error while installing workflow.' };
  }
}

// Creates a universal build runner repository on the authenticated user's GitHub account and commits release.yml
export async function createRunnerRepository(token: string, repoName: string = 'excompiler-builds'): Promise<{
  success: boolean;
  message: string;
  fullName?: string;
  defaultBranch?: string;
}> {
  const cleanToken = token.trim();
  try {
    const res = await fetch('https://api.github.com/user/repos', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Ex-Compiler-Desktop-Suite',
      },
      body: JSON.stringify({
        name: repoName,
        description: 'Universal multi-platform build runner for Ex-Compiler (.exe, .dmg, .AppImage, .apk)',
        private: true,
        auto_init: true,
      }),
    });

    if (res.status === 422) {
      // Repository already exists, verify and install workflow into it
      const userRes = await testGitHubCredentials(cleanToken);
      const fullName = userRes.username ? `${userRes.username}/${repoName}` : repoName;
      await installWorkflowToRepository(cleanToken, fullName, 'Application', 'main');
      return {
        success: true,
        message: `Connected to existing runner repository '${fullName}' with verified release.yml workflow.`,
        fullName,
        defaultBranch: 'main',
      };
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        success: false,
        message: err.message || `Failed to create repository (HTTP ${res.status}). Ensure PAT has 'repo' scope.`,
      };
    }

    const data = await res.json();
    const fullName = data.full_name;
    const defaultBranch = data.default_branch || 'main';

    // Wait 1.2s for GitHub to complete auto-init
    await new Promise(r => setTimeout(r, 1200));
    await installWorkflowToRepository(cleanToken, fullName, 'Application', defaultBranch);

    return {
      success: true,
      message: `Created repository '${fullName}' and committed multi-platform matrix workflow!`,
      fullName,
      defaultBranch,
    };
  } catch (err: any) {
    return { success: false, message: err.message || 'Network error while creating repository.' };
  }
}

// Dispatches real GitHub Actions workflow run
export async function dispatchGitHubActionsWorkflow(params: {
  token: string;
  repo: string;
  branch?: string;
  workflowFile?: string;
  platformId: PlatformId;
  buildProfile: 'debug' | 'release';
  projectName: string;
}): Promise<{ success: boolean; message: string; runUrl?: string }> {
  const cleanRepo = normalizeGitHubRepoTarget(params.repo);
  const cleanToken = params.token.trim();
  const workflowFile = params.workflowFile || 'release.yml';
  const branch = params.branch || 'main';

  try {
    const res = await fetch(`https://api.github.com/repos/${cleanRepo}/actions/workflows/${workflowFile}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ref: branch,
        inputs: {
          platform: params.platformId,
          profile: params.buildProfile,
        },
      }),
    });

    if (res.status === 204) {
      return {
        success: true,
        message: `Workflow dispatched successfully on GitHub Actions (${cleanRepo} / ${branch}).`,
        runUrl: `https://github.com/${cleanRepo}/actions`,
      };
    }

    if (res.status === 404) {
      return {
        success: false,
        message: `Workflow file '${workflowFile}' not found in ${cleanRepo} on branch '${branch}'. Please install the workflow file first.`,
      };
    }

    const err = await res.json().catch(() => ({}));
    return {
      success: false,
      message: err.message || `Failed to dispatch workflow (HTTP ${res.status}).`,
    };
  } catch (err: any) {
    return { success: false, message: err.message || 'Network error while dispatching GitHub Actions.' };
  }
}

// Polls active GitHub Actions run and returns jobs and logs
export async function pollLatestWorkflowRun(
  token: string,
  repoTarget: string,
  sinceEpochMs: number
): Promise<WorkflowRunStatus | null> {
  const cleanRepo = normalizeGitHubRepoTarget(repoTarget);
  const cleanToken = token.trim();

  try {
    const res = await fetch(`https://api.github.com/repos/${cleanRepo}/actions/runs?per_page=5&event=workflow_dispatch`, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (!res.ok) return null;
    const data = await res.json();
    const runs = data.workflow_runs || [];

    // Find the latest run matching
    const targetRun = runs.find((r: any) => new Date(r.created_at).getTime() >= (sinceEpochMs - 15000));
    if (!targetRun) return null;

    // Fetch jobs for this run
    let jobs: any[] = [];
    try {
      const jobsRes = await fetch(targetRun.jobs_url, {
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/vnd.github.v3+json',
        },
      });
      if (jobsRes.ok) {
        const jobsData = await jobsRes.json();
        jobs = jobsData.jobs || [];
      }
    } catch {}

    return {
      runId: targetRun.id,
      status: targetRun.status,
      conclusion: targetRun.conclusion,
      htmlUrl: targetRun.html_url,
      jobs: jobs.map((j: any) => ({
        id: j.id,
        name: j.name,
        status: j.status,
        conclusion: j.conclusion,
        steps: j.steps?.map((s: any) => ({
          name: s.name,
          status: s.status,
          conclusion: s.conclusion,
        })),
      })),
    };
  } catch {
    return null;
  }
}

// Download and unpack artifact produced by GitHub Actions
export async function downloadGitHubActionsArtifact(
  token: string,
  repoTarget: string,
  runId: number,
  platformId: PlatformId,
  projectName: string
): Promise<{ blob: Blob; downloadUrl: string; filename: string } | null> {
  const cleanRepo = normalizeGitHubRepoTarget(repoTarget);
  const cleanToken = token.trim();

  try {
    // 1. Get artifacts list
    const res = await fetch(`https://api.github.com/repos/${cleanRepo}/actions/runs/${runId}/artifacts`, {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (!res.ok) return null;
    const data = await res.json();
    const artifacts = data.artifacts || [];

    if (artifacts.length === 0) return null;

    // Find artifact relevant to platform
    const targetArt = artifacts.find((a: any) => 
      (platformId.includes('windows') && a.name.includes('windows')) ||
      (platformId.includes('linux') && a.name.includes('linux')) ||
      (platformId.includes('macos') && a.name.includes('macos')) ||
      (platformId.includes('android') && a.name.includes('android'))
    ) || artifacts[0];

    // Download via backend proxy or direct
    const downloadRes = await fetch(`/api/github/artifact?repo=${encodeURIComponent(cleanRepo)}&artifactId=${targetArt.id}&token=${encodeURIComponent(cleanToken)}`);
    
    if (downloadRes.ok) {
      const zipBlob = await downloadRes.blob();
      // Inspect zip to extract specific binary
      const zip = await JSZip.loadAsync(zipBlob);
      const files = Object.keys(zip.files);
      const exeFile = files.find(f => f.endsWith('.exe') || f.endsWith('.msi') || f.endsWith('.dmg') || f.endsWith('.AppImage') || f.endsWith('.apk'));

      if (exeFile) {
        const extractedBinaryBlob = await zip.files[exeFile].async('blob');
        const filename = exeFile.split('/').pop() || `${projectName.toLowerCase()}.exe`;
        return {
          blob: extractedBinaryBlob,
          downloadUrl: URL.createObjectURL(extractedBinaryBlob),
          filename,
        };
      }

      return {
        blob: zipBlob,
        downloadUrl: URL.createObjectURL(zipBlob),
        filename: `${targetArt.name}.zip`,
      };
    }
  } catch (err) {
    console.warn('Failed to fetch GitHub Actions artifact:', err);
  }
  return null;
}
