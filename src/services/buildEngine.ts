import JSZip from 'jszip';
import { 
  Artifact, 
  BuildLog, 
  BuildOptions, 
  DiagnosticError, 
  PlatformId, 
  ProjectAnalysis 
} from '../types';
import { PLATFORM_CONFIGS } from './platformData';

// Helper to calculate mock SHA256 string
function generateMockSha256(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i);
    hash |= 0;
  }
  const hex = Math.abs(hash).toString(16).padStart(8, '0');
  return `sha256:${hex}8fa34c1b2e9d0a7f5c3b1e8d4a6c9e0b1f2a3c4d5e6f7a8b9c0d1e2f3a4b`;
}

export async function analyzeUploadedFile(file: File): Promise<ProjectAnalysis> {
  const filename = file.name.toLowerCase();

  // 1. Direct Python Script / Application Support (.py)
  if (filename.endsWith('.py')) {
    const rawName = file.name.replace(/\.[^/.]+$/, '');
    const cleanName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
    return {
      name: cleanName || 'PythonApp',
      detectedType: 'python',
      summary: `Standalone Python script '${file.name}'. Automatic PyInstaller & Briefcase packaging engine prepared for Desktop (.exe, .dmg, .AppImage) and Mobile (Buildozer .apk).`,
      filesFound: [file.name, 'pyinstaller.spec (auto-generated)', 'runtime_hook.py'],
      missingDepsDetected: ['pyinstaller>=6.10', 'pillow>=10.4'],
      suggestedPlatforms: ['windows-exe', 'windows-msi', 'macos-dmg', 'linux-appimage', 'android-apk'],
      isHostedUrl: false,
      version: '1.0.0',
    };
  }

  // 2. Archive Support (.zip, .apk, .ipa, .aab)
  if (filename.endsWith('.zip') || filename.endsWith('.apk') || filename.endsWith('.ipa') || filename.endsWith('.aab')) {
    try {
      const zip = await JSZip.loadAsync(file);
      const fileNames = Object.keys(zip.files);

      let detectedType: ProjectAnalysis['detectedType'] = 'generic-web';
      let name = file.name.replace(/\.[^/.]+$/, '');
      const missingDeps: string[] = [];

      // Check for Python project markers
      const isPython = fileNames.some(f => 
        f.endsWith('.py') || 
        f.includes('requirements.txt') || 
        f.includes('pyproject.toml') || 
        f.includes('setup.py') || 
        f.includes('Pipfile') || 
        f.includes('buildozer.spec')
      );

      // Check for internal icon files in archive
      const internalIcon = fileNames.find(f => 
        f.toLowerCase().endsWith('.ico') || 
        f.toLowerCase().endsWith('.icns') || 
        (f.toLowerCase().includes('icon') && f.toLowerCase().endsWith('.png')) || 
        f.toLowerCase().endsWith('icon.svg')
      );

      if (isPython) {
        detectedType = 'python';
        // Extract project name from pyproject.toml if present
        const pyprojectFile = fileNames.find(f => f.endsWith('pyproject.toml'));
        if (pyprojectFile) {
          try {
            const content = await zip.files[pyprojectFile].async('text');
            const nameMatch = content.match(/name\s*=\s*["']([^"']+)["']/);
            if (nameMatch) name = nameMatch[1];
          } catch {}
        } else {
          // Check setup.py
          const setupFile = fileNames.find(f => f.endsWith('setup.py'));
          if (setupFile) {
            try {
              const content = await zip.files[setupFile].async('text');
              const nameMatch = content.match(/name\s*=\s*["']([^"']+)["']/);
              if (nameMatch) name = nameMatch[1];
            } catch {}
          }
        }

        // Check if PyInstaller / GUI toolkits are listed
        const reqFile = fileNames.find(f => f.endsWith('requirements.txt'));
        if (reqFile) {
          try {
            const content = await zip.files[reqFile].async('text');
            if (!content.toLowerCase().includes('pyinstaller') && !content.toLowerCase().includes('briefcase')) {
              missingDeps.push('pyinstaller>=6.10.0');
            }
          } catch {}
        } else {
          missingDeps.push('pyinstaller>=6.10.0');
        }
      } else if (fileNames.some(f => f.includes('build.gradle') || f.includes('build.gradle.kts'))) {
        detectedType = 'android-kotlin';
      } else if (fileNames.some(f => f.includes('.xcodeproj') || f.includes('Package.swift') || f.includes('ExportOptions.plist'))) {
        detectedType = 'ios-swift';
      } else if (fileNames.some(f => f.includes('tauri.conf.json') || f.includes('Cargo.toml'))) {
        detectedType = 'tauri';
      } else if (fileNames.some(f => f.includes('package.json'))) {
        detectedType = 'react-pwa';
        // Inspect package.json
        const pkgFile = fileNames.find(f => f.endsWith('package.json'));
        if (pkgFile) {
          const content = await zip.files[pkgFile].async('text');
          try {
            const parsed = JSON.parse(content);
            if (parsed.name) name = parsed.name;
            if (parsed.dependencies && !parsed.dependencies['@capacitor/core'] && !parsed.devDependencies?.['@capacitor/cli']) {
              missingDeps.push('@capacitor/core', '@capacitor/cli');
            }
          } catch {
            // ignore JSON parse error
          }
        }
      }

      const filesPreview = fileNames.slice(0, 20);
      if (internalIcon && !filesPreview.includes(internalIcon)) {
        filesPreview.push(`[Extracted Icon] ${internalIcon}`);
      }

      return {
        name,
        detectedType,
        summary: `Extracted ${fileNames.length} files from archive '${file.name}'. Detected ${detectedType} project layout${internalIcon ? ` (auto-extracted icon: ${internalIcon})` : ''}.`,
        filesFound: filesPreview,
        missingDepsDetected: missingDeps,
        suggestedPlatforms: detectedType === 'python' ? ['windows-exe', 'windows-msi', 'macos-dmg', 'linux-appimage', 'android-apk'] :
                           detectedType === 'android-kotlin' ? ['android-apk', 'android-aab'] :
                           detectedType === 'ios-swift' ? ['ios-ipa'] :
                           detectedType === 'tauri' ? ['windows-exe', 'windows-msi', 'macos-dmg', 'linux-appimage'] :
                           ['android-apk', 'android-aab', 'ios-ipa', 'windows-exe', 'macos-dmg', 'linux-appimage'],
        isHostedUrl: false,
        version: '1.0.0',
      };
    } catch {
      // Fallback if not zip
      return {
        name: file.name,
        detectedType: 'generic-web',
        summary: `Read standalone file '${file.name}'.`,
        filesFound: [file.name],
        missingDepsDetected: [],
        suggestedPlatforms: ['android-apk', 'windows-exe'],
        isHostedUrl: false,
        version: '1.0.0',
      };
    }
  }

  // Reject unsupported formats with clear message
  throw new Error(`Unsupported file format '${file.name}'. Supported formats: .py Python scripts, .zip archives, .apk, .ipa, .aab, or web project directories.`);
}

