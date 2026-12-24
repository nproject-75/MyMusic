import { useEffect, useState } from 'react';
import { getAvatarUrl } from '../../lib/cloud/profileService';
import { useCloudOptional } from '../../state/CloudProvider';
import { Artwork } from '../ui/Artwork';

/**
 * Avatar with signed-URL loading; falls back to initials artwork.
 * `avatarPath` is the object path stored in profiles.avatar_url inside
 * the PRIVATE avatars bucket — it is exchanged for a short-lived signed
 * URL here, never rendered as a public link.
 */
export function AvatarImage({
  avatarPath,
  name,
  size = 40,
}: {
  avatarPath: string | null;
  name: string;
  size?: number;
}) {
  const cloud = useCloudOptional();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!avatarPath || !cloud?.client) {
      setUrl(null);
      return;
    }
    void getAvatarUrl(cloud.client, avatarPath).then((signed) => {
      if (alive) setUrl(signed);
    });
    return () => {
      alive = false;
    };
  }, [avatarPath, cloud?.client]);

  if (url) {
    return (
      <img
        src={url}
        alt={name}
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div className="shrink-0" style={{ width: size, height: size }}>
      <Artwork
        seed={name}
        label={name}
        showInitials
        alt={name}
        rounded="rounded-full"
        className="h-full w-full"
        sizeHint="small"
      />
    </div>
  );
}
