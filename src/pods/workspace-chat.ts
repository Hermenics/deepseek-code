import { randomUUID } from 'node:crypto'
import type { BotStore } from './store.js'
import type { Migration } from '../kernel/store/migrations.js'
import { CONVERSATION_MESSAGE_BYTES } from '../agent/toolOutputBudget.js'
import type { PromptImage } from '../types/input.js'
import type { BotRun } from './types.js'

class MissingMessage extends Error {}

export const WORKSPACE_MIGRATION: Migration = {
  version: 36,
  name: 'pods-workspace',
  up: `
    ALTER TABLE bot_instances ADD COLUMN main_thread TEXT REFERENCES bot_conversations(id) ON DELETE SET NULL;
    UPDATE bot_instances SET main_thread=(SELECT c.id FROM bot_conversations c WHERE c.bot_id=bot_instances.id AND c.deleting=0 ORDER BY c.updated_at DESC,c.rowid DESC LIMIT 1);
    ALTER TABLE bot_instances ADD COLUMN hidden_at TEXT;
    ALTER TABLE bot_instances ADD COLUMN notice_cursor INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE bot_instances ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE pod_avatars (bot_id TEXT PRIMARY KEY REFERENCES bot_instances(id) ON DELETE CASCADE, bytes BLOB NOT NULL, mime TEXT NOT NULL);
    ALTER TABLE bot_instances ADD COLUMN avatar_revision INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE bot_groups ADD COLUMN title TEXT NOT NULL DEFAULT '';
    ALTER TABLE bot_groups ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
    ALTER TABLE bot_groups ADD COLUMN lead_id TEXT REFERENCES bot_instances(id) ON DELETE SET NULL;
    ALTER TABLE bot_groups ADD COLUMN icon TEXT;
    ALTER TABLE bot_groups ADD COLUMN archived_at TEXT;
    ALTER TABLE bot_conversations ADD COLUMN archived_at TEXT;
    CREATE TABLE pod_chat_meta (
      message_id TEXT PRIMARY KEY, run_id TEXT REFERENCES bot_runs(id) ON DELETE CASCADE,
      group_message TEXT REFERENCES bot_group_messages(id) ON DELETE CASCADE,
      reply_to TEXT, reaction TEXT, CHECK ((run_id IS NULL) <> (group_message IS NULL))
    );
    CREATE INDEX pod_chat_run ON pod_chat_meta(run_id);
    CREATE TABLE pod_files (
      id TEXT PRIMARY KEY, bot_id TEXT REFERENCES bot_instances(id) ON DELETE CASCADE,
      group_id TEXT REFERENCES bot_groups(id) ON DELETE CASCADE, thread_id TEXT REFERENCES bot_conversations(id) ON DELETE CASCADE,
      message_id TEXT REFERENCES pod_chat_meta(message_id) ON DELETE CASCADE,
      name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL, created_at TEXT NOT NULL,
      CHECK ((bot_id IS NULL) <> (group_id IS NULL))
    );
    CREATE INDEX pod_files_message ON pod_files(message_id);
    CREATE TABLE pod_sidebar (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, layout TEXT NOT NULL);
    CREATE TABLE pod_turn_usage (run_id TEXT NOT NULL REFERENCES bot_runs(id) ON DELETE CASCADE, turn_id TEXT NOT NULL,
      tokens INTEGER, token_status TEXT NOT NULL, cost REAL, cost_status TEXT NOT NULL, PRIMARY KEY(run_id,turn_id));
  `,
}

