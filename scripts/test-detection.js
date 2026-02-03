/**
 * Test script to verify the BrowserDetector works correctly
 * This bypasses MCP and tests the detection directly
 */

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Import the compiled detector
const { BrowserDetector } = await import('../dist/browser/detector.js');

async function testDetection() {
  console.log('Testing Scrapfly Antibot-Detector...\n');
  
  const testUrl = process.argv[2] || 'https://www.cloudflare.com';
  
  console.log(`Test URL: ${testUrl}\n`);
  
  const detector = new BrowserDetector();
  
  try {
    console.log('Initializing browser with extension...');
    await detector.init();
    console.log('Browser initialized\n');
    
    console.log('Running detection (this may take 10-20 seconds)...');
    const startTime = Date.now();
    
    const result = await detector.detect(testUrl, { timeout: 30000 });
    
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`Detection completed in ${elapsed}s\n`);
    
    console.log('='.repeat(60));
    console.log('DETECTION RESULTS');
    console.log('='.repeat(60));
    console.log(`URL: ${result.url}`);
    console.log(`Hostname: ${result.hostname}`);
    console.log(`Detections: ${result.detectionCount}`);
    console.log(`Confidence: ${result.confidence}%`);
    console.log(`From Cache: ${result.fromCache || false}`);
    console.log('');
    
    if (result.detections.length === 0) {
      console.log('No anti-bot protection detected on this page.\n');
    } else {
      console.log('Detected Systems:');
      for (const detection of result.detections) {
        console.log(`\n  - ${detection.name} (${detection.category})`);
        console.log(`    Confidence: ${detection.confidence}%`);
        if (detection.matches.length > 0) {
          console.log('    Evidence:');
          for (const match of detection.matches.slice(0, 3)) {
            const value = match.value ? `: ${match.value.slice(0, 50)}...` : '';
            console.log(`      - [${match.method}] ${match.pattern}${value}`);
          }
          if (detection.matches.length > 3) {
            console.log(`      ... and ${detection.matches.length - 3} more`);
          }
        }
      }
      console.log('');
    }
    
    console.log('='.repeat(60));
    console.log('RAW JSON:');
    console.log('='.repeat(60));
    console.log(JSON.stringify(result, null, 2));
    
  } catch (error) {
    console.error('Error:', error.message);
    console.error(error.stack);
  } finally {
    console.log('\nClosing browser...');
    await detector.close();
    console.log('Done!');
  }
}

testDetection();
