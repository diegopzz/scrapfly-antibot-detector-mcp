/**
 * Script to download/update the Scrapfly Antibot-Detector extension from GitHub
 * 
 * Features:
 * - Downloads extension if not present
 * - Checks for updates and downloads if newer version available
 * - Stores version info for future checks
 */

import https from 'https';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REPO_OWNER = 'scrapfly';
const REPO_NAME = 'Antibot-Detector';
const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
const GITHUB_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;
const EXTENSION_DIR = path.resolve(__dirname, '../extension');
const VERSION_FILE = path.resolve(__dirname, '../.extension-version.json');

/**
 * Make HTTPS GET request
 */
function httpsGet(url) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': 'Scrapfly-Antibot-Detector-MCP'
      }
    };
    
    https.get(url, options, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        return httpsGet(res.headers.location).then(resolve).catch(reject);
      }
      
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          resolve(data);
        }
      });
    }).on('error', reject);
  });
}

/**
 * Get the latest commit SHA from GitHub
 */
async function getLatestCommitSha() {
  try {
    const data = await httpsGet(`${GITHUB_API_URL}/commits/main`);
    return data.sha;
  } catch (error) {
    console.error('Warning: Could not fetch latest commit from GitHub:', error.message);
    return null;
  }
}

/**
 * Get the latest release/tag info from GitHub
 */
async function getLatestRelease() {
  try {
    // Try releases first
    const releases = await httpsGet(`${GITHUB_API_URL}/releases/latest`);
    if (releases.tag_name) {
      return { version: releases.tag_name, type: 'release' };
    }
  } catch {
    // No releases, try tags
  }
  
  try {
    const tags = await httpsGet(`${GITHUB_API_URL}/tags`);
    if (Array.isArray(tags) && tags.length > 0) {
      return { version: tags[0].name, sha: tags[0].commit.sha, type: 'tag' };
    }
  } catch {
    // No tags either
  }
  
  return null;
}

/**
 * Get current installed version info
 */
function getCurrentVersionInfo() {
  // Check version file
  if (fs.existsSync(VERSION_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(VERSION_FILE, 'utf-8'));
    } catch {
      // Invalid version file
    }
  }
  
  // Check manifest.json
  const manifestPath = path.join(EXTENSION_DIR, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      return { 
        manifestVersion: manifest.version,
        installedAt: fs.statSync(manifestPath).mtime.toISOString()
      };
    } catch {
      // Invalid manifest
    }
  }
  
  return null;
}

/**
 * Write version info to disk
 */
function writeVersionInfo(info) {
  fs.writeFileSync(VERSION_FILE, JSON.stringify(info, null, 2));
}

/**
 * Save version info
 */
function saveVersionInfo(info) {
  writeVersionInfo({
    ...info,
    installedAt: new Date().toISOString(),
    lastChecked: new Date().toISOString()
  });
}

/**
 * Update last-checked timestamp without changing install metadata
 */
function markLastChecked() {
  const currentInfo = getCurrentVersionInfo() || {};
  writeVersionInfo({
    ...currentInfo,
    lastChecked: new Date().toISOString()
  });
}

/**
 * Enable JS API Events in extension default settings
 * This allows the MCP server to receive detection events via CustomEvent
 */
async function enableJsApiInSettings() {
  const defaultSettingsPath = path.join(EXTENSION_DIR, 'sections', 'settings', 'default-settings.json');
  
  if (!fs.existsSync(defaultSettingsPath)) {
    console.log('   Warning: default-settings.json not found, skipping JS API configuration');
    return;
  }

  try {
    const settings = JSON.parse(fs.readFileSync(defaultSettingsPath, 'utf-8'));
    
    // Enable JS API events
    if (settings.settings && settings.settings.jsApi) {
      settings.settings.jsApi.enableJsApi = true;
    } else if (settings.settings) {
      settings.settings.jsApi = { enableJsApi: true };
    }

    // Also set the flat property for compatibility
    if (settings.settings) {
      settings.settings.jsApiEnabled = true;
    }

    fs.writeFileSync(defaultSettingsPath, JSON.stringify(settings, null, 2));
    console.log('   JS API Events enabled in default settings');
    
  } catch (error) {
    console.log('   Warning: Failed to enable JS API:', error.message);
  }
}

/**
 * Download extension from GitHub
 */
