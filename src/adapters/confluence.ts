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
  const headers = { Accept: 'application/json' };
  let res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${contentId}`, { headers });
  if (res.status === 404) {
    // Macros also render in the editor on pages that were never published.
    res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${contentId}?get-draft=true`, { headers });
  }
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

/**
 * Whether the invoking user may edit the page, asked as that user (no admin rights needed).
 * Throws on API failure so callers can tell "denied" from "could not check".
 */
export async function userCanEditPage(contentId: string): Promise<boolean> {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${contentId}/operations`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 403 || res.status === 404) return false;
  if (!res.ok) throw new Error(`Could not check page permissions (${res.status}).`);
  const data: any = await res.json();
  return (data.operations ?? []).some((o: any) => o.operation === 'update' && o.targetType === 'page');
}

/**
 * Raw page body (ADF) as the current user, used to see which macro instances are still on the
 * page. Returns undefined when it cannot be read.
 */
export async function pageBodyAsUser(contentId: string): Promise<string | undefined> {
  const headers = { Accept: 'application/json' };
  let res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${contentId}?body-format=atlas_doc_format`, { headers });
  if (res.status === 404) {
    res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages/${contentId}?body-format=atlas_doc_format&get-draft=true`, { headers });
  }
  if (!res.ok) return undefined;
  const data: any = await res.json();
  const v = data.body?.atlas_doc_format?.value;
  return typeof v === 'string' ? v : v ? JSON.stringify(v) : undefined;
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
