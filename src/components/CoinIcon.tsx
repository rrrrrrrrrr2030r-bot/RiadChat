interface CoinIconProps {
  /** Rendered width/height in px. Defaults to a text-sized 16. */
  size?: number;
  className?: string;
  title?: string;
}

/**
 * The one gold-coin identity mark (bright yellow-gold R + microphone +
 * Arabic star ornaments), served as a hand-drawn text SVG from
 * public/coin.svg. Use this everywhere a coin icon is needed instead of
 * emoji or generic lucide Coins glyphs.
 */
export default function CoinIcon({ size = 16, className = '', title }: CoinIconProps) {
  return (
    <img decoding="async"
      src="/coin.svg"
      width={size}
      height={size}
      alt={title || ''}
      aria-hidden={title ? undefined : true}
      draggable={false}
      className={`inline-block shrink-0 select-none align-[-0.18em] ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