async function downloadExtension(force = false) {
  console.log('Checking Scrapfly Antibot-Detector extension...\n');
  
  // Get current version info
  const currentInfo = getCurrentVersionInfo();
  const extensionExists = fs.existsSync(path.join(EXTENSION_DIR, 'manifest.json'));
  
  if (currentInfo && extensionExists) {
    console.log('Current installation:');
    console.log(`   Version: ${currentInfo.manifestVersion || 'unknown'}`);
    console.log(`   Commit: ${currentInfo.commitSha ? currentInfo.commitSha.substring(0, 7) : 'unknown'}`);
    console.log(`   Installed: ${currentInfo.installedAt || 'unknown'}\n`);
  }
  
  // Check for updates
  console.log('Checking GitHub for updates...');
  const latestSha = await getLatestCommitSha();
  const latestRelease = await getLatestRelease();
  
  if (latestSha) {
    console.log(`   Latest commit: ${latestSha.substring(0, 7)}`);
  }
  if (latestRelease) {
    console.log(`   Latest ${latestRelease.type}: ${latestRelease.version}`);
  }
  console.log('');
  
  // Determine if update is needed
  let needsUpdate = force || !extensionExists;
  let updateReason = '';
  
  if (!extensionExists) {
    updateReason = 'Extension not found';
    needsUpdate = true;
  } else if (force) {
    updateReason = 'Force update requested';
    needsUpdate = true;
  } else if (currentInfo?.commitSha && latestSha && currentInfo.commitSha !== latestSha) {
    updateReason = 'New commits available';
    needsUpdate = true;
  } else if (!currentInfo?.commitSha && latestSha) {
    // No commit info stored, but extension exists - check by date
    const daysSinceInstall = currentInfo?.installedAt 
      ? (Date.now() - new Date(currentInfo.installedAt).getTime()) / (1000 * 60 * 60 * 24)
      : 999;
    
    if (daysSinceInstall > 7) {
      updateReason = 'Extension older than 7 days, checking for updates';
      needsUpdate = true;
    }
  }
  
  if (!needsUpdate) {
    console.log('Extension is up to date!\n');
    try {
      markLastChecked();
    } catch (error) {
      console.log('Warning: Failed to update lastChecked:', error.message);
    }
    return;
  }
  
  console.log(`${updateReason}, downloading...\n`);
  
  // Check if git is available
  try {
    execSync('git --version', { stdio: 'ignore' });
  } catch {
    console.error('Error: git is not installed. Please install git first.');
    process.exit(1);
  }

  // Remove existing extension directory if it exists
  if (fs.existsSync(EXTENSION_DIR)) {
    console.log('   Removing old extension...');
    fs.rmSync(EXTENSION_DIR, { recursive: true, force: true });
  }

  // Clone the repository
  console.log(`   Cloning from ${REPO_URL}...`);
  try {
    execSync(`git clone --depth 1 ${REPO_URL} "${EXTENSION_DIR}"`, {
      stdio: 'pipe'
    });
  } catch (error) {
    console.error('Failed to clone repository:', error.message);
    process.exit(1);
  }

  // Get the commit SHA before removing .git
  let commitSha = null;
  try {
    commitSha = execSync('git rev-parse HEAD', { 
      cwd: EXTENSION_DIR, 
      encoding: 'utf-8' 
    }).trim();
  } catch {
    commitSha = latestSha;
  }

  // Remove .git folder to save space
  const gitDir = path.join(EXTENSION_DIR, '.git');
  if (fs.existsSync(gitDir)) {
    fs.rmSync(gitDir, { recursive: true, force: true });
  }

  // Enable JS API Events in default settings
  await enableJsApiInSettings();

  // Verify manifest.json exists and save version info
  const manifestPath = path.join(EXTENSION_DIR, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    
    // Save version info for future update checks
    saveVersionInfo({
      manifestVersion: manifest.version,
      commitSha: commitSha,
      releaseVersion: latestRelease?.version
    });
    
    console.log('\nExtension downloaded successfully!');
    console.log(`   Name: ${manifest.name}`);
    console.log(`   Version: ${manifest.version}`);
    console.log(`   Commit: ${commitSha ? commitSha.substring(0, 7) : 'unknown'}`);
    console.log(`   Path: ${EXTENSION_DIR}\n`);
  } else {
    console.error('Error: manifest.json not found in downloaded extension');
    process.exit(1);
  }
}

// Parse command line arguments
const args = process.argv.slice(2);
const forceUpdate = args.includes('--force') || args.includes('-f');

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
Scrapfly Antibot-Detector Extension Downloader

Usage: node download-extension.js [options]

Options:
  --force, -f    Force re-download even if up to date
  --help, -h     Show this help message

The script will:
  1. Check if extension is already installed
  2. Compare with latest version on GitHub
  3. Download/update only if needed
`);
  process.exit(0);
}

downloadExtension(forceUpdate).catch(console.error);
