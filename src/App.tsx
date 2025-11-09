import React, { useState, useMemo } from 'react';
import {
  FileCode, CheckCircle, AlertTriangle, Sparkles, Shield, Eye, Globe,
  Zap, Code2, Settings, RefreshCw, TrendingUp,
  Download, X, FolderUp, ChevronsRight, GitCommit,
  FileType
} from 'lucide-react';

// --- (New) Diff Viewer Component ---
// A simple component to show a before/after diff.
// In a real app, you'd use a library like 'react-diff-viewer'.
const SimpleDiffViewer: React.FC<{ oldCode: string; newCode: string }> = ({ oldCode, newCode }: { oldCode: string; newCode: string }) => (
  <div className="font-mono text-sm bg-black/30 rounded-lg p-4 mt-4">
    <pre className="text-red-400 whitespace-pre-wrap">
      - {oldCode.trim() || '[No Original Code]'}
    </pre>
    <pre className="text-green-400 whitespace-pre-wrap">
      + {newCode.trim() || '[No Suggested Fix]'}
    </pre>
  </div>
);

// Types
interface UploadedFile {
  name: string;
  path: string;
  type: string;
  content: string;
  size: number;
  originalFile?: File;
}

interface Issue {
  id: string;
  file: string;
  source?: string;
  category: string;
  severity: 'high' | 'medium' | 'low' | string;
  message: string;
  line: number;
  originalCode: string;
  fixedCode: string;
  explanation?: string;
  needsClarification?: boolean;
  clarificationQuestion?: string;
}

