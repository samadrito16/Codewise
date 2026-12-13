import { apiRequest } from '../lib/api';
import type { PublicProfileData } from '../types';

export async function fetchPublicProfile(identifier: string): Promise<PublicProfileData> {
  return apiRequest<PublicProfileData>(`/public/profile/${encodeURIComponent(identifier)}`, {
    silent: true,
  });
}
