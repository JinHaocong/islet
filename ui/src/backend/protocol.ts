/** 与 `crates/islet-core/src/protocol.rs`、`config.rs`、`check.rs` 对应，改动时要一起改。 */

export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions';
export type Theme = 'light' | 'dark' | 'system';

export interface Config {
  proxy: { kind: 'http' | 'socks5'; port: number };
  /** `system` 表示跟随 Mac。 */
  timezone: string;
  language: string;
  uiLanguage: 'zh' | 'en';
  theme: Theme;
  /** 由后台生成和保存，重新生成时必须核对用户看到的旧值。 */
  readonly hostAlias: string;
  hide: { osVersion: boolean; gitUser: boolean; telemetry: boolean; gpu: boolean };
  commands: { useLocale: boolean; hideDevice: boolean };
  permissionMode: PermissionMode;
  onClose: 'ask' | 'keep' | 'end';
  terminalCommand: boolean;
  setupDone: boolean;
}

export type ConfigPatch = { [Key in Exclude<keyof Config, 'hostAlias'>]?: Config[Key] extends object ? Partial<Config[Key]> : Config[Key] };

export type CheckItem = 'network' | 'device' | 'osVersion' | 'gitUser' | 'locale' | 'identity' | 'shared' | 'commands';
export interface Checked { item: CheckItem; outcome: 'pass' | 'fail' | 'off' }

export interface Session {
  session: string;
  place: { kind: 'islet' | 'terminal' } | { kind: 'orca'; owner: string | null };
  chat: string | null;
  cwd: string;
  started: number;
  /** 这两项只有在 Islet 里打开的才有。 */
  activity?: 'running' | 'waiting' | 'declined' | 'done';
  mode?: string;
  environment?: { timezone: string; language: string; hide: Config['hide']; hostAlias?: string; commands?: Config['commands'] };
}

export interface Chat { chat: string; title: string; cwd: string; updated: number; mode: string | null }

export interface Snapshot {
  chatReceipts?: boolean;
  projectReferences?: boolean;
  fileInspection?: boolean;
  recentFailures?: { chat: string; id: string }[];
  config: Config;
  /** online 只说明本机端口有监听。握手结果与时间单独上报。 */
  online: boolean;
  proxyUsable?: boolean | null;
  proxyTestedAt?: number;
  checkError?: boolean;
  authState?: 'unknown' | 'signedOut' | 'signedIn' | 'expired' | 'unverified';
  signedIn: boolean;
  sessions: Session[];
  chats: Chat[];
  checked: Checked[];
  checkedAt: number;
  version: string;
  launcher: string;
  home: string;
  macTimezone: string | null;
}

export type TerminalCommand =
  | { state: 'off' | 'ready' }
  | { state: 'taken'; file: string }
  | { state: 'notFound'; file: string; line: string };

export interface Versions { broken?: boolean; current: string | null; previous: string | null }
export interface BrowserVersions { current: string; latest: string | null; behind: number | null }
export interface ChatImage { kind: 'png' | 'jpeg' | 'webp' | 'gif'; data: string }
export interface ProjectFile { path: string; size: number }

export type Request =
  | { op: 'watch' | 'sessions' | 'testProxy' | 'signOut' | 'check' | 'terminalCommand' | 'testLaunch' | 'claudeVersions' | 'latestClaude' | 'rollBackClaude' }
  | { op: 'browserVersions'; check: boolean }
  | { op: 'changeConfig'; patch: ConfigPatch }
  | { op: 'regenerateHostAlias'; previous: string }
  | { op: 'reveal'; file: string }
  | { op: 'installClaude'; version: string }
  | { op: 'newChat'; folder: string; mode: PermissionMode; prompt: string }
  | { op: 'startChat'; requestId: string; folder: string; mode: PermissionMode; prompt: string; images: ChatImage[]; files?: string[] }
  | { op: 'checkChat'; requestId: string }
  | { op: 'peekChat'; chat: string }
  | { op: 'reusePrompt'; chat: string; turn: string }
  | { op: 'checkProjectFiles'; folder: string; paths: string[] }
  | { op: 'revealProjectFile'; folder: string; path: string }
  | { op: 'projectFiles'; folder: string; query: string }
  | { op: 'take'; chat: string; session?: string }
  | { op: 'openChat' | 'endChat' | 'attach'; chat: string }
  | { op: 'signIn'; open: false };

export type Reply =
  | { type: 'state'; state: Snapshot }
  | { type: 'sessions'; sessions: Session[] }
  | { type: 'config'; config: Config }
  | { type: 'checked'; items: Checked[]; at: number }
  | { type: 'proxyTested'; usable: boolean }
  | { type: 'terminalCommand'; command: TerminalCommand }
  | { type: 'launchTested'; problem: string[] }
  | { type: 'claudeVersions'; versions: Versions }
  | ({ type: 'browserVersions' } & BrowserVersions)
  | { type: 'latestClaude'; version: string }
  | { type: 'chatOpened'; chat: string }
  | { type: 'chatPreview'; chat: string; question: string; answer: string; file: string | null; turn?: string }
  | { type: 'promptDraft'; prompt: string; folder: string }
  | { type: 'fileStatus'; files: ProjectFile[] }
  | { type: 'projectFiles'; files: ProjectFile[]; limited: boolean }
  | { type: 'chatReceipt'; state: 'opened' | 'absent' | 'pending' | 'unknown'; chat: string | null }
  | { type: 'signInPage'; url: string }
  | ScreenEvent
  | { type: 'done' }
  | { type: 'failed'; reason: string };

/** 会话画面里除了输出以外的消息。 */
export type ScreenEvent =
  | { type: 'reset'; cols: number; rows: number }
  | { type: 'resized'; cols: number; rows: number }
  | { type: 'live' }
  | { type: 'ended'; code: number };
export type ScreenInput = { type: 'type'; text: string } | { type: 'resize'; cols: number; rows: number };

/** 每种请求成功时的答复。`signIn` 和 `attach` 会答复多次，不用 `ask`。 */
export interface Answers {
  regenerateHostAlias: 'config';
  peekChat: 'chatPreview';
  checkProjectFiles: 'fileStatus'; revealProjectFile: 'done';
  reusePrompt: 'promptDraft'; projectFiles: 'projectFiles';
  watch: 'state'; sessions: 'sessions'; changeConfig: 'config'; check: 'checked'; testProxy: 'proxyTested'; signOut: 'done'; reveal: 'done';
  terminalCommand: 'terminalCommand'; testLaunch: 'launchTested'; claudeVersions: 'claudeVersions'; latestClaude: 'latestClaude'; installClaude: 'claudeVersions';
  rollBackClaude: 'claudeVersions'; browserVersions: 'browserVersions';
  newChat: 'chatOpened'; startChat: 'chatOpened'; checkChat: 'chatReceipt';
  openChat: 'done'; endChat: 'done'; take: 'done'; signIn: 'done'; attach: 'ended';
}
export type AnswerTo<R extends Request> = Extract<Reply, { type: Answers[R['op']] }>;
