import { ProjectAnalysis } from '../types';

export interface GitHubDiagnosticCheck {
  step: string;
  status: 'pass' | 'fail' | 'warn';
  detail: string;
}

export interface GitHubConnectionReport {
  ok: boolean;
  summary: string;
  authenticatedUser?: string;
  tokenType: 'classic-pat' | 'fine-grained-pat' | 'unauthenticated';
  scopes: string[];
  repoFullName?: string;
  repoPrivate?: boolean;
  defaultBranch?: string;
  actionsEnabled?: boolean;
  workflowsCount?: number;
  hasReleaseWorkflow?: boolean;
  rateLimitRemaining?: number;
  checks: GitHubDiagnosticCheck[];
  remediation?: string;
}

export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
  fullName: string;
}

export function isGitHubUrl(input: string): boolean {
  const trimmed = input.trim().toLowerCase();
  return (
    trimmed.includes('github.com/') ||
    trimmed.startsWith('git@github.com:')
  );
}

export function parseGitHubRepoTarget(input: string): { parsed?: ParsedGitHubRepo; error?: string } {
  const raw = input.trim();
  if (!raw) {
    return { error: 'Target repository is empty. Provide owner/repo or a https://github.com/owner/repo URL.' };
  }

  let cleaned = raw
    .replace(/^git@github\.com:/i, '')
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');

  // Strip trailing /tree/branch or /blob/... if full browser URL was pasted
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    return {
      error: `Invalid repository format '${raw}'. Expected 'owner/repo' (e.g. octocat/hello-world).`,
    };
  }

  const owner = parts[0];
  const repo = parts[1];

  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
    return {
      error: `Invalid characters in repository '${owner}/${repo}'.`,
    };
  }

  return {
    parsed: {
      owner,
      repo,
      fullName: `${owner}/${repo}`,
    },
  };
}

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const cleanToken = token?.trim();
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}

