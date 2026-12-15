/**
 * Home-page images as build outputs under `/_next/static`, not as files the
 * browser asks for at `/logo-horizontal.png` or `/avatars/...`.
 *
 * Those public paths were cached by Safari as failed loads, and a request the
 * app server handles does not serve `public/`. The page's own scripts already
 * load from `/_next/static`, so these do too. A data URL or any other path is
 * returned unchanged.
 */
import logoHorizontal from '../../public/logo-horizontal.png';
import openmaicMark from '../../public/openmaic-mark.png';
import assist from '../../public/avatars/assist.png';
import assist2 from '../../public/avatars/assist-2.png';
import clown from '../../public/avatars/clown.png';
import curious from '../../public/avatars/curious.png';
import curious2 from '../../public/avatars/curious-2.png';
import noteTaker from '../../public/avatars/note-taker.png';
import noteTaker2 from '../../public/avatars/note-taker-2.png';
import teacher from '../../public/avatars/teacher.png';
import teacher2 from '../../public/avatars/teacher-2.png';
import thinker from '../../public/avatars/thinker.png';
import thinker2 from '../../public/avatars/thinker-2.png';
import user from '../../public/avatars/user.png';

type ImageAsset = string | { src: string };

function srcOf(asset: ImageAsset): string {
  return typeof asset === 'string' ? asset : asset.src;
}

const BUNDLED: Record<string, ImageAsset> = {
  '/logo-horizontal.png': logoHorizontal,
  '/openmaic-mark.png': openmaicMark,
  '/avatars/assist.png': assist,
  '/avatars/assist-2.png': assist2,
  '/avatars/clown.png': clown,
  '/avatars/curious.png': curious,
  '/avatars/curious-2.png': curious2,
  '/avatars/note-taker.png': noteTaker,
  '/avatars/note-taker-2.png': noteTaker2,
  '/avatars/teacher.png': teacher,
  '/avatars/teacher-2.png': teacher2,
  '/avatars/thinker.png': thinker,
  '/avatars/thinker-2.png': thinker2,
  '/avatars/user.png': user,
};

/** The URL to draw for a public image path. Unknown paths pass through. */
export function bundledPublicImage(path: string): string {
  const asset = BUNDLED[path];
  return asset ? srcOf(asset) : path;
}

export const homeLogoSrc = srcOf(logoHorizontal as ImageAsset);
