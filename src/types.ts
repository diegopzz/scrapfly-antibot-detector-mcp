/**
 * Type definitions for the Antibot-Detector MCP Server
 */

/** Detection result from a single detector */
export interface Detection {
  id: string;
  name: string;
  category: 'antibot' | 'captcha' | 'fingerprint';
  confidence: number;
  matches: DetectionMatch[];
}

/** Individual match evidence */
export interface DetectionMatch {
  method: 'cookies' | 'headers' | 'content' | 'dom' | 'window' | 'url' | 'js_hooks' | 'payload';
  pattern: string;
  value?: string;
  confidence: number;
}

/** Full detection result from the extension */
export interface DetectionResult {
  url: string;
  hostname: string;
  timestamp: number;
  detectionCount: number;
  confidence: number;
  detections: Detection[];
  fromCache?: boolean;
}

/** Extension JS API event detail */
export interface ScrapflyDetectionEvent {
  url: string;
  detections: ExtensionDetection[];
  detectionCount: number;
  timestamp: string;
  version: string;
}

/** Detection format from extension event */
export interface ExtensionDetection {
  detector: {
    id: string;
    name: string;
    category: string;
  };
  matches: Array<{
    method: string;
    pattern: string;
    value?: string;
    confidence: number;
  }>;
  confidence: number;
}

/** Storage format used by extension */
export interface ExtensionStorageData {
  url: string;
  hostname: string;
  favicon?: string;
  detectionResults: ExtensionDetection[];
  timestamp: number;
  expiry: number;
  confidence: number;
  detectionCount: number;
  fromStorage: boolean;
  cacheScope: string;
}

/** Options for detection */
export interface DetectionOptions {
  timeout?: number;
  waitForNavigation?: boolean;
}

/** MCP tool input for detect_antibot */
export interface DetectAntibotInput {
  url: string;
  timeout?: number;
}

/** MCP tool input for list_detectors */
export interface ListDetectorsInput {
  category?: 'antibot' | 'captcha' | 'fingerprint' | 'all';
}

/** Detector info from extension */
export interface DetectorInfo {
  id: string;
  name: string;
  category: string;
  description?: string;
}