export async function diagnoseGitHubConnection(
  repoTarget: string,
  token?: string
): Promise<GitHubConnectionReport> {
  const checks: GitHubDiagnosticCheck[] = [];
  const cleanToken = token?.trim() || '';
  const tokenType: GitHubConnectionReport['tokenType'] = cleanToken
    ? cleanToken.startsWith('github_pat_')
      ? 'fine-grained-pat'
      : 'classic-pat'
    : 'unauthenticated';

  let authenticatedUser: string | undefined;
  let scopes: string[] = [];
  let rateLimitRemaining: number | undefined;

  // 1. Validate repo target format
  const { parsed, error: parseError } = parseGitHubRepoTarget(repoTarget);
  if (parseError || !parsed) {
    checks.push({
      step: 'Repository Format',
      status: 'fail',
      detail: parseError || 'Invalid repository target.',
    });
    return {
      ok: false,
      summary: parseError || 'Invalid GitHub repository target.',
      tokenType,
      scopes,
      checks,
      remediation: 'Enter a valid GitHub repository in owner/repo format (e.g., my-org/my-app).',
    };
  }

  const isLegacyPlaceholder = parsed.fullName.toLowerCase() === 'excompiler-builds/multi-platform-app';
  checks.push({
    step: 'Repository Format',
    status: isLegacyPlaceholder ? 'warn' : 'pass',
    detail: isLegacyPlaceholder
      ? `Target '${parsed.fullName}' is the default placeholder repository and does not exist on GitHub.`
      : `Parsed repository '${parsed.fullName}'.`,
  });

  const headers = buildHeaders(cleanToken);

  // 2. Verify PAT authentication & scopes
  if (!cleanToken) {
    checks.push({
      step: 'Authentication & Scopes',
      status: 'warn',
      detail: 'No GitHub PAT provided. Public read-only API works (60 req/hr limit), but private repos, workflow dispatch, and release publishing will fail with 401/403.',
    });
  } else {
    try {
      const userRes = await fetch('https://api.github.com/user', { headers });
      const rlHeader = userRes.headers.get('x-ratelimit-remaining');
      if (rlHeader !== null) rateLimitRemaining = Number(rlHeader);

      const scopeHeader = userRes.headers.get('x-oauth-scopes');
      if (scopeHeader) {
        scopes = scopeHeader
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      if (!userRes.ok) {
        const body = await userRes.json().catch(() => ({}));
        const msg = body?.message || userRes.statusText;
        let remediation = 'Generate a valid Personal Access Token in GitHub > Settings > Developer settings.';
        if (userRes.status === 401) {
          remediation = 'Token rejected (401 Bad credentials). Check for typos, expiration, or revocation and paste a fresh PAT.';
        } else if (userRes.status === 403) {
          remediation = 'Access forbidden (403). Check SAML SSO authorization or API rate limits.';
        }

        checks.push({
          step: 'Authentication & Scopes',
          status: 'fail',
          detail: `HTTP ${userRes.status}: ${msg}`,
        });

        return {
          ok: false,
          summary: `GitHub auth failed (HTTP ${userRes.status}): ${msg}`,
          tokenType,
          scopes,
          repoFullName: parsed.fullName,
          rateLimitRemaining,
          checks,
          remediation,
        };
      }

      const userData = await userRes.json();
      authenticatedUser = userData.login;

      if (tokenType === 'classic-pat' && scopeHeader !== null) {
        const hasRepo = scopes.includes('repo') || scopes.includes('public_repo');
        const hasWorkflow = scopes.includes('workflow');
        if (!hasRepo || !hasWorkflow) {
          const missing = [!hasRepo ? 'repo' : null, !hasWorkflow ? 'workflow' : null].filter(Boolean);
          checks.push({
            step: 'Authentication & Scopes',
            status: 'warn',
            detail: `Authenticated as @${authenticatedUser}, but classic PAT is missing required scope(s): ${missing.join(', ')}. Detected scopes: [${scopes.join(', ') || 'none'}].`,
          });
        } else {
          checks.push({
            step: 'Authentication & Scopes',
            status: 'pass',
            detail: `Authenticated as @${authenticatedUser} with scopes: ${scopes.join(', ')}.`,
          });
        }
      } else {
        checks.push({
          step: 'Authentication & Scopes',
          status: 'pass',
          detail: `Authenticated as @${authenticatedUser} (${tokenType === 'fine-grained-pat' ? 'Fine-grained PAT' : 'PAT'}).`,
        });
      }
    } catch (err: any) {
      checks.push({
        step: 'Authentication & Scopes',
        status: 'fail',
        detail: `Network error reaching api.github.com: ${err?.message || 'Failed to fetch'}`,
      });
      return {
        ok: false,
        summary: 'Network error contacting GitHub API.',
        tokenType,
        scopes,
        repoFullName: parsed.fullName,
        checks,
        remediation: 'Verify internet connectivity and ensure api.github.com is not blocked by a proxy or firewall.',
      };
    }
  }

  // 3. Verify target repository access
  try {
    const repoRes = await fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, { headers });
    const rlHeader = repoRes.headers.get('x-ratelimit-remaining');
    if (rlHeader !== null) rateLimitRemaining = Number(rlHeader);

    if (!repoRes.ok) {
      const body = await repoRes.json().catch(() => ({}));
      const msg = body?.message || repoRes.statusText;
      let detail = `HTTP ${repoRes.status}: ${msg}`;
      let remediation = 'Verify the owner/repo spelling and token permissions.';

      if (repoRes.status === 404) {
        detail = isLegacyPlaceholder
          ? `HTTP 404: Default placeholder '${parsed.fullName}' does not exist on GitHub.`
          : `HTTP 404: Repository '${parsed.fullName}' not found (or private without 'repo' scope).`;
        remediation = isLegacyPlaceholder
          ? 'Replace the default placeholder with an existing GitHub repository (owner/repo).'
          : 'Confirm the repository exists and your PAT has the "repo" scope (or Contents/Metadata read+write for fine-grained PAT).';
      } else if (repoRes.status === 403) {
        remediation =
          rateLimitRemaining === 0
            ? 'GitHub unauthenticated API rate limit (60/hr) exceeded. Add a GitHub PAT to raise the limit to 5,000/hr.'
            : 'Access blocked by repository/org permissions or SAML SSO. Authorize your PAT for this organization.';
      }

      checks.push({
        step: 'Repository Access',
        status: 'fail',
        detail,
      });

      return {
        ok: false,
        summary: detail,
        authenticatedUser,
        tokenType,
        scopes,
        repoFullName: parsed.fullName,
        rateLimitRemaining,
        checks,
        remediation,
      };
    }

    const repoData = await repoRes.json();
    const canPush = repoData.permissions?.push || repoData.permissions?.admin;

    checks.push({
      step: 'Repository Access',
      status: cleanToken && repoData.permissions && !canPush ? 'warn' : 'pass',
      detail: `Connected to ${repoData.full_name} (${repoData.private ? 'Private' : 'Public'}, default branch: ${repoData.default_branch})${
        cleanToken && repoData.permissions && !canPush ? ' — read-only access (push permission needed for releases)' : ''
      }.`,
    });

    // 4. Verify GitHub Actions workflows
    let actionsEnabled = false;
    let workflowsCount = 0;
    let hasReleaseWorkflow = false;

    const wfRes = await fetch(
      `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/actions/workflows`,
      { headers }
    );

    if (wfRes.ok) {
      const wfData = await wfRes.json();
      actionsEnabled = true;
      workflowsCount = wfData.total_count ?? (wfData.workflows?.length || 0);
      hasReleaseWorkflow = (wfData.workflows || []).some(
        (w: any) =>
          w.path?.endsWith('release.yml') ||
          w.path?.endsWith('release.yaml')
      );

      checks.push({
        step: 'GitHub Actions Workflows',
        status: hasReleaseWorkflow ? 'pass' : 'warn',
        detail: hasReleaseWorkflow
          ? `Actions enabled (${workflowsCount} workflow${workflowsCount === 1 ? '' : 's'}; release.yml detected).`
          : `Actions accessible (${workflowsCount} workflow${workflowsCount === 1 ? '' : 's'}), but '.github/workflows/release.yml' was not found yet.`,
      });
    } else {
      const wfBody = await wfRes.json().catch(() => ({}));
      checks.push({
        step: 'GitHub Actions Workflows',
        status: 'warn',
        detail: `Could not query Actions workflows (HTTP ${wfRes.status}: ${wfBody?.message || wfRes.statusText}). Ensure GitHub Actions is enabled and token has 'workflow' / Actions permissions.`,
      });
    }

    const hasWarnings = checks.some((c) => c.status === 'warn');
    return {
      ok: true,
      summary: hasWarnings
        ? `Connected to ${repoData.full_name} with warnings — see diagnostics below.`
        : `Verified: Connected to ${repoData.full_name} (${repoData.private ? 'Private' : 'Public'}).`,
      authenticatedUser,
      tokenType,
      scopes,
      repoFullName: repoData.full_name,
      repoPrivate: repoData.private,
      defaultBranch: repoData.default_branch,
      actionsEnabled,
      workflowsCount,
      hasReleaseWorkflow,
      rateLimitRemaining,
      checks,
      remediation: !hasReleaseWorkflow
        ? 'Use Settings > CI Workflow to export .github/workflows/release.yml and commit it to your repository.'
        : undefined,
    };
  } catch (err: any) {
    checks.push({
      step: 'Repository Access',
      status: 'fail',
      detail: `Network error: ${err?.message || 'Failed to fetch'}`,
    });
    return {
      ok: false,
      summary: `Network failure connecting to ${parsed.fullName}.`,
      authenticatedUser,
      tokenType,
      scopes,
      repoFullName: parsed.fullName,
      rateLimitRemaining,
      checks,
      remediation: 'Check your network connection or firewall rules for api.github.com.',
    };
  }
}