export const FILE_LIMIT = 8 * 1024 * 1024
export interface ChatScope {
  bot: string | null
  group: string | null
  thread: string | null
}
interface FileRow {
  id: string
  name: string
  size: number
  mime: string
  bytes: Uint8Array
}
const selectFile = 'id,name,length(bytes) size,mime'
const placeholders = (ids: string[]) => ids.map(() => '?').join(',')
const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
export function pictureType(bytes: Uint8Array): string | undefined {
  const start = Buffer.from(bytes.subarray(0, 12))
  if (start.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (start[0] === 255 && start[1] === 216 && start[2] === 255) return 'image/jpeg'
  if (start.toString('ascii', 0, 4) === 'RIFF' && start.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (['GIF87a', 'GIF89a'].includes(start.toString('ascii', 0, 6))) return 'image/gif'
}
function fileSummary(row: Omit<FileRow, 'bytes'>) {
  const image = imageTypes.includes(row.mime)
  return {
    id: row.id,
    name: row.name,
    size: row.size,
    mimeType: row.mime,
    kind: image ? 'image' : 'file',
    previewKind: image
      ? 'image'
      : row.mime === 'application/pdf'
        ? 'pdf'
        : row.mime === 'text/plain'
          ? 'text'
          : 'none',
    previewUrl: null,
  }
}
export function messageFiles(ids: unknown): string[] {
  if (ids === undefined) return []
  if (
    !Array.isArray(ids) ||
    ids.length > 10 ||
    ids.some((id) => typeof id !== 'string' || id.length > 220) ||
    new Set(ids).size !== ids.length
  )
    throw new Error('Choose up to ten distinct files')
  return ids
}

// All message mutations resolve ownership from the durable message, including synthetic direct-chat IDs.
export class WorkspaceChat {
  constructor(private readonly pods: BotStore) {}
  private get db() {
    return this.pods.store
  }
  private message(scope: ChatScope, id: string) {
    if (typeof id !== 'string' || (id.startsWith('guidance:') ? id.length - 'guidance:'.length : id.length) > 256)
      throw new Error('Invalid message ID')
    if (scope.group) {
      const row = this.db.query<{ text: string; author: string; createdAt: string }>(
        `SELECT content text, CASE sender WHEN 'user' THEN 'user' ELSE 'assistant' END author,created_at createdAt
        FROM bot_group_messages WHERE group_id=? AND id=?`,
        scope.group,
        id,
      )[0]
      if (row) return { id, ...row, runId: null, groupMessage: id, status: 'completed' }
    } else {
      const row = this.db.query<{ runId: string; text: string; author: string; createdAt: string }>(
        `SELECT r.id runId,
        CASE WHEN m.id IS NOT NULL THEN m.content WHEN ?=r.id||'-prompt' THEN r.prompt ELSE trim(r.output||char(10)||coalesce(r.error,'')) END text,
        CASE WHEN ?=r.id||'-reply' THEN 'assistant' ELSE 'user' END author, coalesce(m.created_at,CASE WHEN ?=r.id||'-reply' THEN r.updated_at ELSE r.created_at END) createdAt
        FROM bot_runs r LEFT JOIN bot_run_messages m ON m.run_id=r.id AND ?='guidance:'||m.id
        WHERE r.bot_id=? AND r.group_id IS NULL AND r.conversation_id IS ? AND r.retention_pending=0 AND r.source<>'conversation-deleted'
        AND (m.id IS NOT NULL OR ?=r.id||'-prompt' OR (?=r.id||'-reply' AND (r.output<>'' OR r.error IS NOT NULL))) LIMIT 1`,
        id,
        id,
        id,
        id,
        scope.bot,
        scope.thread,
        id,
        id,
      )[0]
      if (row) return { id, ...row, turnId: row.runId, groupMessage: null, status: 'completed' }
    }
    throw new MissingMessage('Message does not belong to this conversation')
  }
  upload(scope: ChatScope, name: string, type: string, bytes: Uint8Array) {
    if (!name.trim() || name.length > 240 || /[\/\\\x00-\x1f\x7f]/.test(name) || ['.', '..'].includes(name))
      throw new Error('Invalid file name')
    if (bytes.length > FILE_LIMIT) throw new Error('Files must be 8 MiB or smaller')
    if (
      scope.thread &&
      !this.db.query(
        'SELECT 1 FROM bot_conversations WHERE id=? AND bot_id=? AND deleting=0 AND archived_at IS NULL',
        scope.thread,
        scope.bot,
      ).length
    )
      throw new Error('Unknown or archived conversation')
    const mime =
      pictureType(bytes) ??
      (type.startsWith('text/') || /\.(txt|md|csv|log|json)$/i.test(name)
        ? 'text/plain'
        : type === 'application/pdf'
          ? type
          : 'application/octet-stream')
    const id = (scope.group ? 'g:' + scope.group : 'p:' + scope.bot) + ':' + randomUUID()
    return this.db.db
      .transaction(() => {
        this.db.run(
          "DELETE FROM pod_files WHERE message_id IS NULL AND created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')",
        )
        const draft = this.db.query<{ n: number }>(
          'SELECT COUNT(*) n FROM pod_files WHERE message_id IS NULL AND group_id IS ? AND bot_id IS ?',
          scope.group,
          scope.bot,
        )[0]!
        if (draft.n >= 32) throw new Error('Remove unused drafts before uploading more files')
        this.db.run(
          'INSERT INTO pod_files(id,bot_id,group_id,thread_id,name,mime,bytes,created_at) VALUES(?,?,?,?,?,?,?,?)',
          id,
          scope.bot,
          scope.group,
          scope.thread,
          name,
          mime,
          bytes,
          new Date().toISOString(),
        )
        return fileSummary({ id, name, mime, size: bytes.length })
      })
      .immediate()
  }
  file(scope: ChatScope, id: string) {
    const row = this.db.query<FileRow>(
      `SELECT ${selectFile},bytes FROM pod_files f WHERE bot_id IS ? AND group_id IS ? AND thread_id IS ? AND id=?
       AND NOT EXISTS (SELECT 1 FROM bot_conversations c WHERE c.id=f.thread_id AND c.deleting=1)
       AND NOT EXISTS (SELECT 1 FROM pod_chat_meta m JOIN bot_runs r ON r.id=m.run_id
         WHERE m.message_id=f.message_id AND (r.retention_pending=1 OR r.source='conversation-deleted'))`,
      scope.bot,
      scope.group,
      scope.thread,
      id,
    )[0]
    if (!row) throw new Error('Unknown attachment')
    return row
  }
  discard(scope: ChatScope, id: string) {
    this.db.run(
      'DELETE FROM pod_files WHERE bot_id IS ? AND group_id IS ? AND thread_id IS ? AND id=? AND message_id IS NULL',
      scope.bot,
      scope.group,
      scope.thread,
      id,
    )
  }
  bind(scope: ChatScope, id: string, files: string[], reply: unknown, draftThread: string | null, allowUnscopedDraft = false) {
    const target = this.message(scope, id)
    const previous = this.db.query<{ reply_to: string | null }>(
      'SELECT reply_to FROM pod_chat_meta WHERE message_id=?',
      id,
    )[0]
    if (previous) {
      const attached = this.db
        .query<{ id: string }>('SELECT id FROM pod_files WHERE message_id=? ORDER BY rowid', id)
        .map((f) => f.id)
      if (
        previous.reply_to !== (reply ?? null) ||
        attached.length !== files.length ||
        files.some((f) => !attached.includes(f))
      )
        throw new Error('Message already sent with different attachments or reply')
      return
    }
    if (reply != null) {
      if (typeof reply !== 'string' || id === reply) throw new Error('Invalid reply target')
      this.message(scope, reply)
    }
    this.db.run(
      'INSERT INTO pod_chat_meta(message_id,run_id,group_message,reply_to) VALUES(?,?,?,?)',
      id,
      target.runId,
      target.groupMessage,
      reply ?? null,
    )
    for (const file of files) {
      if (
        !this.db.run(
          `UPDATE pod_files SET message_id=?,thread_id=? WHERE id=? AND bot_id IS ? AND group_id IS ?
          AND (thread_id IS ? OR (? AND thread_id IS NULL)) AND message_id IS NULL`,
          id,
          scope.thread,
          file,
          scope.bot,
          scope.group,
          draftThread,
          Number(allowUnscopedDraft),
        )
      )
        throw new Error('Attachment is missing or belongs to another conversation')
    }
  }
  react(scope: ChatScope, id: string, emoji: unknown) {
    const target = this.message(scope, id)
    if (emoji !== null && (typeof emoji !== 'string' || emoji.length > 32 || !/^\p{RGI_Emoji}$/v.test(emoji)))
      throw new Error('Choose one emoji')
    this.db.run(
      `INSERT INTO pod_chat_meta(message_id,run_id,group_message,reaction) VALUES(?,?,?,?)
      ON CONFLICT(message_id) DO UPDATE SET reaction=excluded.reaction`,
      id,
      target.runId,
      target.groupMessage,
      emoji,
    )
    return this.metadata([id])[id]
  }
  metadata(ids: string[]) {
    const output: Record<
      string,
      { replyToMessageId: string | null; reaction: string | null; attachments: ReturnType<typeof fileSummary>[] }
    > = Object.create(null)
    if (!ids.length) return output
    const list = placeholders(ids)
    for (const row of this.db.query<{ message_id: string; reply_to: string | null; reaction: string | null }>(
      `SELECT message_id,reply_to,reaction FROM pod_chat_meta WHERE message_id IN (${list})`,
      ...ids,
    ))
      output[row.message_id] = { replyToMessageId: row.reply_to, reaction: row.reaction, attachments: [] }
    for (const row of this.db.query<FileRow & { message_id: string }>(
      `SELECT ${selectFile},message_id FROM pod_files WHERE message_id IN (${list}) ORDER BY rowid`,
      ...ids,
    ))
      output[row.message_id]!.attachments.push(fileSummary(row))
    return output
  }
  references(scope: ChatScope, meta: ReturnType<WorkspaceChat['metadata']>) {
    const refs: Record<string, ReturnType<WorkspaceChat['message']>> = Object.create(null)
    for (const { replyToMessageId: id } of Object.values(meta)) {
      if (id && !refs[id]) {
        try {
          refs[id] = this.message(scope, id)
        } catch (error) {
          if (!(error instanceof MissingMessage)) throw error
        }
      }
    }
    return refs
  }
  readChunk(run: BotRun, id: string, offset: unknown) {
    if (!Number.isSafeInteger(offset) || Number(offset) < 0) throw new Error('Invalid attachment offset')
    const row = this.db.query<{ name: string; size: number; chunk: Uint8Array }>(
      `SELECT name,length(bytes) size,substr(bytes,?,8192) chunk FROM pod_files
      WHERE id=? AND message_id=? AND bot_id IS ? AND group_id IS ?`,
      Number(offset) + 1,
      id,
      run.groupMessageId ?? run.id + '-prompt',
      run.groupId ? null : run.botId,
      run.groupId,
    )[0]
    if (!row || Number(offset) > row.size) throw new Error('Unknown attachment or offset for this message')
    return {
      name: row.name,
      size: row.size,
      encoding: 'base64',
      data: Buffer.from(row.chunk).toString('base64'),
      nextOffset: Number(offset) + row.chunk.length < row.size ? Number(offset) + row.chunk.length : null,
    }
  }
  context(run: BotRun, occupiedRequestBytes = 0) {
    const scope = { bot: run.groupId ? null : run.botId, group: run.groupId, thread: run.conversationId }
    const id = run.groupMessageId ?? run.id + '-prompt',
      meta = this.metadata([id])[id]
    const text: string[] = [],
      images: PromptImage[] = []
    // Reserve half the request for tool schemas and other context added by the agent.
    let remainingImageBytes = CONVERSATION_MESSAGE_BYTES / 2 - occupiedRequestBytes
    if (meta?.replyToMessageId) {
      const original = this.references(scope, { [id]: meta })[meta.replyToMessageId]
      if (original) text.push('Reply to ' + original.author + ': ' + original.text.slice(0, 4000))
    }
    for (const item of meta?.attachments ?? []) {
      text.push(
        'Attachment: ' +
          JSON.stringify(item.name) +
          ' [' +
          item.id +
          '] (' +
          item.mimeType +
          ', ' +
          item.size +
          ' bytes)',
      )
      if (item.mimeType === 'text/plain') {
        const chunk = this.readChunk(run, item.id, 0)
        text.push(
          Buffer.from(chunk.data, 'base64').toString('utf8') + (chunk.nextOffset !== null ? ' [excerpt]' : ''),
        )
      }
      if (imageTypes.includes(item.mimeType)) {
        const encodedBytes = 4 * Math.ceil(item.size / 3) + 128
        if (encodedBytes > remainingImageBytes) {
          text.push('Image kept as an attachment because it exceeds the inline image budget.')
          continue
        }
        remainingImageBytes -= encodedBytes
        const file = this.file(scope, item.id)
        images.push({
          mediaType: item.mimeType as PromptImage['mediaType'],
          data: Buffer.from(file.bytes).toString('base64'),
        })
      }
    }
    return { text: text.join('\n'), images }
  }
}
