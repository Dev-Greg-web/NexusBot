import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient.ts';
import { getMediaPreviewUrl } from '../../utils/mediaVaultApi.ts';

interface VaultThumbnailProps {
  assetId: string;
  alt: string;
  className?: string;
}

export const VaultThumbnail: React.FC<VaultThumbnailProps> = ({ assetId, alt, className = 'h-full w-full object-cover' }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    apiFetch(getMediaPreviewUrl(assetId))
      .then(async (res) => {
        if (!res.ok) return;
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        setUrl(objectUrl);
      })
      .catch(() => {
        // Fallback to icon when thumbnail fails to load
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId]);

  if (!url) return <ImageIcon className="h-9 w-9 text-sky-400/70" />;
  return <img src={url} alt={alt} className={className} />;
};
