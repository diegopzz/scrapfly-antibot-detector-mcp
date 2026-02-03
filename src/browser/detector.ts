/**
 * BrowserDetector - Manages Puppeteer browser with Antibot-Detector extension
 */

import puppeteer, { Browser, Page } from 'puppeteer';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { execFileSync, execSync } from 'child_process';
import type {
  DetectionResult,
  DetectionOptions,
  ScrapflyDetectionEvent,
  ExtensionStorageData,
  Detection
} from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class BrowserDetector {
  private browser: Browser | null = null;
  private extensionPath: string;
  private extensionId: string | null = null;
  private isInitialized = false;

  constructor(extensionPath?: string) {
    // Default to extension folder in project root
    this.extensionPath = extensionPath || path.resolve(__dirname, '../../extension');
  }

  /**
   * Auto-download extension if not present
   */
  private async ensureExtensionExists(): Promise<void> {
    const manifestPath = path.join(this.extensionPath, 'manifest.json');
    
    if (fs.existsSync(manifestPath)) {
      await this.maybeCheckForExtensionUpdates();
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        console.error(`[BrowserDetector] Extension found: ${manifest.name} v${manifest.version}`);
        return;
      } catch {
        // Invalid manifest, re-download
      }
    }

    console.error('[BrowserDetector] Extension not found, downloading...');
    
    const REPO_URL = 'https://github.com/scrapfly/Antibot-Detector';
    
    try {
      execSync('git --version', { stdio: 'ignore' });
    } catch {
      throw new Error(
        'Extension not found and git is not installed. ' +
        'Please install git or run "npm run download-extension" manually.'
      );
    }

    if (fs.existsSync(this.extensionPath)) {
      fs.rmSync(this.extensionPath, { recursive: true, force: true });
    }

    try {
      console.error(`[BrowserDetector] Cloning from ${REPO_URL}...`);
      execSync(`git clone --depth 1 ${REPO_URL} "${this.extensionPath}"`, {
        stdio: 'pipe'
      });
      
      const gitDir = path.join(this.extensionPath, '.git');
      if (fs.existsSync(gitDir)) {
        fs.rmSync(gitDir, { recursive: true, force: true });
      }

      this.enableJsApiInDefaultSettings();
      
      if (fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        console.error(`[BrowserDetector] Downloaded: ${manifest.name} v${manifest.version}`);
      } else {
        throw new Error('Download failed: manifest.json not found');
      }
    } catch (error) {
      throw new Error(
        `Failed to download extension: ${error instanceof Error ? error.message : error}. ` +
        'Please run "npm run download-extension" manually.'
      );
    }
  }

  /**
   * Check for extension updates on a schedule
   */
  private async maybeCheckForExtensionUpdates(): Promise<void> {
    const updateSetting = (process.env.ANTIBOT_EXTENSION_UPDATE_CHECK || 'true').toLowerCase();
    if (['0', 'false', 'no', 'off'].includes(updateSetting)) {
      return;
    }

    const scriptPath = path.resolve(this.extensionPath, '..', 'scripts', 'download-extension.js');
    if (!fs.existsSync(scriptPath)) {
      console.error('[BrowserDetector] Update check skipped: download-extension.js not found');
      return;
    }

    console.error('[BrowserDetector] Checking for extension updates...');
    try {
      execFileSync(process.execPath, [scriptPath], { stdio: 'inherit' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[BrowserDetector] Extension update check failed: ${message}`);
    }
  }

  /**
   * Enable JS API in extension's default settings file
   */
  private enableJsApiInDefaultSettings(): void {
    const defaultSettingsPath = path.join(
      this.extensionPath,
      'sections',
      'settings',
      'default-settings.json'
    );

    try {
      if (!fs.existsSync(defaultSettingsPath)) {
        console.error('[BrowserDetector] default-settings.json not found');
        return;
      }

      const settings = JSON.parse(fs.readFileSync(defaultSettingsPath, 'utf-8'));
      
      if (!settings.settings) {
        settings.settings = {};
      }
      
      if (!settings.settings.jsApi) {
        settings.settings.jsApi = {};
      }
      settings.settings.jsApi.enableJsApi = true;
      settings.settings.jsApiEnabled = true;

      fs.writeFileSync(defaultSettingsPath, JSON.stringify(settings, null, 2));
      console.error('[BrowserDetector] JS API Events enabled in default settings');
    } catch (error) {
      console.error('[BrowserDetector] Failed to enable JS API in defaults:', error);
    }
  }

  /**
   * Initialize the browser with the extension loaded
   */
  async init(): Promise<void> {
    if (this.isInitialized && this.browser) {
      return;
    }

    await this.ensureExtensionExists();

    const manifestPath = path.join(this.extensionPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error(
        `Invalid extension: manifest.json not found in ${this.extensionPath}`
      );
    }

    console.error('[BrowserDetector] Launching browser with extension...');

    this.browser = await puppeteer.launch({
      headless: false,
      args: [
        `--disable-extensions-except=${this.extensionPath}`,
        `--load-extension=${this.extensionPath}`,
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--start-minimized',
        '--window-position=-2000,-2000'
      ],
      defaultViewport: {
        width: 1920,
        height: 1080
      }
    });

    await this.waitForExtension();
    
    this.isInitialized = true;
    console.error('[BrowserDetector] Browser initialized successfully');
  }

  /**
   * Wait for the extension service worker to be available
   */
  private async waitForExtension(): Promise<void> {
    if (!this.browser) throw new Error('Browser not initialized');

    const maxAttempts = 20;
    let attempts = 0;

    while (attempts < maxAttempts) {
      const targets = await this.browser.targets();
      const swTarget = targets.find(
        t => t.type() === 'service_worker' && t.url().includes('chrome-extension://')
      );

      if (swTarget) {
        this.extensionId = swTarget.url().split('/')[2];
        console.error(`[BrowserDetector] Extension loaded: ${this.extensionId}`);
        
        await this.enableJsApi();
        return;
      }

      await new Promise(r => setTimeout(r, 500));
      attempts++;
    }

    throw new Error('Extension failed to load within timeout');
  }

  /**
   * Enable JS API events in extension settings
   */
  private async enableJsApi(): Promise<void> {
    if (!this.browser || !this.extensionId) return;

    const extPage = await this.browser.newPage();

    try {
      await extPage.goto(`chrome-extension://${this.extensionId}/popup.html`, {
        timeout: 10000
      });

      await new Promise(r => setTimeout(r, 1000));

      await extPage.evaluate(async () => {
        return new Promise<void>((resolve) => {
          const chromeApi = (globalThis as unknown as { 
            chrome: { 
              storage: { 
                local: { 
                  get: (keys: string[], cb: (res: Record<string, unknown>) => void) => void;
                  set: (data: Record<string, unknown>, cb?: () => void) => void;
                } 
              } 
            } 
          }).chrome;

          chromeApi.storage.local.get(['scrapfly_settings'], (result) => {
            let settings = result.scrapfly_settings as Record<string, unknown> || {};
            
            if (typeof settings === 'string') {
              try {
                settings = JSON.parse(settings);
              } catch {
                settings = {};
              }
            }

            if (!settings.settings) {
              settings.settings = {};
            }
            
            const innerSettings = settings.settings as Record<string, unknown>;
            
            if (!innerSettings.jsApi) {
              innerSettings.jsApi = {};
            }
            (innerSettings.jsApi as Record<string, boolean>).enableJsApi = true;
            innerSettings.jsApiEnabled = true;

            chromeApi.storage.local.set({ scrapfly_settings: settings }, () => {
              resolve();
            });
          });
        });
      });

      console.error('[BrowserDetector] JS API enabled in extension settings');

    } catch (error) {
      console.error('[BrowserDetector] Failed to enable JS API:', error);
    } finally {
      await extPage.close();
    }
  }

  /**
   * Detect anti-bot systems on a URL
   */
  async detect(url: string, options: DetectionOptions = {}): Promise<DetectionResult> {
    const { timeout = 30000 } = options;

    if (!this.browser) {
      await this.init();
    }

    const page = await this.browser!.newPage();

    try {
      console.error(`[BrowserDetector] Navigating to ${url}...`);

      // Navigate to URL
      await page.goto(url, {
        waitUntil: 'networkidle2',
        timeout
      });

      // Wait for page to fully load and extension to process
      console.error('[BrowserDetector] Waiting for extension to detect...');
      
      // Poll for detection results with retries
      const maxAttempts = 15;
      const pollInterval = 1000;
      
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        console.error(`[BrowserDetector] Checking storage (attempt ${attempt}/${maxAttempts})...`);
        
        const result = await this.getFromStorage(url);
        
        if (result) {
          console.error(`[BrowserDetector] Detection found in storage!`);
          return this.convertStorageToResult(result);
        }
        
        // Wait before next attempt
        await new Promise(r => setTimeout(r, pollInterval));
      }

      // No detection found after all attempts
      console.error('[BrowserDetector] No detection results found in storage after polling');
      return {
        url,
        hostname: new URL(url).hostname,
        timestamp: Date.now(),
        detectionCount: 0,
        confidence: 0,
        detections: [],
        fromCache: false
      };

    } finally {
      try {
        await page.close();
      } catch (e) {
        console.error('[BrowserDetector] Error closing page:', e);
      }
      try {
        await this.close();
      } catch (e) {
        console.error('[BrowserDetector] Error closing browser:', e);
      }
    }
  }

  /**
   * Get detection results from extension storage using proper hash-based lookup
   */
  private async getFromStorage(targetUrl: string): Promise<ExtensionStorageData | null> {
    if (!this.browser || !this.extensionId) return null;

    const extPage = await this.browser.newPage();

    try {
      await extPage.goto(`chrome-extension://${this.extensionId}/popup.html`, {
        timeout: 5000
      });

      // Wait for popup scripts to load
      await new Promise(r => setTimeout(r, 500));

      const result = await extPage.evaluate(async (url: string) => {
        // Hash function matching the extension's Utils.hashUrl
        function hashUrl(url: string, scope: string = 'domain'): string {
          let normalizedUrl: string;
          try {
            const urlObj = new URL(url);
            switch (scope) {
              case 'full':
                normalizedUrl = url;
                break;
              case 'path':
                normalizedUrl = `${urlObj.protocol}//${urlObj.hostname}${urlObj.pathname}`;
                break;
              case 'domain':
              default:
                normalizedUrl = `${urlObj.protocol}//${urlObj.hostname}`;
                break;
            }
          } catch {
            normalizedUrl = url;
          }
          
          let hash = 0;
          for (let i = 0; i < normalizedUrl.length; i++) {
            const char = normalizedUrl.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
          }
          return Math.abs(hash).toString(36);
        }

        return new Promise((resolve) => {
          const chromeApi = (globalThis as unknown as { 
            chrome: { 
              storage: { 
                local: { 
                  get: (keys: string[], cb: (res: Record<string, unknown>) => void) => void 
                } 
              } 
            } 
          }).chrome;
          
          chromeApi.storage.local.get(['scrapfly_detection_storage', 'scrapfly_settings'], (res) => {
            const storage = (res.scrapfly_detection_storage || {}) as Record<string, unknown>;
            const settings = (res.scrapfly_settings as Record<string, unknown>) || {};
            const innerSettings = (settings.settings as Record<string, unknown>) || {};
            const cacheScope = (innerSettings.cacheScope as string) || 'domain';
            
            const urlHash = hashUrl(url, cacheScope);
            
            console.log('[Storage Debug] URL:', url);
            console.log('[Storage Debug] Cache scope:', cacheScope);
            console.log('[Storage Debug] URL hash:', urlHash);
            console.log('[Storage Debug] Available keys:', Object.keys(storage));
            
            const data = storage[urlHash];
            
            if (data) {
              console.log('[Storage Debug] Found data for hash:', urlHash);
              resolve(data);
            } else {
              // Also try matching by hostname as fallback
              const hostname = new URL(url).hostname;
              for (const [key, value] of Object.entries(storage)) {
                const entry = value as Record<string, unknown>;
                if (entry.hostname === hostname || (entry.url as string)?.includes(hostname)) {
                  console.log('[Storage Debug] Found data by hostname match, key:', key);
                  resolve(value);
                  return;
                }
              }
              console.log('[Storage Debug] No data found');
              resolve(null);
            }
          });
        });
      }, targetUrl);

      if (result) {
        console.error('[BrowserDetector] Found detection data in storage');
      }

      return result as ExtensionStorageData | null;
    } catch (error) {
      console.error('[BrowserDetector] Storage lookup failed:', error);
      return null;
    } finally {
      await extPage.close();
    }
  }

  /**
   * Convert JS API event to our result format
   */
  private convertEventToResult(event: ScrapflyDetectionEvent): DetectionResult {
    const detections: Detection[] = event.detections.map(d => ({
      id: d.detector.id,
      name: d.detector.name,
      category: d.detector.category as 'antibot' | 'captcha' | 'fingerprint',
      confidence: d.confidence,
      matches: d.matches.map(m => ({
        method: m.method as Detection['matches'][0]['method'],
        pattern: m.pattern,
        value: m.value,
        confidence: m.confidence
      }))
    }));

    const maxConfidence = detections.length > 0
      ? Math.max(...detections.map(d => d.confidence))
      : 0;

    return {
      url: event.url,
      hostname: new URL(event.url).hostname,
      timestamp: new Date(event.timestamp).getTime(),
      detectionCount: event.detectionCount,
      confidence: maxConfidence,
      detections,
      fromCache: false
    };
  }

  /**
   * Convert storage data to our result format
   */
  private convertStorageToResult(storage: ExtensionStorageData): DetectionResult {
    // Handle the case where storage might have different structures
    const detectionResults = storage.detectionResults || [];
    
    const detections: Detection[] = detectionResults.map((d, i) => {
      // Handle both full and compressed formats - use type assertion for flexibility
      const dAny = d as unknown as Record<string, unknown>;
      const detectorAny = d.detector as unknown as Record<string, unknown> | undefined;
      
      const id = detectorAny?.id || dAny.id || `detection-${i}`;
      const name = detectorAny?.name || dAny.name || 'Unknown';
      const category = detectorAny?.category || dAny.category || 'antibot';
      
      const matches = d.matches || [];
      
      return {
        id: id as string,
        name: name as string,
        category: category as 'antibot' | 'captcha' | 'fingerprint',
        confidence: d.confidence || 80,
        matches: matches.map((m: Record<string, unknown>) => ({
          method: (m.method || m.type || 'content') as Detection['matches'][0]['method'],
          pattern: (m.pattern || m.value || '') as string,
          value: (m.value || m.fullUrl || '') as string,
          confidence: (m.confidence || 80) as number
        }))
      };
    });

    const maxConfidence = detections.length > 0
      ? Math.max(...detections.map(d => d.confidence))
      : 0;

    return {
      url: storage.url || '',
      hostname: storage.hostname || (storage.url ? new URL(storage.url).hostname : ''),
      timestamp: storage.timestamp || Date.now(),
      detectionCount: storage.detectionCount || detections.length,
      confidence: storage.confidence || maxConfidence,
      detections,
      fromCache: storage.fromStorage || false
    };
  }

  /**
   * Check if browser is ready
   */
  isReady(): boolean {
    return this.isInitialized && this.browser !== null;
  }

  /**
   * Close the browser
   */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.isInitialized = false;
      this.extensionId = null;
      console.error('[BrowserDetector] Browser closed');
    }
  }
}

// Singleton instance
let detectorInstance: BrowserDetector | null = null;

export function getDetector(): BrowserDetector {
  if (!detectorInstance) {
    detectorInstance = new BrowserDetector();
  }
  return detectorInstance;
}

export async function closeDetector(): Promise<void> {
  if (detectorInstance) {
    await detectorInstance.close();
    detectorInstance = null;
  }
}
