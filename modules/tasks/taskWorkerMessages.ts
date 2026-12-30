import type { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteMessageRepository } from '../../shared/database/repositories/sqliteMessageRepo.ts';
import type { TaskRecord } from './taskInterfaces.ts';

export function updateBackgroundChatMessage(
  db: ReturnType<typeof getDatabase>,
  task: TaskRecord,
  patch: Parameters<SqliteMessageRepository['updateById']>[1],
): void {
  const context = task.payload.chatContext;
  if (!context || typeof context !== 'object' || Array.isArray(context)) return;
  const id = (context as Record<string, unknown>).assistantMessageId;
  if (typeof id === 'string') new SqliteMessageRepository(db).updateById(id, patch);
}


