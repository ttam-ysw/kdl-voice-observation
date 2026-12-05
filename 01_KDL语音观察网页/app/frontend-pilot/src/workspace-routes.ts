/** Browser-only navigation. Route IDs have the same shape as collection API IDs. */
export type ClassroomSection = 'observe' | 'manage' | 'handoff' | 'materials';
export type WorkspaceRoute =
  | { kind: 'home' }
  | { kind: 'tgmd' }
  | { kind: 'management' }
  | { kind: 'rosters' }
  | { kind: 'accounts' }
  | { kind: 'classroom'; id: string; section: ClassroomSection }
  | { kind: 'local'; id: string }
  | { kind: 'recovery' }
  | { kind: 'missing' };

export function validWorkspaceId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(id);
}

export function parseWorkspaceRoute(path: string): WorkspaceRoute {
  if (path === '/') return { kind: 'home' };
  if (path === '/tgmd') return { kind: 'tgmd' };
  if (path === '/management') return { kind: 'management' };
  if (path === '/rosters') return { kind: 'rosters' };
  if (path === '/accounts') return { kind: 'accounts' };
  if (path === '/recovery') return { kind: 'recovery' };
  const match = /^\/(classes|local)\/([A-Za-z0-9][A-Za-z0-9_-]{0,159})(?:\/(manage|handoff|materials))?$/.exec(path);
  if (!match?.[2] || (match[1] === 'local' && match[3])) return { kind: 'missing' };
  return match[1] === 'local' ? { kind: 'local', id: match[2] }
    : { kind: 'classroom', id: match[2], section: (match[3] ?? 'observe') as ClassroomSection };
}

export function classroomPath(id: string, section: ClassroomSection = 'observe'): string {
  if (!validWorkspaceId(id)) throw new Error('课堂标识不正确，请返回列表重新打开。');
  return `/classes/${id}${section === 'observe' ? '' : '/' + section}`;
}

export function localClassroomPath(id: string): string {
  if (!validWorkspaceId(id)) throw new Error('本地课堂标识不正确，请返回列表重新打开。');
  return `/local/${id}`;
}