const CodeCopilot: React.FC = () => {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState<any>(null);
  const [apiKey, setApiKey] = useState('');
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'anthropic'>('gemini');
  const [activeTab, setActiveTab] = useState<'upload' | 'results' | 'clarifications' | 'verification'>('upload');
  const [severityFilter, setSeverityFilter] = useState<string[]>(['high', 'medium', 'low']);
  const [showRawIssues, setShowRawIssues] = useState(false);
  const [selectedFixes, setSelectedFixes] = useState<Set<string>>(new Set());
  const [modalIssue, setModalIssue] = useState<Issue | null>(null); // For the new diff preview modal
  const [showSettings, setShowSettings] = useState(false);
  const [designTokens, setDesignTokens] = useState<any>(null);
  const [clarifications, setClarifications] = useState<Array<{ issueId: string; file: string; issue: string; question: string }>>([]);
  const [clarificationAnswers, setClarificationAnswers] = useState<Record<string, string>>({});
  const [cache, setCache] = useState<Record<string, any>>({});
  const [beforeMetrics, setBeforeMetrics] = useState<any>(null);
  const [afterMetrics, setAfterMetrics] = useState<any>(null);
  const [verifying, setVerifying] = useState(false);
  const [fixedFiles, setFixedFiles] = useState<UploadedFile[]>([]);
  
  // --- (NEW) State to toggle static analysis ---
  const [useStaticAnalysis, setUseStaticAnalysis] = useState(true);

  // --- (New) Handle Folder Upload ---
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFiles = Array.from(e.target.files || []) as File[];
    const validFiles = uploadedFiles.filter((f: File) => /\.(html|jsx|tsx|css|js|ts)$/i.test(f.name));

    const fileContents: UploadedFile[] = await Promise.all(
      validFiles.map(async (file: File) => ({
        name: file.name,
        path: ((file as any).webkitRelativePath as string) || file.name,
        type: file.name.split('.').pop() || '',
        content: await file.text(),
        size: file.size,
        originalFile: file
      }))
    );
    setFiles(fileContents);
  };

  const handleDesignTokenUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = (e.target.files && e.target.files[0]) as File | undefined;
    if (file) {
      const content = await file.text();
      try {
        const tokens = JSON.parse(content);
        setDesignTokens(tokens);
        alert('Design tokens loaded successfully!');
      } catch (err) {
        alert('Invalid design tokens file. Please upload valid JSON.');
      }
    }
  };

  // Safety: Redact sensitive data
  const redactSensitiveData = (code: string): string => {
    let redacted: string = code;

    // API Keys and Tokens
    const apiKeyPatterns = [
      /(["'])(api[_-]?key|api[_-]?secret|app[_-]?secret|auth[_-]?token|access[_-]?token)[_-]?[\w\d]*\s*[=:]\s*["']([^"']+)["']/gi,
      /(["'])(sk|pk)_(test|live)_[\w\d]+["']/g,
      /AKIA[0-9A-Z]{16}/g,
      /sk-[a-zA-Z0-9]{32,}/g,
      /ghp_[a-zA-Z0-9]{36}/g,
      /[1-9][0-9]+-[0-9a-zA-Z]{40}/g,
      /AIza[0-9A-Za-z\-_]{35}/g,
      /key-[0-9a-zA-Z]{32}/g,
      /xox[baprs]-[0-9]{12}-[0-9]{12}-[0-9a-zA-Z]{24}/g,
      /AccessKey[ID]?:\s*["']?\w+["']?/gi
    ];
    // Database Connection Strings
    const dbPatterns = [
      /mongodb(?:\+srv)?:\/\/[^\s"']+/g,
      /postgresql:\/\/[^\s"']+/g,
      /mysql:\/\/[^\s"']+/g,
      /redis:\/\/[^\s"']+/g,
      /Connection[Ss]tring\s*[=:]\s*["'][^"']+["']/g
    ];
    // Authentication & Credentials
    const authPatterns = [
      /(password|passwd|pwd|secret|credentials?|auth)[\s]*[:=][\s]*["']([^"']+)["']/gi,
      /bearer\s+[a-zA-Z0-9\-._~+/]+=*/gi,
      /basic\s+[a-zA-Z0-9\-._~+/]+=*/gi,
      /authorization:\s*bearer\s+[a-zA-Z0-9\-._~+/]+=*/gi,
      /jwt[\s]*[:=][\s]*["']([^"']+)["']/gi
    ];
    // Personal Identifiable Information (PII)
    const piiPatterns = [
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
      /(\+?1)?[-.\s]?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,
      /\b\d{3}[-.]?\d{2}[-.]?\d{4}\b/g,
      /\b(?:\d[ -]*?){13,16}\b/g,
      /\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b/g,
      /\d{1,6}\s+(?:[A-Za-z0-9\.-\s]{,30}\s){1,3}(?:st|ST|street|STREET|ave|AVE|avenue|AVENUE|rd|RD|road|ROAD|blvd|BLVD|boulevard|BOULEVARD|drive|DRIVE|lane|LANE)\.?\s*(?:[A-Za-z]{2}\s*)?\d{5}(?:-\d{4})?\b/gi
    ];
    // Configuration and Environment Variables
    const configPatterns = [
      /config\s*[=:]\s*{[^}]*}/g,
      /env\s*[=:]\s*{[^}]*}/g,
      /process\.env\.[A-Z_]+/g
    ];

    const applyRedaction = (patterns: RegExp[], label: string) => {
      patterns.forEach(pattern => {
        redacted = redacted.replace(pattern, `[REDACTED_${label}]`);
      });
    };

    applyRedaction(apiKeyPatterns, 'API_KEY');
    applyRedaction(dbPatterns, 'CONNECTION_STRING');
    applyRedaction(authPatterns, 'AUTH_CREDENTIALS');
    applyRedaction(piiPatterns, 'PII');
    applyRedaction(configPatterns, 'CONFIG');

    redacted = redacted.replace(/(['"])[^'"]*?(secret|key|token|password|credential)[^'"]*?\1/gi, '"[REDACTED_POTENTIAL_SECRET]"');

    const redactionCount = code.length - redacted.length;
    if (redactionCount > 0) {
      console.warn(`Redacted ${redactionCount} potentially sensitive characters`);
    }

    return redacted;
  };

  const getCacheKey = (fileName: string, content: string) => {
    return `${fileName}_${content.length}_${content.substring(0, 100)}`;
  };

  // Model Router
  const selectModel = (fileSize: number, issueCount: number) => {
    if (fileSize > 50000 || issueCount > 20) {
      return 'gemini-1.5-pro';
    }
    return 'gemini-1.5-flash';
  };

  // --- HELPER 1: Universal AI Prompt ---
 const getSystemPrompt = (fileName: string, redactedCode: string, fileType: string) => {
    const fileExtension = fileName.split('.').pop()?.toLowerCase();
    
    return `You are a senior frontend engineer conducting a comprehensive code audit. Analyze this ${fileName} (${fileType}) file meticulously.

CRITICAL INSTRUCTIONS:
1. Examine EVERY line of code carefully
2. Return ONLY valid JSON (no markdown, no explanations outside JSON)
3. Find ALL issues across these categories: syntax, best-practice, performance, security, accessibility, seo, i18n, design-system, error-handling, memory-leak, structural
4. For each issue, provide the EXACT line number and EXACT code snippet

REQUIRED JSON FORMAT:
{
  "issues": [
    {
      "message": "Clear, actionable description of the issue",
      "severity": "high"|"medium"|"low",
      "category": "one of the categories above",
      "line": <actual line number>,
      "originalCode": "exact problematic code from that line",
      "fixedCode": "corrected version of that exact code",
      "explanation": "Why this is an issue and why the fix works",
      "needsClarification": true|false,
      "clarificationQuestion": "optional question if context needed"
    }
  ]
}

FOCUS AREAS BY FILE TYPE:
${fileExtension === 'jsx' || fileExtension === 'tsx' ? `
- React-specific issues (missing keys, improper hooks usage, state mutations)
- Component architecture (too large, missing PropTypes/types)
- Event handler memory leaks
- Accessibility (ARIA labels, semantic HTML, keyboard navigation)
- Performance (unnecessary re-renders, missing memo/callback)
` : ''}
${fileExtension === 'html' ? `
- Semantic HTML usage
- Meta tags for SEO
- Accessibility (alt text, ARIA, labels, landmarks)
- Security (rel attributes, CSP)
` : ''}
${fileExtension === 'css' ? `
- Performance (@import, specificity)
- Maintainability (magic numbers, !important)
- Accessibility (contrast, font sizes)
- Modern alternatives (flexbox/grid over floats)
` : ''}
${fileExtension === 'js' || fileExtension === 'ts' ? `
- Security vulnerabilities (XSS, eval, innerHTML)
- Modern syntax (const/let over var, arrow functions)
- Error handling (try-catch, promise rejections)
- Memory leaks (event listeners, intervals)
` : ''}

CODE TO ANALYZE:
\`\`\`${fileExtension}
${redactedCode}
\`\`\`

Remember: Return ONLY the JSON object. Be thorough - check every line.`
  };

  // --- HELPER 2: Universal Response Parser ---
  const parseAIResponse = (text: string): any[] => {
    const jsonMatch = text.match(/\{[\s\S]*\}/); // Find the JSON block
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        return parsed.issues || [];
      } catch (e) {
        console.error('Failed to parse AI JSON response:', e, 'Response was:', text);
        return [];
      }
    }
    console.error('No JSON block found in AI response:', text);
    return [];
  };

  // --- HELPER 3: Gemini-Specific API Call ---
  const callGeminiAPI = async (redactedCode: string, fileName: string): Promise<any[]> => {
    const model = selectModel(redactedCode.length, 10);
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [{ text: getSystemPrompt(fileName, redactedCode, fileName.split('.').pop() || '') }]
        }],
        generationConfig: { 
          temperature: 0.2, 
          maxOutputTokens: 4000,
          responseMimeType: "application/json" 
        }
      })
    });
    if (!response.ok) throw new Error(`Gemini API Error: ${response.statusText}`);
    const data = await response.json();
    if (data.candidates?.[0]?.content?.parts?.[0]?.text) {
      return parseAIResponse(data.candidates[0].content.parts[0].text);
    }
    return [];
  };

  // --- HELPER 4: OpenAI-Specific API Call ---
  const callOpenAIAPI = async (redactedCode: string, fileName: string): Promise<any[]> => {
    const model = 'gpt-4o-mini'; 
    const apiUrl = `https://api.openai.com/v1/chat/completions`;
    
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}` 
      },
      body: JSON.stringify({
        model: model,
        messages: [
          { role: 'system', content: getSystemPrompt(fileName, redactedCode, fileName.split('.').pop() || '') }
        ],
        temperature: 0.2,
        max_tokens: 4000,
        response_format: { type: "json_object" } 
      })
    });
    if (!response.ok) throw new Error(`OpenAI API Error: ${response.statusText}`);
    const data = await response.json();
    if (data.choices?.[0]?.message?.content) {
      return parseAIResponse(data.choices[0].message.content);
    }
    return [];
  };

  // --- HELPER 5: Anthropic-Specific API Call ---
  const callAnthropicAPI = async (redactedCode: string, fileName: string): Promise<any[]> => {
    const model = 'claude-3-haiku-20240307';
    const apiUrl = `https://api.anthropic.com/v1/messages`;

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey, 
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: model,
        messages: [
          { role: 'user', content: getSystemPrompt(fileName, redactedCode,fileName.split('.').pop() || '') }
        ],
        temperature: 0.2,
        max_tokens: 4000
      })
    });
    if (!response.ok) throw new Error(`Anthropic API Error: ${response.statusText}`);
    const data = await response.json();
    if (data.content?.[0]?.text) {
      return parseAIResponse(data.content[0].text);
    }
    return [];
  };


  // --- The Main AI Function (ROUTER) ---
  const analyzeCodeWithAI = async (code: string, fileName: string): Promise<any[] | null> => {
    if (!apiKey) {
      console.error('No API key provided');
      return null;
    }

    const sensitiveFilePatterns = [
      /\.env$/i, /\.config$/i, /secret/i, /password/i, /credential/i,
      /\.pem$/i, /\.key$/i, /\.cert$/i, /\.p12$/i, /\.pfx$/i,
    ];
    if (sensitiveFilePatterns.some(pattern => pattern.test(fileName))) {
      console.error(`Skipping analysis of potentially sensitive file: ${fileName}`);
      return null;
    }

    const cacheKey = getCacheKey(fileName, code);
    if (cache[cacheKey]) {
      console.log('Cache hit for', fileName);
      return cache[cacheKey];
    }

    const redactedCode = redactSensitiveData(code);
    
    const redactionRatio = (code.length - redactedCode.length) / code.length;
    if (redactionRatio > 0.3) {
      console.warn(`File ${fileName} contains too much sensitive data (${(redactionRatio * 100).toFixed(1)}% redacted). Skipping analysis.`);
      return null;
    }

    console.log(`Analyzing file: ${fileName} with provider: ${provider}`);

    try {
      let issues: any[] = [];
      
      switch (provider) {
        case 'gemini':
          issues = await callGeminiAPI(redactedCode, fileName);
          break;
        case 'openai':
          issues = await callOpenAIAPI(redactedCode, fileName);
          break;
        case 'anthropic':
          issues = await callAnthropicAPI(redactedCode, fileName);
          break;
        default:
          console.error('Unknown provider:', provider);
          return null;
      }
      
      setCache((prev: Record<string, any>) => ({ ...prev, [cacheKey]: issues }));
      return issues;

    } catch (error) {
      console.error(`AI analysis failed for provider ${provider}:`, error);
      alert(`AI analysis failed for ${provider}. Check the console for details and ensure your API key is correct.`);
    }
    return null;
  };

  // --- Static Analysis Function ---
  const analyzeCodeStatically = (file: UploadedFile): Issue[] => {
    console.log(`Starting static analysis for ${file.path}`);
    const issues = [];
    const lines = file.content.split('\n');
    const fileContent = file.content;
    const fileExt = file.type.toLowerCase();

    const addIssue = (severity: string, category: string, message: string, line: number, originalCode: string, 
                      fixedCode: string, explanation: string, needsClarification: boolean = false, 
                      clarificationQuestion: string = '') => {
      issues.push({
        id: 'static-' + line + '-' + Math.random().toString(36).slice(2, 9),
        severity, category, message, line,
        originalCode: originalCode.trim(),
        fixedCode: fixedCode.trim(),
        explanation, needsClarification, clarificationQuestion,
        file: file.path,
        source: 'static'
      } as Issue);
    };

    if (['js', 'jsx', 'ts', 'tsx'].includes(fileExt)) {
      if (fileContent.length > 500 && /export\s+(?:default\s+)?(?:function|class|const)\s+\w+/.test(fileContent)) {
        addIssue('medium', 'best-practice', 'Large component file detected', 1,
          '// File size: ' + fileContent.length + ' lines',
          '// Consider splitting this component into smaller, reusable components',
          'Large components are harder to maintain and test. Consider breaking it down into smaller, focused components.',
          true, 'How would you like to split this component?'
        );
      }
      if ((fileExt === 'jsx' || fileExt === 'tsx') && 
          /class\s+\w+\s+extends\s+(?:React\.)?Component/.test(fileContent) &&
          !/(componentDidCatch|getDerivedStateFromError)/.test(fileContent)) {
        addIssue('high', 'error-handling', 'Missing Error Boundary', 1,
          '// Component without error handling',
          `class ErrorBoundary extends React.Component { ... }`,
          'Error boundaries prevent the entire app from crashing when a component fails'
        );
      }
    }

    lines.forEach((line, index) => {
      const lineNumber = index + 1;

      if (['html', 'jsx', 'tsx'].includes(fileExt)) {
        if (/<img[^>]*>/gi.test(line) && !/alt=["'](?!["'])[^"']*/i.test(line)) {
          addIssue('high', 'accessibility', 'Image missing alt text', lineNumber,
            line.trim(), line.trim().replace('>', ' alt="Describe this image">'),
            'Required by WCAG 2.2 AA for screen readers', true, 'What does this image show?'
          );
        }
        if (/target=["']_blank["']/gi.test(line) && !/rel=["']/gi.test(line)) {
          addIssue('high', 'security', 'target="_blank" without rel="noopener"', lineNumber,
            line.trim(), line.trim().replace('target="_blank"', 'target="_blank" rel="noopener noreferrer"'),
            'Prevents tabnabbing attacks'
          );
        }
        if (/<input[^>]*>/gi.test(line) && !/id=["'][^"']+["']/i.test(line)) {
          addIssue('high', 'accessibility', 'Input field missing associated label', lineNumber,
            line.trim(), `<label for="input-id">Label text</label>\n${line.trim().replace('>', ' id="input-id">')}`,
            'Form inputs must have associated labels for screen readers', true, 'What should the label for this input be?'
          );
        }
        if (/color:\s*#([0-9A-F]{3}){1,2}/i.test(line) && /background(-color)?:\s*#([0-9A-F]{3]{1,2})/i.test(line)) {
          addIssue('medium', 'accessibility', 'Potential color contrast issue', lineNumber,
            line.trim(), '/* Check contrast ratio using WCAG tools */',
            'Text colors must maintain sufficient contrast with background colors', true, 'Have you verified the color contrast ratio?'
          );
        }
        if (fileExt === 'html' && /<head/.test(line)) {
          const metaTags = ['description', 'viewport', 'og:title', 'og:description']
            .filter(tag => !new RegExp(`<meta[^>]*${tag}[^>]*>`, 'i').test(fileContent));
          if (metaTags.length > 0) {
            addIssue('medium', 'seo', `Missing important meta tags: ${metaTags.join(', ')}`, lineNumber,
              line.trim(), `<head>\n  <meta name="description" content="Your description">\n  ...`,
              'Meta tags are crucial for SEO and social sharing', true, 'What content should be used for these meta tags?'
            );
          }
        }
        if (/<div[^>]*class=["'](?=.*(?:header|footer|nav|main|article))/.test(line)) {
          const semanticTag = line.match(/class=["'][^"']*(?:header|footer|nav|main|article)/i)?.[0].split(/[^a-z]+/).pop();
          if (semanticTag) {
            addIssue('low', 'best-practice', `Use semantic <${semanticTag}> tag instead of div`, lineNumber,
              line.trim(), line.trim().replace('div', semanticTag),
              'Semantic HTML improves accessibility and SEO'
            );
          }
        }
        if (/<img[^>]*src=["'][^"']+\.(jpg|png|gif)["']/i.test(line) && !/<img[^>]*loading=["']lazy["']/i.test(line)) {
          addIssue('low', 'performance', 'Consider adding lazy loading to images', lineNumber,
            line.trim(), line.trim().replace('<img', '<img loading="lazy"'),
            'Lazy loading improves initial page load performance'
          );
        }
        if (fileExt === 'html' && /<head[^>]*>/i.test(line) && !/<meta[^>]*description[^>]*>/i.test(fileContent)) {
          issues.push({
            id: 'static-' + lineNumber + '-' + Math.random().toString(36).slice(2, 9),
            category: 'seo', severity: 'medium', message: 'Missing meta description', line: lineNumber,
            originalCode: line.trim(), fixedCode: line.trim() + '\n  <meta name="description" content="Add your description here">',
            explanation: 'Meta description improves SEO and search result appearance',
            needsClarification: true, clarificationQuestion: 'What is the page description?',
            file: file.path, source: 'static'
          } as Issue);
        }
        if (/<div[^>]*class=["']header["'][^>]*>/i.test(line)) {
          issues.push({
            id: 'static-' + lineNumber + '-' + Math.random().toString(36).slice(2, 9),
            category: 'best-practice', severity: 'low', message: 'Consider using semantic <header> tag', line: lineNumber,
            originalCode: line.trim(), fixedCode: line.trim().replace('div', 'header'),
            explanation: 'Semantic HTML improves accessibility and code readability',
            file: file.path, source: 'static'
          } as Issue);
        }
      }

      if (fileExt === 'css') {
        if (/@import\s+url/.test(line)) {
          addIssue('high', 'performance', 'Avoid @import in CSS', lineNumber,
            line.trim(), '/* Use <link> tags in HTML instead */',
            '@import blocks parallel downloads and slows page load'
          );
        }
        if (/!important/i.test(line)) {
          addIssue('medium', 'performance', 'Avoid using !important', lineNumber,
            line.trim(), line.trim().replace('!important', ''),
            'Overuse of !important can lead to specificity wars and maintenance issues'
          );
        }
        if (/\s{4,}[.#][^{]+{/.test(line)) {
          addIssue('medium', 'performance', 'Deep selector nesting detected', lineNumber,
            line.trim(), '/* Consider flattening selectors */',
            'Deeply nested selectors increase specificity and reduce performance', true, 'How would you restructure these selectors?'
          );
        }
        if (/font-size:\s*\d+px/.test(line)) {
          addIssue('medium', 'accessibility', 'Use relative units for font-size', lineNumber,
            line.trim(), line.trim().replace(/(\d+)px/, 'rem'),
            'Use rem or em units for better accessibility and responsive design'
          );
        }
        if ((/rgb\(/i.test(line) || /rgba\(/i.test(line)) && !/var\(--/i.test(line)) {
          addIssue('low', 'best-practice', 'Consider using CSS variables for colors', lineNumber,
            line.trim(), `  --color-primary: ${line.trim()};\n  ${line.trim().replace(/rgb[a]?\([^)]+\)/, 'var(--color-primary)')}`,
            'CSS variables improve maintainability and theming capabilities'
          );
        }
        if (/display:\s*inline-block/.test(line)) {
          addIssue('low', 'best-practice', 'Consider using Flexbox or Grid', lineNumber,
            line.trim(), line.trim().replace('display: inline-block', 'display: flex'),
            'Modern layout methods like Flexbox offer better control and responsiveness'
          );
        }
        if (/z-index:\s*[0-9]{3,}/.test(line)) {
          addIssue('low', 'best-practice', 'High z-index value detected', lineNumber,
            line.trim(), line.trim().replace(/z-index:\s*([0-9]{3,})/, 'z-index: 10'),
            'Use smaller z-index values with a consistent system (e.g., increments of 10)'
          );
        }
      }

      if (['js', 'ts', 'jsx', 'tsx'].includes(fileExt)) {
        if (/eval\(/.test(line)) {
          addIssue('high', 'security', 'Avoid using eval()', lineNumber,
            line.trim(), '// Replace eval with safer alternatives like Function constructor or JSON.parse',
            'eval() can execute malicious code and is a security risk'
          );
        }
        if (/innerHTML\s*=/.test(line) && !/\.innerHTML\s*=\s*['"](?![^"']*<)[^"']*['"]/.test(line)) {
          addIssue('high', 'security', 'Unsafe innerHTML usage', lineNumber,
            line.trim(), line.trim().replace('innerHTML', 'textContent'),
            'Using innerHTML with user input can lead to XSS attacks. Use textContent or sanitize the HTML.'
          );
        }
        if ((fileExt === 'jsx' || fileExt === 'tsx') && 
            /useEffect\(\s*\(\s*\)\s*=>\s*{[^}]*addEventListener/.test(line) && 
            !/return\s*\(\s*\)\s*=>\s*{[^}]*removeEventListener/.test(fileContent)) {
          addIssue('high', 'memory-leak', 'Missing event listener cleanup in useEffect', lineNumber,
            line.trim(), `useEffect(() => { ...; return () => window.removeEventListener(...); }, []);`,
            'Event listeners must be cleaned up in useEffect to prevent memory leaks'
          );
        }
        if (/\.forEach\(.*=>\s*{/.test(line) && /return/.test(line)) {
          addIssue('medium', 'performance', 'Consider using .map() instead of .forEach()', lineNumber,
            line.trim(), line.trim().replace('forEach', 'map'),
            'Use .map() when creating a new array from existing array'
          );
        }
        if ((fileExt === 'jsx' || fileExt === 'tsx') && /useState\(\{\}|useState\(\[\]\)/.test(line)) {
          addIssue('medium', 'performance', 'Consider useMemo for object/array state initialization', lineNumber,
            line.trim(), line.trim().replace('useState({})', 'useState(() => ({}))'),
            'Initialize complex state with a function to avoid recreating objects/arrays on every render'
          );
        }
        if ((fileExt === 'jsx' || fileExt === 'tsx') && /<button[^>]*>(?![^<]*aria-label)[^<]*<\/button>/.test(line)) {
          addIssue('medium', 'accessibility', 'Button missing aria-label', lineNumber,
            line.trim(), line.trim().replace('<button', '<button aria-label="Describe action"'),
            'Buttons without text content need aria-label for screen readers', true, 'What action does this button perform?'
          );
        }
        if (/console\.(log|debug|info)\(/.test(line)) {
          addIssue('low', 'best-practice', 'Remove console statements in production', lineNumber,
            line.trim(), '// ' + line.trim(),
            'Console statements should be removed in production code'
          );
        }
        if (/var\s+\w+/.test(line)) {
          addIssue('low', 'best-practice', 'Use const/let instead of var', lineNumber,
            line.trim(), line.trim().replace('var', 'const'),
            'var has function scope and can lead to unexpected behavior. Prefer const or let.'
          );
        }
        if (/function\s+\w+\s*\([^)]*\)\s*{/.test(line) && !(/export\s+default\s+function/.test(line))) {
          addIssue('low', 'best-practice', 'Consider using arrow function syntax', lineNumber,
            line.trim(), line.trim().replace(/function\s+(\w+)\s*\((.*?)\)\s*{/, 'const $1 = ($2) => {'),
            'Arrow functions provide more consistent this binding and shorter syntax'
          );
        }
      }

      if (file.type === 'html' && !/<h1/i.test(file.content) && lineNumber === 1) {
        issues.push({
          id: 'static-h1-' + Math.random().toString(36).slice(2, 9),
          category: 'seo', severity: 'medium', message: 'Page missing <h1> tag', line: 1,
          originalCode: '<body>', fixedCode: '<body>\n  <h1>Page Title</h1>',
          explanation: 'Every page should have one H1 for SEO.',
          file: file.path, source: 'static'
        } as Issue);
      }
    });

    const idMatches = file.content.matchAll(/id=["']([^"']+)["']/g);
    const ids = Array.from(idMatches).map(m => m[1]);
    const duplicateIds = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (duplicateIds.length > 0) {
      issues.push({
        id: 'static-dupids-' + Math.random().toString(36).slice(2, 9),
        category: 'structural', severity: 'high', message: `Duplicate ID: ${[...new Set(duplicateIds)].join(', ')}`, line: 1,
        originalCode: `File: ${file.name}`, fixedCode: `File: ${file.name} (manual fix required for duplicate IDs)`,
        explanation: 'Duplicate IDs break DOM queries. Fix must be manual.',
        file: file.path, source: 'static'
      } as Issue);
    }

    if (designTokens?.colors) {
      const colorMatches = file.content.matchAll(/#([0-9A-Fa-f]{3,6})\b/gi);
      for (const match of colorMatches) {
        const color = match[0].toLowerCase();
        if (!designTokens.colors.includes(color)) {
          issues.push({
            id: 'static-color-' + Math.random().toString(36).slice(2, 9),
            category: 'design-system', severity: 'medium', message: `Off-brand color: ${color}`, line: 1,
            originalCode: `color: ${color};`, fixedCode: `color: var(--primary); /* Check token */`,
            explanation: 'Use design tokens instead of hard-coded colors.',
            needsClarification: true, clarificationQuestion: 'Which component variant?',
            file: file.path, source: 'static'
          } as Issue);
        }
      }
    }

    console.log(`Static analysis complete for ${file.path}: found ${issues.length} issues`);
    try {
      console.debug('Static issues sample:', issues.slice(0, 10).map((i: any) => ({ id: i.id, severity: i.severity, category: i.category, message: i.message, line: i.line })));
    } catch (e) {
      // ignore
    }
    return issues as Issue[];
  };

  // --- Reusable Scan Function ---
  const generateUUID = () => {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  };

  const safeUUID = () => {
    try {
      if (typeof crypto !== 'undefined' && (crypto as any).randomUUID) return (crypto as any).randomUUID();
    } catch (e) {
      // ignore
    }
    return generateUUID();
  };

  const runScan = async (filesToScan: UploadedFile[]) => {
    const allIssues: Issue[] = [];
    const clarificationItems: Array<{ issueId: string; file: string; issue: string; question: string }> = [];

    for (const file of filesToScan) {
      if (!file) continue;
      await new Promise(r => setTimeout(r, 200)); // Simulate async work

      // --- (MODIFIED) Only run static analysis if the toggle is on ---
      const staticIssues = useStaticAnalysis ? (analyzeCodeStatically(file) || []) : [];
      
      console.log(`File ${file.path} - static issues: ${staticIssues.length}`);
      let aiIssues: any[] = [];
      if (apiKey) {
        aiIssues = await analyzeCodeWithAI(file.content, file.path) || [];
        console.log(`File ${file.path} - ai issues: ${aiIssues.length}`);
      } else {
        console.log(`File ${file.path} - skipping AI analysis (no API key)`);
      }

      const fileIssues: Issue[] = [
        ...staticIssues.map(i => ({ ...i, file: file.path, source: 'static', id: i.id || safeUUID() } as Issue)),
        ...aiIssues.map(i => ({ ...i, file: file.path, source: 'ai', id: i.id || safeUUID() } as Issue))
      ];

      allIssues.push(...fileIssues);

      fileIssues.forEach((issue) => {
        if (issue.needsClarification) {
          clarificationItems.push({
            issueId: issue.id,
            file: file.path,
            issue: issue.message,
            question: issue.clarificationQuestion || ''
          });
        }
      });
    }

    const categoryCount = {
      structural: allIssues.filter(i => i.category === 'structural').length,
      accessibility: allIssues.filter(i => i.category === 'accessibility').length,
      seo: allIssues.filter(i => i.category === 'seo').length,
      security: allIssues.filter(i => i.category === 'security').length,
      performance: allIssues.filter(i => i.category === 'performance').length,
      i18n: allIssues.filter(i => i.category === 'i18n').length,
      'best-practice': allIssues.filter(i => i.category === 'best-practice').length,
      'design-system': allIssues.filter(i => i.category === 'design-system').length,
    };

    return {
      issues: allIssues,
      categoryCount,
      totalIssues: allIssues.length,
      filesScanned: filesToScan.length,
      highPriority: allIssues.filter(i => i.severity === 'high').length,
      clarifications: clarificationItems
    };
  };

  // --- Initial Scan ---
  const scanFiles = async () => {
    console.log('Starting scan with:', { 
      numberOfFiles: files.length,
      apiKeyPresent: Boolean(apiKey),
      useStaticAnalysis: useStaticAnalysis, // (NEW) Log toggle state
      filesContent: files.map(f => ({ name: f.name, size: f.size }))
    });
    setScanning(true);
    setResults(null);
    setBeforeMetrics(null);
    setAfterMetrics(null);
    setActiveTab('results');
    const scanResults = await runScan(files);

    setResults(scanResults);
    setBeforeMetrics(scanResults); 
    setClarifications(scanResults.clarifications || []);
    setScanning(false);
  };

  // --- "Apply Fixes" and "Prove It" Loop ---
  const applyFixes = async () => {
    setVerifying(true);
    await new Promise(r => setTimeout(r, 1500)); 

    const issuesToFix: Issue[] = results?.issues?.filter((issue: Issue) => selectedFixes.has(issue.id)) || [];

    const fileContentLinesMap = new Map<string, string[]>();
    for (const file of files) {
      fileContentLinesMap.set(file.path, file.content.split('\n'));
    }

    const sortedIssues = [...issuesToFix].sort((a, b) => (b.line || 0) - (a.line || 0));
    
    for (const issue of sortedIssues) {
      if (!issue.line || !issue.fixedCode || !issue.originalCode) continue;

      const fileLines = fileContentLinesMap.get(issue.file);
      if (fileLines) {
        const lineIndex = issue.line - 1;
        if (fileLines[lineIndex] && fileLines[lineIndex].trim() === issue.originalCode.trim()) {
          fileLines[lineIndex] = issue.fixedCode;
        } else {
          console.warn(`Could not apply fix for issue ${issue.id} in ${issue.file}. Line ${issue.line} content mismatch.`);
        }
      }
    }

    const newFixedFiles = files.map((file: UploadedFile) => {
      const fixedLines = fileContentLinesMap.get(file.path);
      if (fixedLines) {
        return { ...file, content: fixedLines.join('\n') };
      }
      return file;
    });

    setFixedFiles(newFixedFiles);

    const afterScanResults = await runScan(newFixedFiles);
    setAfterMetrics(afterScanResults); 

    setVerifying(false);
    setActiveTab('verification');
  };

  // --- Toggle Selection for a Fix ---
  const toggleFixSelection = (issueId: string) => {
    const s = new Set(selectedFixes);
    s.has(issueId) ? s.delete(issueId) : s.add(issueId);
    setSelectedFixes(s);
  };

  // --- (NEW) Function to download issues as JSON ---
  const downloadIssuesAsJSON = () => {
    if (!results || !results.issues) return;
    
    // Create a JSON string from the issues array
    const jsonString = JSON.stringify(results.issues, null, 2);
    // Create a blob to hold the JSON data
    const blob = new Blob([jsonString], { type: "application/json" });
    // Create a temporary URL for the blob
    const url = URL.createObjectURL(blob);
    // Create a temporary <a> element to trigger the download
    const a = document.createElement('a');
    a.href = url;
    a.download = 'code_copilot_issues.json'; // Set the file name
    a.click(); // Trigger the download
    // Clean up by revoking the temporary URL
    URL.revokeObjectURL(url);
  };

  const downloadFixedFiles = (): void => {
    fixedFiles.forEach((file: UploadedFile) => {
      const originalFile = files.find((f: UploadedFile) => f.path === file.path);
      if (originalFile && originalFile.content !== file.content) {
        const blob = new Blob([file.content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.path.replace(/\//g, '_'); 
        a.click();
      }
    });
  };

  const getSeverityColor = (severity: string): string => {
    switch (severity) {
      case 'high': return 'bg-red-500 animate-pulse';
      case 'medium': return 'bg-yellow-500';
      case 'low': return 'bg-blue-500';
      default: return 'bg-gray-500';
    }
  };

  const getCategoryIcon = (category: string) => {
    const icons: Record<string, any> = {
      structural: FileCode,
      syntax: Code2,
      'best-practice': Sparkles,
      performance: Zap,
      security: Shield,
      accessibility: Eye,
      seo: Globe,
      i18n: Globe,
      'design-system': Code2
    };
    return icons[category] || AlertTriangle;
  };

  // --- Memoized Statistics for Verification Tab ---
  const verificationStats = useMemo(() => {
    if (!beforeMetrics || !afterMetrics) return null;

    const getScore = (count: number) => 100 - (count * 5); // Simple scoring
    const beforeAccessibility = beforeMetrics.categoryCount.accessibility || 0;
    const afterAccessibility = afterMetrics.categoryCount.accessibility || 0;
    
    const beforeSecurity = beforeMetrics.categoryCount.security || 0;
    const afterSecurity = afterMetrics.categoryCount.security || 0;
    
    const beforeSeo = beforeMetrics.categoryCount.seo || 0;
    const afterSeo = afterMetrics.categoryCount.seo || 0;

    return {
      accessibility: {
        before: getScore(beforeAccessibility),
        after: getScore(afterAccessibility),
        improvement: (beforeAccessibility - afterAccessibility) / (beforeAccessibility || 1) * 100
      },
      security: {
        before: getScore(beforeSecurity),
        after: getScore(afterSecurity),
        improvement: (beforeSecurity - afterSecurity) / (beforeSecurity || 1) * 100
      },
      seo: {
        before: getScore(beforeSeo),
        after: getScore(afterSeo),
        improvement: (beforeSeo - afterSeo) / (beforeSeo || 1) * 100
      },
      issuesFixed: selectedFixes.size,
      totalBefore: beforeMetrics.totalIssues,
      totalAfter: afterMetrics.totalIssues,
    };
  }, [beforeMetrics, afterMetrics, selectedFixes]);

  return (
    <div className="min-h-screen bg-black text-white">
      {/* --- Issue Detail Modal with Diff --- */}
      {modalIssue && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-6" onClick={() => setModalIssue(null)}>
          <div className="bg-white/10 backdrop-blur-xl border border-white/20 rounded-3xl max-w-3xl w-full p-8" onClick={(e: any) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-2xl font-bold">Issue Details</h2>
              <button onClick={() => setModalIssue(null)} className="text-gray-400 hover:text-white"><X /></button>
            </div>
            <div className="mb-4">
              <p className="text-sm text-gray-400 mb-2">File: {modalIssue.file} (Line {modalIssue.line})</p>
              <h3 className="font-semibold text-lg">{modalIssue.message}</h3>
              <p className="text-gray-300 mt-1">{modalIssue.explanation}</p>
            </div>
            
            <h4 className="text-lg font-semibold mb-2">Suggested Fix</h4>
            <SimpleDiffViewer oldCode={modalIssue.originalCode} newCode={modalIssue.fixedCode} />
            
            <div className="flex justify-end gap-4 mt-8">
              <button onClick={() => setModalIssue(null)} className="bg-white/20 hover:bg-white/30 px-6 py-2 rounded-xl font-medium">
                Close
              </button>
              <button onClick={() => {
                toggleFixSelection(modalIssue.id);
                setModalIssue(null);
              }} className="bg-gradient-to-r from-blue-500 to-purple-500 px-6 py-2 rounded-xl font-bold">
                {selectedFixes.has(modalIssue.id) ? 'Deselect Fix' : 'Select Fix'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hero */}
      <div className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-blue-600/20 via-purple-600/20 to-pink-600/20" />
        <div className="relative max-w-7xl mx-auto px-6 py-20">
          <div className="text-center mb-12">
            <h1 className="text-6xl md:text-7xl font-bold mb-6 bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
              Code Copilot Pro
            </h1>
            <p className="text-xl text-gray-400 max-w-2xl mx-auto">
              AI + Static Analysis • Fix Real Bugs • Folder-Wide Scans
            </p>
          </div>

          {/* Settings & Tokens */}
          <div className="flex justify-center gap-4 mb-8">
            <button onClick={() => setShowSettings(!showSettings)} className="flex items-center gap-2 bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl px-6 py-3 hover:bg-white/10 transition">
              <Settings className="w-5 h-5" />
              <span>
                {apiKey ? `${provider === 'gemini' ? 'Google Gemini' : provider === 'openai' ? 'OpenAI' : 'Anthropic'} Connected` : 'Configure AI Provider'}
              </span>
            </button>
            <label className="flex items-center gap-2 bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl px-6 py-3 hover:bg-white/10 transition cursor-pointer">
              <Code2 className="w-5 h-5" />
              <span>{designTokens ? 'Tokens Loaded' : 'Upload Tokens'}</span>
              <input type="file" accept=".json" onChange={handleDesignTokenUpload} className="hidden" />
            </label>
          </div>

          {/* --- (MODIFIED) Settings UI with Provider Dropdown and Static Toggle --- */}
          {showSettings && (
            <div className="max-w-md mx-auto bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl p-6 mb-8">
              
              {/* Provider selection dropdown */}
              <label className="block text-xs text-gray-400 mb-2">Select AI Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as any)}
                className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl placeholder-gray-500 focus:outline-none focus:border-blue-400 mb-4"
                style={{ color: '#ffffff', backgroundColor: 'rgba(255,255,255,0.04)' }}
              >
                <option value="gemini" className="bg-transparent text-black">Google Gemini</option>
                <option value="openai" className="bg-transparent text-black">OpenAI (GPT-4o, etc)</option>
                <option value="anthropic" className="bg-transparent text-black">Anthropic (Claude 3)</option>
              </select>
              
              {/* API Key input */}
              <label className="block text-xs text-gray-400 mb-2">API Key</label>
              <input
                type="password"
                placeholder="Enter your API Key"
                value={apiKey}
                onChange={(e: any) => setApiKey(e.target.value)}
                className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl placeholder-gray-500 focus:outline-none focus:border-blue-400"
              />
              <p className="text-xs text-gray-400 mt-2">
                Ensure this key has the correct permissions for the selected provider.
              </p>

              {/* --- (NEW) Static Analysis Toggle --- */}
              <div className="flex items-center justify-between mt-6 border-t border-white/10 pt-4">
                <label htmlFor="static-toggle" className="text-sm text-gray-300">Enable Fast Static Analysis</label>
                <input
                  id="static-toggle"
                  type="checkbox"
                  checked={useStaticAnalysis}
                  onChange={(e) => setUseStaticAnalysis(e.target.checked)}
                  className="w-5 h-5 rounded text-blue-500 focus:ring-0"
                />
              </div>
              <p className="text-xs text-gray-400 mt-1">
                {useStaticAnalysis 
                  ? "Recommended. Runs local checks + AI analysis." 
                  : "Disabled. Only AI provider analysis will run."
                }
              </p>
              {/* --- END OF NEW TOGGLE --- */}

            </div>
          )}

          {/* --- Upload Area --- */}
          <div className="max-w-4xl mx-auto">
            <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-3xl p-12 text-center">
              <FolderUp className="w-16 h-16 mx-auto mb-6 text-blue-400" />
              <h2 className="text-3xl font-bold mb-4">Drop your project folder here</h2>
              <p className="text-gray-400 mb-8">HTML • JSX • TSX • CSS • JS • TS</p>
              <label>
                <input
                    type="file"
                    multiple
                    onChange={handleFileUpload}
                    {...({ webkitdirectory: 'true', directory: 'true' } as any)}
                    className="hidden"
                />
                <div className="bg-gradient-to-r from-blue-500 to-purple-500 px-8 py-4 rounded-2xl font-semibold cursor-pointer hover:scale-105 transform transition inline-block shadow-lg floating-card">
                  Choose Folder
                </div>
              </label>
              {files.length > 0 && (
                <div className="mt-8 text-left max-h-48 overflow-y-auto bg-white/5 rounded-xl p-4">
                  <p className="text-sm text-gray-400 mb-2">{files.length} files found</p>
                  {files.slice(0, 10).map((f: UploadedFile, i: number) => (
                    <div key={i} className="flex items-center gap-3 py-2 px-2 rounded-md hover:bg-white/3 transition-all">
                      <div className="w-8 h-8 flex items-center justify-center rounded-md bg-white/5">
                        <FileCode className="w-4 h-4 text-green-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm truncate font-medium" title={f.path}>{f.path}</div>
                        <div className="text-xs text-gray-500">{(f.size / 1024).toFixed(1)} KB</div>
                      </div>
                    </div>
                  ))}
                  {files.length > 10 && <p className="text-sm text-gray-400 mt-2">...and {files.length - 10} more files.</p>}
                </div>
              )}
            </div>

            <div className="mt-8 text-center">
              <button
                onClick={scanFiles}
                disabled={files.length === 0 || scanning}
                className="bg-gradient-to-r from-blue-500 to-purple-500 px-12 py-5 rounded-2xl font-bold text-lg hover:scale-105 transition disabled:opacity-50 flex items-center gap-3 mx-auto"
              >
                {scanning ? (
                  <>
                    <RefreshCw className="w-6 h-6 animate-spin" />
                    Scanning...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-6 h-6" />
                    Start Smart Scan
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
        {/* Scanning overlay */}
        {scanning && (
          <div className="scan-overlay">
            <div className="scan-box">
              <div className="pulse-dot" />
              <div>
                <div className="text-white font-semibold">Scanning files…</div>
                <div className="text-gray-300 text-xs">Analyzing code, running static checks and (optional) AI analysis</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Results */}
      {results && (
        <div className="max-w-7xl mx-auto px-6 py-12">
          <div className="flex gap-1 bg-white/5 rounded-2xl p-1 mb-8">
            {(['results', 'clarifications', 'verification'] as const).map((tab) => (
              <button key={tab} onClick={() => setActiveTab(tab)} className={`flex-1 py-3 rounded-xl font-medium transition ${activeTab === tab ? 'bg-white/10' : ''} disabled:opacity-30`}
                disabled={tab === 'verification' && !afterMetrics}
              >
                {tab === 'results' && 'Issues'}
                {tab === 'clarifications' && `Clarify (${clarifications.length})`}
                {tab === 'verification' && 'Results'}
              </button>
            ))}
          </div>

          {/* Issues Tab */}
          {activeTab === 'results' && (
            <div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
                <div className="accent-card rounded-2xl p-6">
                  <p className="text-4xl font-bold">{results.totalIssues}</p>
                  <p className="text-gray-400">Total Issues</p>
                </div>
                <div className="accent-card rounded-2xl p-6">
                  <div className="flex flex-col gap-1">
                    <p className="text-xl font-bold text-red-400">{results.issues.filter((i: Issue) => i.severity === 'high').length} High</p>
                    <p className="text-xl font-bold text-yellow-400">{results.issues.filter((i: Issue) => i.severity === 'medium').length} Medium</p>
                    <p className="text-xl font-bold text-blue-400">{results.issues.filter((i: Issue) => i.severity === 'low').length} Low</p>
                  </div>
                </div>
                <div className="accent-card rounded-2xl p-6">
                  <p className="text-4xl font-bold">{results.filesScanned}</p>
                  <p className="text-gray-400">Files Scanned</p>
                </div>
                <div className="accent-card rounded-2xl p-6">
                  <p className="text-4xl font-bold text-purple-400">{results.issues.filter((i: Issue) => i.source === 'ai').length}</p>
                  <p className="text-gray-400">AI Enhanced</p>
                </div>
              </div>
              
              {/* --- (MODIFIED) Filter bar with new Download JSON button --- */}
              <div className="flex flex-wrap gap-3 mb-6">
                <button 
                  onClick={() => setSeverityFilter(['high', 'medium', 'low'])}
                  className={`px-4 py-2 rounded-xl ${severityFilter.length === 3 ? 'bg-blue-500' : 'bg-white/10'}`}
                >
                  All
                </button>
                <button 
                  onClick={() => setSeverityFilter(['high'])}
                  className={`px-4 py-2 rounded-xl ${severityFilter.includes('high') && severityFilter.length === 1 ? 'bg-red-500' : 'bg-white/10'}`}
                >
                  High Risk
                </button>
                <button 
                  onClick={() => setSeverityFilter(['medium'])}
                  className={`px-4 py-2 rounded-xl ${severityFilter.includes('medium') && severityFilter.length === 1 ? 'bg-yellow-500' : 'bg-white/10'}`}
                >
                  Medium Risk
                </button>
                <button 
                  onClick={() => setSeverityFilter(['low'])}
                  className={`px-4 py-2 rounded-xl ${severityFilter.includes('low') && severityFilter.length === 1 ? 'bg-blue-500' : 'bg-white/10'}`}
                >
                  Suggestions
                </button>
                <button
                  onClick={() => setShowRawIssues(s => !s)}
                  className={`px-4 py-2 rounded-xl ${showRawIssues ? 'bg-white/20' : 'bg-white/10'}`}
                >
                  {showRawIssues ? 'Hide raw issues' : 'Show raw issues'}
                </button>
                {/* --- (NEW) Download JSON Button --- */}
                <button
                  onClick={downloadIssuesAsJSON}
                  className="px-4 py-2 rounded-xl bg-white/10 flex items-center gap-2 hover:bg-white/20 transition"
                >
                  <Download className="w-4 h-4" />
                  Download JSON
                </button>
              </div>

              {showRawIssues && (
                <div className="bg-white/5 rounded-xl p-4 mb-6 max-h-64 overflow-auto">
                  <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(results.issues, null, 2)}</pre>
                </div>
              )}

              <div className="flex justify-between items-center mb-6">
                <h2 className="text-2xl font-bold">Fix Suggestions</h2>
                <button onClick={applyFixes} disabled={selectedFixes.size === 0 || verifying} className="bg-green-500 px-6 py-3 rounded-xl font-bold flex items-center gap-2 disabled:opacity-50">
                  {verifying ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin" />
                      Applying...
                    </>
                  ) : (
                    <>
                      <GitCommit className="w-5 h-5" />
                      Apply {selectedFixes.size} Fixes
                    </>
                  )}
                </button>
              </div>

              {results.issues
                .filter((issue: Issue) => severityFilter.includes(issue.severity))
                .map((issue: Issue) => {
                const Icon = getCategoryIcon(issue.category);
                return (
                  <div key={issue.id} className={`accent-card rounded-2xl mb-4 border border-white/10 transition hover:border-white/30`}> 
                    <div className="flex items-start gap-4 p-6">
                      <input type="checkbox" checked={selectedFixes.has(issue.id)} onChange={() => toggleFixSelection(issue.id)} className="mt-1 h-5 w-5" />
                      <div className="flex-1 cursor-pointer" onClick={() => setModalIssue(issue)}>
                        <div className="flex items-center gap-3 mb-2">
                          <Icon className="w-5 h-5 text-blue-400" />
                          <span className="capitalize">{issue.category}</span>
                          <span className={`px-3 py-1 rounded-full text-xs ${getSeverityColor(issue.severity)} text-white flex items-center gap-1`}>
                            {issue.severity === 'high' && <AlertTriangle className="w-3 h-3" />}
                            {issue.severity === 'medium' && <TrendingUp className="w-3 h-3" />}
                            {issue.severity === 'low' && <Shield className="w-3 h-3" />}
                            Risk: {issue.severity}
                          </span>
                          {issue.source === 'ai' && (
                            <span title="AI Suggestion">
                              <Sparkles className="w-4 h-4 text-purple-400" />
                            </span>
                          )}
                        </div>
                        <h3 className="font-semibold">{issue.message}</h3>
                        <p className="text-gray-400 text-sm mt-1">{issue.file} (Line {issue.line})</p>
                      </div>
                      <button onClick={() => setModalIssue(issue)} className="text-gray-400 hover:text-white p-1">
                        <ChevronsRight />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Clarifications */}
          {activeTab === 'clarifications' && clarifications.length > 0 && (
            <div className="max-w-3xl mx-auto">
              <h2 className="text-2xl font-bold mb-8 text-center">Help AI Improve Fixes</h2>
              {clarifications.map((c: { issueId: string; file: string; issue: string; question: string }) => (
                <div key={c.issueId} className="accent-card rounded-2xl p-6 mb-4">
                  <p className="text-sm text-gray-400">File: {c.file}</p>
                  <p className="font-medium mt-2">{c.question}</p>
                  <div className="flex gap-3 mt-3">
                    <input
                      type="text"
                      placeholder="Your answer..."
                      value={clarificationAnswers[c.issueId] || ''}
                      onChange={(e: any) => setClarificationAnswers((prev: Record<string, string>) => ({ ...prev, [c.issueId]: e.target.value }))}
                      className="flex-1 px-4 py-3 bg-white/10 rounded-xl border border-white/20"
                    />
                    <button
                      onClick={() => {
                        if (clarificationAnswers[c.issueId]?.trim()) {
                          console.log('Sending clarification:', {
                            issueId: c.issueId,
                            answer: clarificationAnswers[c.issueId]
                          });
                          setClarificationAnswers((prev: Record<string, string>) => ({ 
                            ...prev, 
                            [c.issueId]: '' 
                          }));
                        }
                      }}
                      disabled={!clarificationAnswers[c.issueId]?.trim()}
                      className="px-6 py-3 bg-blue-500 hover:bg-blue-600 disabled:bg-blue-500/50 rounded-xl font-medium transition-colors"
                    >
                      Send
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Verification */}
          {activeTab === 'verification' && verificationStats && (
            <div className="max-w-4xl mx-auto text-center">
              <CheckCircle className="w-20 h-20 mx-auto text-green-400 mb-6" />
              <h2 className="text-4xl font-bold mb-4">Verification Complete!</h2>
              <p className="text-lg text-gray-400 mb-10">
                Applied {verificationStats.issuesFixed} fixes. Found {verificationStats.totalAfter} issues remaining (down from {verificationStats.totalBefore}).
              </p>
              
              <div className="grid md:grid-cols-3 gap-6 mt-12">
                <div className="accent-card rounded-3xl p-6">
                  <h3 className="text-xl font-bold mb-4">Accessibility</h3>
                  <p className="text-5xl font-bold text-green-400">{verificationStats.accessibility.after}</p>
                  <p className="text-gray-400">Score (from {verificationStats.accessibility.before})</p>
                </div>
                <div className="accent-card rounded-3xl p-6">
                  <h3 className="text-xl font-bold mb-4">Security</h3>
                  <p className="text-5xl font-bold text-green-400">{verificationStats.security.after}</p>
                  <p className="text-gray-400">Score (from {verificationStats.security.before})</p>
                </div>
                <div className="accent-card rounded-3xl p-6">
                  <h3 className="text-xl font-bold mb-4">SEO</h3>
                  <p className="text-5xl font-bold text-green-400">{verificationStats.seo.after}</p>
                  <p className="text-gray-400">Score (from {verificationStats.seo.before})</p>
                </div>
              </div>

              <div className="bg-gradient-to-br from-blue-600/20 to-purple-600/20 rounded-3xl p-8 mt-10">
                <h3 className="text-2xl font-bold mb-6">Summary</h3>
                <p className="text-xl mb-8"><strong>{verificationStats.issuesFixed}</strong> issues fixed automatically</p>
                <button onClick={downloadFixedFiles} className="w-full max-w-sm mx-auto bg-white/20 hover:bg-white/30 py-4 rounded-2xl font-bold flex items-center justify-center gap-3">
                  <Download className="w-5 h-5" />
                  Download Changed Files
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CodeCopilot;