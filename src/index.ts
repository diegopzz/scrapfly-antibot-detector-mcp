#!/usr/bin/env node
/**
 * Scrapfly Antibot-Detector MCP Server
 * 
 * An MCP server that uses the Scrapfly Antibot-Detector browser extension
 * to detect anti-bot systems on websites.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';

import { getDetector, closeDetector } from './browser/detector.js';
import type { DetectAntibotInput, DetectionResult } from './types.js';

// Tool definitions
const DETECT_ANTIBOT_TOOL: Tool = {
  name: 'detect_antibot',
  description: `Detect anti-bot protection systems on a website URL.

Uses the Scrapfly Antibot-Detector browser extension to analyze a webpage and identify:
- Anti-bot systems: Cloudflare, Akamai, DataDome, PerimeterX, Shape Security, Imperva, Kasada, AWS WAF
- CAPTCHA systems: reCAPTCHA, hCaptcha, FunCaptcha, GeeTest, Cloudflare Turnstile
- Fingerprinting techniques: Canvas, WebGL, Audio, Font, WebRTC, Navigator fingerprinting

Returns detection results with confidence scores and evidence of what triggered each detection.

Note: This tool launches a real browser window (minimized) to load the extension and navigate to the URL.`,
  inputSchema: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'The URL to analyze for anti-bot protection (must be a valid http/https URL)'
      },
      timeout: {
        type: 'number',
        description: 'Maximum time in milliseconds to wait for detection (default: 30000)',
        default: 30000
      }
    },
    required: ['url']
  }
};

const GET_STATUS_TOOL: Tool = {
  name: 'get_detector_status',
  description: 'Get the current status of the antibot detector browser instance.',
  inputSchema: {
    type: 'object',
    properties: {},
    required: []
  }
};

// All available tools
const ALL_TOOLS = [DETECT_ANTIBOT_TOOL, GET_STATUS_TOOL];

/**
 * Format detection result for display
 */
function formatDetectionResult(result: DetectionResult): string {
  const lines: string[] = [];

  lines.push(`## Anti-bot Detection Results for ${result.hostname}`);
  lines.push('');
  lines.push(`**URL:** ${result.url}`);
  lines.push(`**Timestamp:** ${new Date(result.timestamp).toISOString()}`);
  lines.push(`**Detections Found:** ${result.detectionCount}`);
  lines.push(`**Overall Confidence:** ${result.confidence}%`);
  lines.push('');

  if (result.detections.length === 0) {
    lines.push('**No anti-bot protection detected on this page.**');
    lines.push('');
    lines.push('This could mean:');
    lines.push('- The page has no anti-bot protection');
    lines.push('- The protection is not yet triggered');
    lines.push('- The protection uses methods not detected by this tool');
  } else {
    lines.push('### Detected Systems');
    lines.push('');

    // Group by category
    const byCategory: Record<string, typeof result.detections> = {};
    for (const detection of result.detections) {
      const cat = detection.category || 'other';
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push(detection);
    }

    const categoryLabels: Record<string, string> = {
      antibot: 'Anti-bot Systems',
      captcha: 'CAPTCHA Systems',
      fingerprint: 'Fingerprinting Techniques',
      other: 'Other'
    };

    for (const [category, detections] of Object.entries(byCategory)) {
      lines.push(`#### ${categoryLabels[category] || category}`);
      lines.push('');

      for (const detection of detections) {
        lines.push(`- **${detection.name}** (${detection.confidence}% confidence)`);
        
        if (detection.matches.length > 0) {
          for (const match of detection.matches.slice(0, 3)) {
            const value = match.value ? `: \`${match.value.slice(0, 50)}${match.value.length > 50 ? '...' : ''}\`` : '';
            lines.push(`  - ${match.method}${value}`);
          }
          if (detection.matches.length > 3) {
            lines.push(`  - ... and ${detection.matches.length - 3} more matches`);
          }
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Main server setup
 */
async function main() {
  const server = new Server(
    {
      name: 'scrapfly-antibot-detector',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Handle tool listing
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: ALL_TOOLS };
  });

  // Handle tool calls
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      switch (name) {
        case 'detect_antibot': {
          const input = (args ?? {}) as unknown as DetectAntibotInput;
          
          if (!input.url) {
            return {
              content: [{ type: 'text', text: 'Error: URL is required' }],
              isError: true
            };
          }

          // Validate URL
          let parsedUrl: URL;
          try {
            parsedUrl = new URL(input.url);
            if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
              throw new Error('URL must use http or https protocol');
            }
          } catch (e) {
            return {
              content: [{ type: 'text', text: `Error: Invalid URL - ${(e as Error).message}` }],
              isError: true
            };
          }

          const detector = getDetector();
          
          console.error(`[MCP] Detecting anti-bot on: ${input.url}`);
          
          const result = await detector.detect(input.url, {
            timeout: input.timeout || 30000
          });

          const formattedResult = formatDetectionResult(result);

          return {
            content: [
              { type: 'text', text: formattedResult },
              { type: 'text', text: '\n\n---\n**Raw JSON:**\n```json\n' + JSON.stringify(result, null, 2) + '\n```' }
            ]
          };
        }

        case 'get_detector_status': {
          const detector = getDetector();
          const isReady = detector.isReady();

          return {
            content: [{
              type: 'text',
              text: isReady
                ? 'Browser detector is running and ready.'
                : 'Browser detector is not initialized. It will start automatically on first detection.'
            }]
          };
        }

        default:
          return {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true
          };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`[MCP] Error in ${name}:`, errorMessage);
      
      return {
        content: [{ type: 'text', text: `Error: ${errorMessage}` }],
        isError: true
      };
    }
  });

  // Cleanup on exit
  const cleanup = async () => {
    console.error('[MCP] Shutting down...');
    await closeDetector();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  // Start server
  const transport = new StdioServerTransport();
  await server.connect(transport);
  
  console.error('[MCP] Scrapfly Antibot-Detector MCP Server started');
  console.error('[MCP] Waiting for tool calls...');
}

main().catch((error) => {
  console.error('[MCP] Fatal error:', error);
  process.exit(1);
});
