import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';

export const BROWSER_OPEN_URL_TOOL: NormalizedComputerTool = {
  name: 'browser_open_url',
  source: 'local_fs',
  title: 'Open & Fetch Public URL',
  description:
    'Safely fetch a public HTTP/HTTPS web page with SSRF protection (blocks localhost, private IPs, and non-HTTP schemes), follow bounded redirects, extract clean readable text and title, and report exact HTTP/network errors.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['url'],
    properties: {
      url: { type: 'string', minLength: 1, description: 'Public http:// or https:// URL to fetch.' },
      timeoutMs: { type: 'number', minimum: 1000, maximum: 20000, description: 'Request timeout in ms (1000–20000, default 10000).' },
      maxChars: { type: 'number', minimum: 500, maximum: 20000, description: 'Maximum extracted text characters (500–20000, default 8000).' },
      followRedirects: { type: 'boolean', description: 'Follow public HTTP redirects up to 5 hops (default true).' },
    },
  },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

export const BROWSER_WEB_SEARCH_TOOL: NormalizedComputerTool = {
  name: 'browser_web_search',
  source: 'local_fs',
  title: 'Live Web Search & Source Retrieval',
  description:
    'Search the web via Bing and retrieve page text for top results where available. Clearly separates search snippets from retrieved page text and preserves source URLs.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, description: 'Non-empty search query.' },
      maxResults: { type: 'number', minimum: 1, maximum: 8, description: 'Maximum results to return (1–8, default 8).' },
    },
  },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

export const BROWSER_SESSION_STATUS_TOOL: NormalizedComputerTool = {
  name: 'browser_session_status',
  source: 'local_fs',
  title: 'Chrome Session Status',
  description: 'Inspect the persistent NEXUS Chrome session (CDP connection, profile dir, open tabs, and any active login/CAPTCHA/MFA handoff).',
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

export const BROWSER_TABS_TOOL: NormalizedComputerTool = {
  name: 'browser_tabs',
  source: 'local_fs',
  title: 'List Chrome Tabs',
  description: 'List open tabs in the persistent NEXUS Chrome session with targetId, title, URL, and task ownership.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

export const BROWSER_NAVIGATE_TOOL: NormalizedComputerTool = {
  name: 'browser_navigate',
  source: 'local_fs',
  title: 'Navigate Persistent Chrome Tab',
  description: 'Open or focus a URL in the persistent NEXUS Chrome session (preserving cookies/logins) and check for login/MFA/CAPTCHA barriers.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['url'],
    properties: {
      url: { type: 'string', minLength: 1, description: 'http:// or https:// URL to open.' },
    },
  },
  requiredPermission: 'computer.windows',
  mutating: true,
  sensitive: false,
};

export const BROWSER_READ_DOM_TOOL: NormalizedComputerTool = {
  name: 'browser_read_dom',
  source: 'local_fs',
  title: 'Read Chrome Tab DOM Text',
  description: 'Read rendered text from the active task tab (or targetId/CSS selector) in the persistent NEXUS Chrome session.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      targetId: { type: 'string', description: 'Optional CDP targetId.' },
      selector: { type: 'string', description: 'Optional CSS selector to read.' },
      maxChars: { type: 'number', minimum: 200, maximum: 20000, description: 'Max text length (default 6000).' },
    },
  },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

export const BROWSER_CLICK_SELECTOR_TOOL: NormalizedComputerTool = {
  name: 'browser_click_selector',
  source: 'local_fs',
  title: 'Click Element in Chrome Tab',
  description: 'Click a DOM element matching a CSS selector inside the persistent NEXUS Chrome tab via CDP.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['selector'],
    properties: {
      targetId: { type: 'string', description: 'Optional CDP targetId.' },
      selector: { type: 'string', minLength: 1, description: 'CSS selector to click.' },
    },
  },
  requiredPermission: 'computer.mouse',
  mutating: true,
  sensitive: false,
};

export const BROWSER_TYPE_SELECTOR_TOOL: NormalizedComputerTool = {
  name: 'browser_type_selector',
  source: 'local_fs',
  title: 'Type into Chrome Tab Input',
  description: 'Type text into an input/textarea/editable element matching a CSS selector in the persistent NEXUS Chrome tab.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['selector', 'text'],
    properties: {
      targetId: { type: 'string', description: 'Optional CDP targetId.' },
      selector: { type: 'string', minLength: 1, description: 'CSS selector.' },
      text: { type: 'string', description: 'Text to enter.' },
      clear: { type: 'boolean', description: 'Clear existing value first (default true).' },
    },
  },
  requiredPermission: 'computer.keyboard',
  mutating: true,
  sensitive: false,
};

export const BROWSER_WAIT_FOR_TOOL: NormalizedComputerTool = {
  name: 'browser_wait_for',
  source: 'local_fs',
  title: 'Wait for Chrome Selector',
  description: 'Wait until a CSS selector appears in the persistent NEXUS Chrome tab.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['selector'],
    properties: {
      targetId: { type: 'string', description: 'Optional CDP targetId.' },
      selector: { type: 'string', minLength: 1, description: 'CSS selector to wait for.' },
      timeoutMs: { type: 'number', minimum: 500, maximum: 30000, description: 'Timeout in ms (default 10000).' },
    },
  },
  requiredPermission: 'computer.observe',
  mutating: false,
  sensitive: false,
};

export const BROWSER_CLOSE_TAB_TOOL: NormalizedComputerTool = {
  name: 'browser_close_tab',
  source: 'local_fs',
  title: 'Close Chrome Tab',
  description: 'Close a tab in the persistent NEXUS Chrome session by targetId.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      targetId: { type: 'string', description: 'CDP targetId to close.' },
    },
  },
  requiredPermission: 'computer.windows',
  mutating: true,
  sensitive: false,
};

export const BROWSER_TOOLS: NormalizedComputerTool[] = [
  BROWSER_OPEN_URL_TOOL,
  BROWSER_WEB_SEARCH_TOOL,
  BROWSER_SESSION_STATUS_TOOL,
  BROWSER_TABS_TOOL,
  BROWSER_NAVIGATE_TOOL,
  BROWSER_READ_DOM_TOOL,
  BROWSER_CLICK_SELECTOR_TOOL,
  BROWSER_TYPE_SELECTOR_TOOL,
  BROWSER_WAIT_FOR_TOOL,
  BROWSER_CLOSE_TAB_TOOL,
];
