/** Returns LinkedIn's share-offsite URL for a public profile. */
export function getLinkedInSharePostUrl(shareUrl: string): string {
  return `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`;
}
