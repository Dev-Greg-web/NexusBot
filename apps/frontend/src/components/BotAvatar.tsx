import { isFuzzyMascot } from '../constants/bots';
import type { BotColorId, BotIconId } from '../types/bot';
import { resolveBotColor } from '../utils/mascotColor';
import { ClayMascotSvg } from './mascots/ClayMascotSvg';
import { FuzzyMascotSvg } from './mascots/FuzzyMascotSvg';

export type BotAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

interface BotAvatarProps {
  icon: BotIconId;
  color: BotColorId;
  avatarColor?: string;
  customColor?: string;
  size?: BotAvatarSize;
  className?: string;
}

const SIZE_CLASSES: Record<BotAvatarSize, string> = {
  xs: 'h-6 w-6',
  sm: 'h-8 w-8',
  md: 'h-11 w-11',
  lg: 'h-16 w-16',
  xl: 'h-22 w-22',
  '2xl': 'h-28 w-28',
};

export function BotAvatar({
  icon,
  color,
  avatarColor,
  customColor,
  size = 'md',
  className = '',
}: BotAvatarProps) {
  const { palette } = resolveBotColor(color, customColor, avatarColor);

  return (
    <div className={`relative shrink-0 select-none ${SIZE_CLASSES[size]} ${className}`}>
      {isFuzzyMascot(icon) ? (
        <FuzzyMascotSvg icon={icon} palette={palette} />
      ) : (
        <ClayMascotSvg icon={icon} palette={palette} />
      )}
    </div>
  );
}
