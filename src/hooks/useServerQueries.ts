import { useQuery } from '@tanstack/react-query';
import {
  QUERY_KEYS,
  fetchResolvedInvite,
  type ResolvedInvitePreview,
} from '../lib/queryClient';

export function useResolveInviteQuery(code: string | null | undefined) {
  const cleanCode = (code || '').trim().toUpperCase();
  return useQuery<ResolvedInvitePreview | null>({
    queryKey: QUERY_KEYS.resolveInvite(cleanCode),
    queryFn: () => fetchResolvedInvite(cleanCode),
    enabled: cleanCode.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
}
