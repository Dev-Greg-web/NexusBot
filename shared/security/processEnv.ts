const STRIPPED_ENV_KEYS = [
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'NEXUS_MASTER_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
];

export function buildSanitizedProcessEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_ENV_KEYS) delete env[key];
  if (extra) Object.assign(env, extra);
  return env;
}
