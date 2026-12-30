/**
 * Centralized UI selectors and accessibility labels for Google NotebookLM.
 * Update only this file when Google changes NotebookLM DOM structure.
 */
export const NOTEBOOKLM_SELECTORS = {
  auth: {
    loginForm: 'input[type="email"], form[action*="signin"]',
    passwordField: 'input[type="password"]',
    captchaFrame: 'iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]',
    twoFactorPrompt: '[data-challengeid], text="2-Step Verification"',
  },
  notebook: {
    createButton: 'button[aria-label*="New notebook"], button:has-text("Create new"), button:has-text("Nowy notatnik")',
    titleInput: 'input[aria-label*="Notebook title"], input.title-input',
    sourceAddButton: 'button[aria-label*="Add source"], button:has-text("Add source"), button:has-text("Dodaj źródło")',
  },
  artifacts: {
    audioOverviewButton: 'button:has-text("Audio Overview"), button:has-text("Podsumowanie audio")',
    studyGuideButton: 'button:has-text("Study Guide"), button:has-text("Przewodnik do nauki")',
    faqButton: 'button:has-text("FAQ")',
    briefingDocButton: 'button:has-text("Briefing Doc"), button:has-text("Dokument informacyjny")',
    timelineButton: 'button:has-text("Timeline"), button:has-text("Oś czasu")',
    quizButton: 'button:has-text("Quiz")',
    flashcardsButton: 'button:has-text("Flashcards"), button:has-text("Fiszki")',
  },
  download: {
    downloadButton: 'button[aria-label*="Download"], a[download], button:has-text("Download")',
    exportMenu: 'button[aria-label*="More options"], button[aria-label*="Export"]',
  },
} as const;

export type NotebookLmArtifactType =
  | 'audio_overview'
  | 'study_guide'
  | 'faq'
  | 'briefing_doc'
  | 'timeline'
  | 'quiz'
  | 'flashcards';
