/**
 * Local media in the controller. The URL comes from the host and may arrive a
 * moment after first render; these re-render when it does and never point an
 * element at an empty URL in the meantime.
 */

import type { ComponentPropsWithoutRef } from 'react';
import { useAssetUrl } from '@/hooks';

type ImgProps = Omit<ComponentPropsWithoutRef<'img'>, 'src'> & { path: string };
type VideoProps = Omit<ComponentPropsWithoutRef<'video'>, 'src'> & {
  path: string;
  /** Media fragment, e.g. `t=0.5` to show an early frame. */
  fragment?: string;
};

export function AssetImage({ path, alt = '', ...props }: ImgProps) {
  const url = useAssetUrl(path);
  return <img {...props} alt={alt} {...(url ? { src: url } : {})} />;
}

export function AssetVideo({ path, fragment, ...props }: VideoProps) {
  const url = useAssetUrl(path);
  return <video {...props} {...(url ? { src: fragment ? `${url}#${fragment}` : url } : {})} />;
}