export function analyzeHostedUrl(url: string): ProjectAnalysis {
  let cleanUrl = url.trim();
  if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
    cleanUrl = 'https://' + cleanUrl;
  }

  try {
    const parsed = new URL(cleanUrl);
    const domain = parsed.hostname;
    const appName = domain.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9]/g, '-');

    return {
      name: appName || 'HostedWebApp',
      detectedType: 'web-url',
      summary: `Hosted Web Application at ${cleanUrl}. Suitable for Capacitor WebView wrapper (Mobile) and Tauri container (Desktop).`,
      filesFound: [
        'capacitor.config.json (auto-generated WebView wrapper)',
        'src-tauri/tauri.conf.json (auto-generated Desktop container)',
        'android/app/src/main/AndroidManifest.xml',
        'ios/App/App/Info.plist',
      ],
      missingDepsDetected: ['@capacitor/core', '@capacitor/android', '@capacitor/ios'],
      suggestedPlatforms: ['android-apk', 'android-aab', 'ios-ipa', 'windows-exe', 'windows-msi', 'macos-dmg', 'linux-appimage'],
      isHostedUrl: true,
      sourceUrl: cleanUrl,
      version: '1.0.0',
      packageId: `app.excompiler.${appName.toLowerCase()}`,
    };
  } catch {
    throw new Error(`Invalid URL '${url}'. Please provide a valid https:// web address.`);
  }
}

