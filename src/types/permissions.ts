export type ToolPermissionResult = 'once' | 'session' | 'scope' | 'directory' | 'always' | 'deny' | 'reject'

export type ToolPermissionHandler = (
  toolName: string,
  args: object,
) => Promise<ToolPermissionResult>
