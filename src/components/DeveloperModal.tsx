import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Terminal, 
  Smartphone, 
  Apple, 
  Github, 
  Webhook, 
  Upload, 
  HelpCircle,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';
import { ForgeSettings } from '../types';
import {
  diagnoseGitHubConnection,
  GitHubConnectionReport,
  parseGitHubRepoTarget,
} from '../services/githubService';

interface DeveloperModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: ForgeSettings;
  onSaveSettings: (settings: ForgeSettings) => void;
  onOpenPinGuide: () => void;
  theme: 'dark' | 'light';
}

const KEYSTORE_ALGORITHMS = [
  'SHA384withRSA',
  'SHA256withRSA',
  'SHA512withRSA',
];

export const DeveloperModal: React.FC<DeveloperModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  onOpenPinGuide,
  theme,
}) => {
  const [form, setForm] = useState<ForgeSettings>({ ...settings });
  const [showPat, setShowPat] = useState(false);
  const [testingGithub, setTestingGithub] = useState(false);
  const [githubReport, setGithubReport] = useState<GitHubConnectionReport | null>(null);
  const keystoreFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setForm({
        ...settings,
        androidKeystoreSigAlg: settings.androidKeystoreSigAlg || 'SHA384withRSA',
      });
      setGithubReport(null);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const isLight = theme === 'light';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPat = form.githubPat?.trim() || '';
    const parsedRepo = parseGitHubRepoTarget(form.githubRepoTarget);
    const normalizedRepo = parsedRepo.parsed ? parsedRepo.parsed.fullName : form.githubRepoTarget.trim();

    onSaveSettings({
      ...form,
      androidKeystoreSigAlg: form.androidKeystoreSigAlg || 'SHA384withRSA',
      githubPat: trimmedPat,
      githubPatConfigured: Boolean(trimmedPat),
      githubRepoTarget: normalizedRepo,
    });
    onClose();
  };

  const handleTestGithub = async () => {
    setTestingGithub(true);
    setGithubReport(null);
    try {
      const report = await diagnoseGitHubConnection(form.githubRepoTarget, form.githubPat);
      setGithubReport(report);
      if (report.repoFullName && report.repoFullName !== form.githubRepoTarget) {
        setForm((prev) => ({ ...prev, githubRepoTarget: report.repoFullName! }));
      }
    } catch (err: any) {
      setGithubReport({
        ok: false,
        summary: err?.message || 'Unexpected error testing GitHub connection.',
        tokenType: form.githubPat?.trim() ? 'classic-pat' : 'unauthenticated',
        scopes: [],
        checks: [
          {
            step: 'Connection Test',
            status: 'fail',
            detail: err?.message || 'Unknown error',
          },
        ],
      });
    } finally {
      setTestingGithub(false);
    }
  };

  const handleKeystoreFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setForm((prev) => ({
      ...prev,
      androidKeystoreUploaded: true,
      androidKeystoreName: file.name,
    }));
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className={`w-full max-w-xl border rounded-xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col ${
        isLight 
          ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/40' 
          : 'bg-slate-900 border-slate-800 text-slate-100'
      }`}>
        
        {/* Header */}
        <div className={`px-4 sm:px-6 py-3 sm:py-4 border-b flex items-center justify-between ${
          isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/90 border-slate-800'
        }`}>
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center shrink-0">
              <Terminal className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold tracking-tight">
                Developer Configuration & Keys
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isLight ? 'text-slate-400 hover:text-slate-800 hover:bg-slate-200' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5">
          
          {/* Android Keystore */}
          <div className={`space-y-3 p-4 rounded-xl border ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/40 border-slate-800'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-blue-500 dark:text-blue-400" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Android App Keystore</span>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-bold">
                <ShieldCheck className="w-3 h-3" />
                {form.androidKeystoreSigAlg || 'SHA384withRSA'}
              </span>
            </div>

            <input
              ref={keystoreFileRef}
              type="file"
              accept=".keystore,.jks,.bks,.p12"
              className="hidden"
              onChange={handleKeystoreFileSelect}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Key Alias
                </label>
                <input
                  type="text"
                  value={form.androidKeyAlias}
                  onChange={(e) => setForm({ ...form, androidKeyAlias: e.target.value })}
                  placeholder="Key Alias (e.g. forge-release-key)"
                  className={`w-full border rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-blue-500 ${
                    isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-950 border-slate-800 text-slate-200'
                  }`}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Signature Algorithm
                </label>
                <select
                  value={form.androidKeystoreSigAlg || 'SHA384withRSA'}
                  onChange={(e) => setForm({ ...form, androidKeystoreSigAlg: e.target.value })}
                  className={`w-full border rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-blue-500 cursor-pointer ${
                    isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-950 border-slate-800 text-slate-200'
                  }`}
                >
                  {KEYSTORE_ALGORITHMS.map((alg) => (
                    <option key={alg} value={alg}>
                      {alg}{alg === 'SHA384withRSA' ? ' (Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => keystoreFileRef.current?.click()}
                className={`flex-1 py-2 px-3 rounded-lg border text-xs font-mono flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  form.androidKeystoreUploaded 
                    ? 'border-blue-500/40 bg-blue-600/10 text-blue-600 dark:text-blue-300 font-bold' 
                    : isLight 
                      ? 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100' 
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="truncate">
                  {form.androidKeystoreUploaded ? (form.androidKeystoreName || 'app-release.keystore') : 'Upload .keystore / .jks'}
                </span>
              </button>

              {form.androidKeystoreUploaded && (
                <button
                  type="button"
                  onClick={() => setForm({ ...form, androidKeystoreUploaded: false })}
                  className={`px-3 py-2 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                    isLight
                      ? 'border-slate-300 bg-white text-slate-600 hover:text-rose-600'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-rose-400'
                  }`}
                >
                  Clear
                </button>
              )}
            </div>

            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed">
              jarsigner -sigalg {form.androidKeystoreSigAlg || 'SHA384withRSA'} -digestalg {(form.androidKeystoreSigAlg || 'SHA384withRSA').includes('384') ? 'SHA-384' : (form.androidKeystoreSigAlg || '').includes('512') ? 'SHA-512' : 'SHA-256'} -keystore {form.androidKeystoreName || 'app-release.keystore'}
            </p>
          </div>

          {/* iOS Apple Developer */}
          <div className={`space-y-2 p-4 rounded-xl border ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/40 border-slate-800'
          }`}>
            <div className="flex items-center gap-2">
              <Apple className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Apple Developer (.p8)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <input
                type="text"
                maxLength={10}
                value={form.appleTeamId}
                onChange={(e) => setForm({ ...form, appleTeamId: e.target.value.toUpperCase() })}
                placeholder="Team ID (10 chars)"
                className={`w-full border rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-blue-500 ${
                  isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-950 border-slate-800 text-slate-200'
                }`}
              />
              <button
                type="button"
                onClick={() => setForm({ ...form, appleP8Configured: !form.appleP8Configured, appleKeyId: 'AuthKey_9X28.p8' })}
                className={`py-2 px-3 rounded-lg border text-xs font-mono flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  form.appleP8Configured
                    ? 'border-blue-500/40 bg-blue-600/10 text-blue-600 dark:text-blue-300 font-bold'
                    : isLight 
                      ? 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100' 
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{form.appleP8Configured ? 'AuthKey_9X28.p8' : 'Upload .p8 Key'}</span>
              </button>
            </div>
          </div>

          {/* GitHub Actions PAT & Connection Diagnostics */}
          <div className={`space-y-2.5 p-4 rounded-xl border text-xs ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/40 border-slate-800'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Github className="w-4 h-4 text-blue-500 dark:text-blue-400" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">GitHub Actions Matrix & PAT</span>
              </div>
              <button
                type="button"
                onClick={handleTestGithub}
                disabled={testingGithub}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:underline cursor-pointer font-semibold disabled:opacity-50"
              >
                {testingGithub && <RefreshCw className="w-3 h-3 animate-spin" />}
                <span>{testingGithub ? 'Diagnosing...' : 'Diagnose & Test Connection'}</span>
              </button>
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={form.githubRepoTarget}
                onChange={(e) => setForm({ ...form, githubRepoTarget: e.target.value })}
                placeholder="Target Repository (owner/repo or https://github.com/owner/repo)"
                className={`w-full border rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-blue-500 ${
                  isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-950 border-slate-800 text-slate-200'
                }`}
              />

              <div className="relative">
                <input
                  type={showPat ? 'text' : 'password'}
                  value={form.githubPat || ''}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      githubPat: e.target.value,
                      githubPatConfigured: Boolean(e.target.value.trim()),
                    })
                  }
                  placeholder="GitHub PAT (ghp_... or github_pat_... with repo & workflow scopes)"
                  autoComplete="off"
                  className={`w-full border rounded-lg pl-3 pr-9 py-2 text-xs font-mono focus:outline-none focus:border-blue-500 ${
                    isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-950 border-slate-800 text-slate-200'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPat((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  title={showPat ? 'Hide token' : 'Show token'}
                >
                  {showPat ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {githubReport && (
              <div
                className={`mt-2 p-3 rounded-lg border space-y-2 ${
                  githubReport.ok
                    ? isLight
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-emerald-950/25 border-emerald-500/30 text-emerald-200'
                    : isLight
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : 'bg-rose-950/25 border-rose-500/30 text-rose-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2 font-mono text-[11px] font-bold">
                  <span>{githubReport.summary}</span>
                  {githubReport.rateLimitRemaining !== undefined && (
                    <span className="text-[10px] opacity-80 shrink-0">
                      API Quota: {githubReport.rateLimitRemaining}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {githubReport.checks.map((chk, idx) => (
                    <div key={idx} className="flex items-start gap-1.5 text-[11px]">
                      {chk.status === 'pass' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      ) : chk.status === 'warn' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <span className="font-semibold">{chk.step}: </span>
                        <span className="opacity-90 break-words">{chk.detail}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {githubReport.remediation && (
                  <div className="pt-1.5 border-t border-current/15 text-[11px]">
                    <span className="font-bold">Fix: </span>
                    <span>{githubReport.remediation}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Webhook */}
          <div className={`space-y-1.5 p-4 rounded-xl border text-xs ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/40 border-slate-800'
          }`}>
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-blue-500 dark:text-blue-400" />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Build Webhook Endpoint</span>
            </div>
            <input
              type="text"
              value={form.customWebhookUrl}
              onChange={(e) => setForm({ ...form, customWebhookUrl: e.target.value })}
              placeholder="https://api.mycompany.com/webhook"
              className={`w-full border rounded-lg px-3 py-2 text-xs font-mono focus:outline-none focus:border-blue-500 ${
                isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-950 border-slate-800 text-slate-200'
              }`}
            />
          </div>

          {/* Bottom Bar: Guide button on how to configure pins + Save/Close buttons */}
          <div className={`flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t ${
            isLight ? 'border-slate-200' : 'border-slate-800/80'
          }`}>
            <button
              type="button"
              onClick={onOpenPinGuide}
              className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline font-semibold cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
              <span>How to configure PINs & Keys</span>
            </button>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className={`px-5 py-2 text-xs font-semibold rounded-full transition-colors cursor-pointer ${
                  isLight 
                    ? 'bg-slate-200 hover:bg-slate-300 text-slate-800' 
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                Close
              </button>
              <button
                type="submit"
                className="px-7 py-2 text-xs font-bold uppercase tracking-wider text-white bg-blue-600 hover:bg-blue-500 rounded-full transition-colors cursor-pointer shadow-md shadow-blue-600/30"
              >
                Save
              </button>
            </div>
          </div>

        </form>

      </div>
    </div>
  );
};
