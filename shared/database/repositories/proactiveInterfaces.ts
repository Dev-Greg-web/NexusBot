export type EventStatus = 'ingested' | 'evaluated' | 'dropped' | 'failed';
export type TriggerKind = 'event' | 'schedule' | 'webhook' | 'manual';
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error';

export interface ProactiveEventRecord {
  id: string;
  dedupeKey: string;
  type: string;
  source: string;
  correlationId?: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  processedAt?: string;
  createdAt: string;
}

export interface TriggerRecord {
  id: string;
  name: string;
  kind: TriggerKind;
  eventType: string;
  targetAgentId: string;
  promptTemplate: string;
  enabled: boolean;
  rateLimitPerMin: number;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleRecord {
  id: string;
  triggerId: string;
  cronExpr: string;
  timezone: string;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  dedupeKey?: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  agentId?: string;
  taskId?: string;
  eventId?: string;
  readAt?: string;
  createdAt: string;
}

export interface CreateTriggerInput {
  id?: string;
  name: string;
  kind?: TriggerKind;
  eventType: string;
  targetAgentId: string;
  promptTemplate: string;
  enabled?: boolean;
  rateLimitPerMin?: number;
  priority?: number;
}

export interface CreateScheduleInput {
  id?: string;
  triggerId: string;
  cronExpr: string;
  timezone?: string;
  enabled?: boolean;
  nextRunAt: string;
}

export interface CreateNotificationInput {
  id?: string;
  dedupeKey?: string;
  severity?: NotificationSeverity;
  title: string;
  body?: string;
  agentId?: string;
  taskId?: string;
  eventId?: string;
}


