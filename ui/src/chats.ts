import type { Chat, Session, Snapshot } from './backend/protocol';
import { folderName } from './format';
import { t } from './text';

/** 会话在界面上的状态。`idle` 表示现在没有打开，可以接着聊。 */
export type ChatState = 'waiting' | 'running' | 'done' | 'denied' | 'orca' | 'terminal' | 'idle';

export interface ChatItem {
  chat: string;
  title: string;
  folder: string;
  project: string;
  state: ChatState;
  updated: number;
  mode: string | null;
  /** 正在使用时的会话编号，换聊天后不变。 */
  session: string | null;
  environment?: Session['environment'];
}

function stateOf(session: Session | undefined): ChatState {
  if (!session) return 'idle';
  if (session.place.kind !== 'islet') return session.place.kind;
  return session.activity === 'declined' ? 'denied' : session.activity ?? 'done';
}

function item(chat: string, session: Session | undefined, known: Chat | undefined): ChatItem {
  const folder = known?.cwd ?? session?.cwd ?? '';
  return { chat, title: known?.title ?? t('新会话'), folder, project: folderName(folder), state: stateOf(session),
    updated: known?.updated ?? session?.started ?? 0, mode: session?.place.kind && session.place.kind !== 'islet' ? session.mode ?? null : known?.mode ?? session?.mode ?? null,
    session: session?.session ?? null, environment: session?.environment };
}

/** 聊天记录加上刚打开、还没说过话的会话，最近的在前。 */
export function chatItems({ chats, sessions }: Snapshot): ChatItem[] {
  const using = new Map(sessions.flatMap(session => session.chat ? [[session.chat, session] as const] : []));
  const known = chats.map(chat => item(chat.chat, using.get(chat.chat), chat));
  const saved = new Set(chats.map(chat => chat.chat));
  const fresh = [...using].filter(([chat]) => !saved.has(chat)).map(([chat, session]) => item(chat, session, undefined));
  return [...known, ...fresh].sort((a, b) => b.updated - a.updated);
}

/** 在 Islet 以外使用时的位置名称，其余状态返回空。 */
export const outsidePlace = (state: ChatState) => state === 'orca' ? 'Orca' : state === 'terminal' ? t('终端') : '';
export const isActive = (state: ChatState) => state === 'waiting' || state === 'running';

/** 权限的名称与 Claude Code 相同，用户可能在对话里换成没列出来的。 */
export const modeName = (mode: string | null) => ({
  default: t('每次询问'), acceptEdits: t('自动接受编辑'), plan: t('只做计划'), bypassPermissions: t('完全访问'),
  auto: t('自动判断'), dontAsk: t('不询问'),
})[mode ?? ''] ?? t('权限未知');
