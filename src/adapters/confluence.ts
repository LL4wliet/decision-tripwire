// Confluence REST adapter: page visibility and edit permission checks.
import api, { route } from '@forge/api';

export interface PageInfo {
  id: string;
  title: string;
  url?: string;
  spaceId?: string;
}

/** The page as the current user sees it, or undefined when they cannot view it. */
export async function pageAsUser(contentId: string): Promise<PageInfo | undefined> {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${contentId}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return undefined;
  const data: any = await res.json();
  const base: string | undefined = data._links?.base;
  const webui: string | undefined = data._links?.webui;
  return {
    id: String(data.id),
    title: data.title ?? '',
    url: base && webui ? base + webui : undefined,
    spaceId: data.spaceId ? String(data.spaceId) : undefined,
  };
}

/** Whether accountId may edit the page. Asked as the app so we can check any user. */
export async function canEditPage(contentId: string, accountId: string): Promise<boolean> {
  const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/${contentId}/permission/check`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'update' }),
  });
  if (!res.ok) return false;
  const data: any = await res.json();
  return Boolean(data.hasPermission);
}

/**
 * Filters items to those whose decision page the current user can view.
 * Caches per call so a list of decisions on the same page costs one request.
 */
export async function visibleToUser<T>(items: T[], pageId: (item: T) => string): Promise<T[]> {
  const cache = new Map<string, Promise<PageInfo | undefined>>();
  const results = await Promise.all(
    items.map(async (item) => {
      const id = pageId(item);
      if (!cache.has(id)) cache.set(id, pageAsUser(id).catch(() => undefined));
      return (await cache.get(id)) ? item : undefined;
    }),
  );
  return results.filter((x): x is Awaited<T> => x !== undefined) as T[];
}