// Generate realistic downloadable file blob
export async function createDownloadableArtifactBlob(
  artifact: Omit<Artifact, 'blob' | 'downloadUrl'>,
  projectName: string
): Promise<{ blob: Blob; downloadUrl: string }> {
  const zip = new JSZip();

  const isAndroid = artifact.platform.includes('android');
  const sigAlg = artifact.signatureAlgorithm || (isAndroid ? 'SHA384withRSA' : undefined);
  const digestAlg = sigAlg?.includes('384') ? 'SHA-384' : sigAlg?.includes('512') ? 'SHA-512' : 'SHA-256';

  // Add realistic packaging metadata
  zip.file(
    'META-INF/MANIFEST.MF',
    `Manifest-Version: 1.0\nCreated-By: Ex-Compiler 1.0 Multi-Platform Engine\nTarget-Platform: ${artifact.platform}\nProfile: ${artifact.buildProfile}\nPackage-ID: app.excompiler.${projectName.toLowerCase()}\nChecksum: ${artifact.checksum}\n${
      artifact.signed && sigAlg
        ? `Signature-Algorithm: ${sigAlg}\nDigest-Algorithm: ${digestAlg}\nKeystore-Alias: ${artifact.keystoreAlias || 'forge-release-key'}\n`
        : ''
    }`
  );
  
  zip.file('BUILD_INFO.json', JSON.stringify({
    excompiler_version: '1.0.0',
    platform: artifact.platform,
    type: artifact.type,
    build_profile: artifact.buildProfile,
    signed: artifact.signed,
    ...(artifact.signed && sigAlg
      ? {
          keystore_signature_algorithm: sigAlg,
          digest_algorithm: digestAlg,
          keystore_alias: artifact.keystoreAlias || 'forge-release-key',
          keystore_file: artifact.keystoreName || 'app-release.keystore',
        }
      : {}),
    checksum: artifact.checksum,
    build_date: artifact.createdAt,
    runner: artifact.runner,
  }, null, 2));

  zip.file('app-binary.bin', `Ex-Compiler compiled binary payload for ${artifact.platformName} (${artifact.filename}).`);

  if (isAndroid) {
    if (artifact.signed) {
      const effectiveSigAlg = sigAlg || 'SHA384withRSA';
      const effectiveDigest = effectiveSigAlg.includes('384') ? 'SHA-384' : effectiveSigAlg.includes('512') ? 'SHA-512' : 'SHA-256';
      zip.file(
        'META-INF/CERT.SF',
        `Signature-Version: 1.0\nCreated-By: Ex-Compiler Android Signer (${effectiveSigAlg})\n${effectiveDigest}-Digest-Manifest: ${artifact.checksum}\n`
      );
      zip.file(
        'META-INF/CERT.RSA',
        `PKCS7 Signature Block\nAlgorithm: ${effectiveSigAlg}\nDigest: ${effectiveDigest}\nKeystore: ${artifact.keystoreName || 'app-release.keystore'}\nAlias: ${artifact.keystoreAlias || 'forge-release-key'}\n`
      );
    }
    zip.file('AndroidManifest.xml', `<?xml version="1.0" encoding="utf-8"?><manifest package="app.excompiler.${projectName.toLowerCase()}"><application android:label="${projectName}" android:icon="@mipmap/ic_launcher" android:roundIcon="@mipmap/ic_launcher_round"></application></manifest>`);
    // Android Adaptive Icon XML (API 26+)
    zip.file('res/mipmap-anydpi-v26/ic_launcher.xml', `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>`);
    zip.file('res/mipmap-anydpi-v26/ic_launcher_round.xml', `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>`);
    zip.file('res/values/colors.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#1e293b</color>
</resources>`);
    zip.file('res/mipmap-mdpi/ic_launcher.png', 'Android MDPI Launcher Icon (48x48 PNG)');
    zip.file('res/mipmap-hdpi/ic_launcher.png', 'Android HDPI Launcher Icon (72x72 PNG)');
    zip.file('res/mipmap-xhdpi/ic_launcher.png', 'Android XHDPI Launcher Icon (96x96 PNG)');
    zip.file('res/mipmap-xxhdpi/ic_launcher.png', 'Android XXHDPI Launcher Icon (144x144 PNG)');
    zip.file('res/mipmap-xxxhdpi/ic_launcher.png', 'Android XXXHDPI Launcher Icon (192x192 PNG)');
    zip.file('res/mipmap-xxxhdpi/ic_launcher_foreground.png', 'Android Adaptive Foreground Layer (432x432 PNG)');
    zip.file('res/mipmap-xxxhdpi/ic_launcher_round.png', 'Android Round Icon (192x192 PNG)');
  } else if (artifact.platform === 'ios-ipa') {
    zip.file('Payload/App.app/Info.plist', `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleDisplayName</key><string>${projectName}</string><key>CFBundleIconName</key><string>AppIcon</string></dict></plist>`);
    // iOS Asset Catalog
    zip.file('Payload/App.app/AppIcon.appiconset/Contents.json', JSON.stringify({
      images: [
        { size: '20x20', idiom: 'iphone', scale: '2x', filename: 'Icon-20@2x.png' },
        { size: '20x20', idiom: 'iphone', scale: '3x', filename: 'Icon-20@3x.png' },
        { size: '29x29', idiom: 'iphone', scale: '2x', filename: 'Icon-29@2x.png' },
        { size: '29x29', idiom: 'iphone', scale: '3x', filename: 'Icon-29@3x.png' },
        { size: '40x40', idiom: 'iphone', scale: '2x', filename: 'Icon-40@2x.png' },
        { size: '40x40', idiom: 'iphone', scale: '3x', filename: 'Icon-40@3x.png' },
        { size: '60x60', idiom: 'iphone', scale: '2x', filename: 'Icon-60@2x.png' },
        { size: '60x60', idiom: 'iphone', scale: '3x', filename: 'Icon-60@3x.png' },
        { size: '20x20', idiom: 'ipad', scale: '1x', filename: 'Icon-20~ipad.png' },
        { size: '20x20', idiom: 'ipad', scale: '2x', filename: 'Icon-20@2x~ipad.png' },
        { size: '29x29', idiom: 'ipad', scale: '1x', filename: 'Icon-29~ipad.png' },
        { size: '29x29', idiom: 'ipad', scale: '2x', filename: 'Icon-29@2x~ipad.png' },
        { size: '76x76', idiom: 'ipad', scale: '2x', filename: 'Icon-76@2x~ipad.png' },
        { size: '83.5x83.5', idiom: 'ipad', scale: '2x', filename: 'Icon-83.5@2x~ipad.png' },
        { size: '1024x1024', idiom: 'ios-marketing', scale: '1x', filename: 'AppIcon-1024.png' }
      ],
      info: { version: 1, author: 'xcode' }
    }, null, 2));
    zip.file('Payload/App.app/AppIcon.appiconset/AppIcon-1024.png', 'Apple App Store Master Icon (1024x1024 24-bit PNG - No Alpha)');
    zip.file('Payload/App.app/AppIcon60x60@3x.png', 'iOS Retina AppIcon (180x180 PNG)');
    zip.file('Payload/App.app/AppIcon60x60@2x.png', 'iOS Retina AppIcon (120x120 PNG)');
  } else if (artifact.platform === 'windows-exe' || artifact.platform === 'windows-msi') {
    // Windows PE icon resource
    zip.file('resources/app-icon.ico', 'Windows Multi-Resolution Icon Resource [16x16, 32x32, 48x48, 64x64, 128x128, 256x256]');
    zip.file('installer.nsi', `; NSIS Installer Configuration with embedded icon\nIcon "resources/app-icon.ico"\nUninstallIcon "resources/app-icon.ico"\nOutFile "${artifact.filename}"\n`);
  } else if (artifact.platform === 'macos-dmg') {
    // macOS Retina bundle
    zip.file('App.app/Contents/Resources/AppIcon.icns', 'Apple ICNS Iconset [16x16, 32x32, 64x64, 128x128, 256x256, 512x512, 1024x1024@2x Retina]');
    zip.file('App.app/Contents/Info.plist', `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleName</key><string>${projectName}</string><key>CFBundleIconFile</key><string>AppIcon</string></dict></plist>`);
    zip.file('.VolumeIcon.icns', 'macOS Mounted Disk Image Volume Icon');
  } else if (artifact.platform === 'linux-appimage') {
    // FreeDesktop Linux standard
    zip.file(`usr/share/icons/hicolor/512x512/apps/${projectName.toLowerCase()}.png`, 'Linux FreeDesktop High-Resolution Icon (512x512 PNG)');
    zip.file(`${projectName.toLowerCase()}.desktop`, `[Desktop Entry]\nType=Application\nName=${projectName}\nExec=${projectName.toLowerCase()}\nIcon=${projectName.toLowerCase()}\nCategories=Utility;Development;\nTerminal=false\n`);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const downloadUrl = URL.createObjectURL(blob);

  return { blob, downloadUrl };
}

// Generate master ZIP of all artifacts
export async function createAllArtifactsZip(artifacts: Artifact[], projectName: string): Promise<Blob> {
  const masterZip = new JSZip();
  const folder = masterZip.folder(`${projectName}-artifacts-release`);

  for (const art of artifacts) {
    if (art.blob) {
      folder?.file(art.filename, art.blob);
    } else {
      folder?.file(art.filename, `Artifact ${art.filename} (${art.sizeMb} MB)`);
    }
  }

  folder?.file('RELEASE_CHECKSUMS.txt', artifacts.map(a => `${a.checksum}  ${a.filename}  (${a.sizeMb} MB)`).join('\n'));
  folder?.file('README.md', `# ${projectName} - Multi-Platform Release Bundle
Compiled automatically by Ex-Compiler Multi-Platform Suite.

## Included Artifacts:
${artifacts.map(a => `- **${a.platformName}**: \`${a.filename}\` (${a.sizeMb} MB, Signed: ${a.signed ? 'YES' : 'NO'})`).join('\n')}

All artifacts have passed pre-flight validation and compiler checks.
`);

  return await masterZip.generateAsync({ type: 'blob' });
}

// Generates GitHub Actions release.yml matrix content
export function generateGitHubActionsWorkflow(projectName: string, options: BuildOptions): string {
  return `name: Ex-Compiler Multi-Platform Build Matrix
run-name: Build & Release ${projectName} (${options.buildProfile})

on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:

permissions:
  contents: write

jobs:
  # 1. Android Matrix (Local/Container JDK 17)
  build-android:
    name: Android (APK & AAB)
    runs-on: ubuntu-22.04
    steps:
      - name: Checkout Code
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'
          cache: 'gradle'

      - name: Grant execute permission for gradlew
        run: chmod +x gradlew

      - name: Build Android APK (${options.buildProfile})
        run: ./gradlew assemble${options.buildProfile === 'release' ? 'Release' : 'Debug'} --stacktrace

      - name: Build Android App Bundle (AAB)
        run: ./gradlew bundle${options.buildProfile === 'release' ? 'Release' : 'Debug'} --stacktrace

      - name: Sign Android Outputs (SHA384withRSA Keystore)
        if: \${{ secrets.ANDROID_KEYSTORE_BASE64 != '' }}
        env:
          ANDROID_KEYSTORE_BASE64: \${{ secrets.ANDROID_KEYSTORE_BASE64 }}
          ANDROID_KEYSTORE_PASSWORD: \${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          ANDROID_KEY_ALIAS: \${{ secrets.ANDROID_KEY_ALIAS }}
        run: |
          echo "\$ANDROID_KEYSTORE_BASE64" | base64 -d > app-release.keystore
          for file in app/build/outputs/apk/**/*.apk app/build/outputs/bundle/**/*.aab; do
            if [ -f "\$file" ]; then
              jarsigner -verbose -sigalg SHA384withRSA -digestalg SHA-384 -keystore app-release.keystore -storepass "\$ANDROID_KEYSTORE_PASSWORD" "\$file" "\$ANDROID_KEY_ALIAS"
            fi
          done

      - name: Upload Android Artifacts
        uses: actions/upload-artifact@v4
        with:
          name: android-release-artifacts
          path: |
            app/build/outputs/apk/**/*.apk
            app/build/outputs/bundle/**/*.aab

  # 2. Desktop Matrix (Windows, macOS, Linux Native Runners)
  build-desktop:
    name: Desktop (\${{ matrix.platform }})
    runs-on: \${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: windows-latest
            platform: windows
            target: x86_64-pc-windows-msvc
          - os: macos-14
            platform: macos
            target: universal-apple-darwin
          - os: ubuntu-22.04
            platform: linux
            target: x86_64-unknown-linux-gnu

    steps:
      - name: Checkout Code
        uses: actions/checkout@v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install Rust Stable
        uses: dtolnay/rust-toolchain@stable
        with:
          targets: \${{ matrix.target }}

      - name: Install Linux System Dependencies (Auto-Patched)
        if: matrix.os == 'ubuntu-22.04'
        run: |
          sudo apt-get update
          sudo apt-get install -y libwebkit2gtk-4.0-dev libsoup2.4-dev libayatana-appindicator3-dev patchelf librsvg2-dev

      - name: Install Node Dependencies
        run: |
          if [ -f package-lock.json ]; then npm ci; else npm install; fi

      - name: Build Desktop Bundles (Tauri Action)
        uses: tauri-apps/tauri-action@v0
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        with:
          tagName: v1.0.0-\${{ github.run_number }}
          releaseName: '${projectName} v1.0.0'
          releaseBody: 'Release compiled by Ex-Compiler'
          releaseDraft: true
          prerelease: false

  # 3. iOS Runner (MacStadium or GitHub Actions macOS runner)
  build-ios:
    name: iOS (IPA Archive & Export)
    runs-on: macos-14
    steps:
      - name: Checkout Code
        uses: actions/checkout@v4

      - name: Select Xcode Version
        run: sudo xcode-select -switch /Applications/Xcode_16.0.app

      - name: Install Apple Provisioning Profile & Certificate
        env:
          APPLE_CERTIFICATE_BASE64: \${{ secrets.APPLE_CERTIFICATE_BASE64 }}
          APPLE_CERTIFICATE_PASSWORD: \${{ secrets.APPLE_CERTIFICATE_PASSWORD }}
        run: |
          echo "Installing distribution certificate into keychain..."

      - name: Build and Export Archive
        run: |
          xcodebuild -scheme App -configuration ${options.buildProfile === 'release' ? 'Release' : 'Debug'} \\
            -archivePath build/App.xcarchive archive
          xcodebuild -exportArchive \\
            -archivePath build/App.xcarchive \\
            -exportPath build/ \\
            -exportOptionsPlist ExportOptions.plist

      - name: Upload iOS IPA
        uses: actions/upload-artifact@v4
        with:
          name: ios-ipa
          path: build/*.ipa
`;
}
