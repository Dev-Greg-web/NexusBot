export type GeminiGuideState = 'working' | 'awaiting_user' | 'done' | 'error';
export type GeminiGuideActionType = 'resume_auth' | 'copy_lyria_prompt' | 'open_nexus' | 'dismiss';

export interface GeminiWorkflowGuideEvent {
  type: 'gemini_workflow_guide';
  projectId: string;
  step: 0 | 1 | 2 | 3 | 4;
  state: GeminiGuideState;
  title: string;
  instruction: string;
  actionLabel?: string;
  actionType?: GeminiGuideActionType;
  secondaryActionLabel?: string;
  secondaryActionType?: GeminiGuideActionType;
  startedAt?: number;
  timestamp: number;
}