export async function inspectGitHubRepoUrl(
  url: string,
  token?: string
): Promise<ProjectAnalysis> {
  const { parsed, error } = parseGitHubRepoTarget(url);
  if (error || !parsed) {
    throw new Error(error || 'Invalid GitHub repository URL.');
  }

  const headers = buildHeaders(token);
  const repoRes = await fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, { headers });

  if (!repoRes.ok) {
    const body = await repoRes.json().catch(() => ({}));
    const rl = repoRes.headers.get('x-ratelimit-remaining');
    if (repoRes.status === 404) {
      throw new Error(
        `GitHub connection failed (404 Not Found): '${parsed.fullName}' does not exist or is private. If private, add a PAT with 'repo' scope in Settings > Continue as developer.`
      );
    }
    if (repoRes.status === 401) {
      throw new Error(
        `GitHub connection failed (401 Unauthorized): Invalid or expired PAT. Update your token in Developer Settings.`
      );
    }
    if (repoRes.status === 403 && rl === '0') {
      throw new Error(
        `GitHub connection failed (403 Rate Limit Exceeded): Unauthenticated API limit reached. Configure a GitHub PAT in Developer Settings.`
      );
    }
    throw new Error(
      `GitHub connection failed (HTTP ${repoRes.status}): ${body?.message || repoRes.statusText}`
    );
  }

  const repoData = await repoRes.json();
  const contentsRes = await fetch(
    `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/contents`,
    { headers }
  );

  let fileNames: string[] = [];
  if (contentsRes.ok) {
    const contents = await contentsRes.json();
    if (Array.isArray(contents)) {
      fileNames = contents.map((item: any) => item.name).slice(0, 25);
    }
  }

  const lowerFiles = fileNames.map((f) => f.toLowerCase());
  let detectedType: ProjectAnalysis['detectedType'] = 'generic-web';
  const missingDepsDetected: string[] = [];

  if (lowerFiles.some((f) => f === 'build.gradle' || f === 'build.gradle.kts' || f === 'gradlew')) {
    detectedType = 'android-kotlin';
  } else if (lowerFiles.some((f) => f.endsWith('.xcodeproj') || f === 'package.swift')) {
    detectedType = 'ios-swift';
  } else if (lowerFiles.some((f) => f === 'src-tauri' || f === 'cargo.toml')) {
    detectedType = 'tauri';
  } else if (lowerFiles.some((f) => f === 'requirements.txt' || f === 'pyproject.toml' || f === 'setup.py' || f.endsWith('.py'))) {
    detectedType = 'python';
  } else if (lowerFiles.includes('package.json')) {
    detectedType = 'react-pwa';
    missingDepsDetected.push('@capacitor/core', '@capacitor/cli');
  }

  const suggestedPlatforms: ProjectAnalysis['suggestedPlatforms'] =
    detectedType === 'android-kotlin'
      ? ['android-apk', 'android-aab']
      : detectedType === 'ios-swift'
        ? ['ios-ipa']
        : detectedType === 'tauri'
          ? ['windows-exe', 'windows-msi', 'macos-dmg', 'linux-appimage']
          : detectedType === 'python'
            ? ['windows-exe', 'windows-msi', 'macos-dmg', 'linux-appimage', 'android-apk']
            : ['android-apk', 'android-aab', 'ios-ipa', 'windows-exe', 'macos-dmg', 'linux-appimage'];

  return {
    name: repoData.name || parsed.repo,
    detectedType,
    summary: `Connected to GitHub repo ${repoData.full_name} (${repoData.default_branch}). ${repoData.description || `Detected ${detectedType} layout.`}`,
    filesFound: fileNames.length > 0 ? fileNames : ['README.md', '.github/workflows'],
    missingDepsDetected,
    suggestedPlatforms,
    isHostedUrl: false,
    sourceUrl: repoData.html_url,
    version: '1.0.0',
    packageId: `app.excompiler.${(repoData.name || parsed.repo).toLowerCase().replace(/[^a-z0-9]/g, '')}`,
  };
}
