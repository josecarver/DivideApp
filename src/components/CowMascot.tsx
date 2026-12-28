import { useId } from 'react'

interface CowMascotProps {
  size?: number
  className?: string
  variant?: 'default' | 'rain'
}

/**
 * Animated minimalist cow mascot:
 * - default: holding a banknote and a credit card
 * - rain: happy cow celebrating under falling banknotes (empty states)
 */
export function CowMascot({ size = 40, className = '', variant = 'default' }: CowMascotProps) {
  const clipId = useId()
  const isRain = variant === 'rain'

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`cow-mascot ${isRain ? 'is-rain' : ''} ${className}`}
      aria-hidden="true"
    >
      {isRain && (
        <defs>
          <clipPath id={clipId}>
            <rect x="4" y="4" width="92" height="92" rx="24" />
          </clipPath>
        </defs>
      )}

      {/* Rounded emerald squircle badge */}
      <rect x="4" y="4" width="92" height="92" rx="24" fill="#0F766E" />

      {/* Falling banknotes behind the cow */}
      {isRain && (
        <g clipPath={`url(#${clipId})`}>
          <g className="cow-rain cow-rain-1">
            <rect x="11" y="0" width="13" height="20" rx="2.5" transform="rotate(-18 17 10)" fill="#68C37B" stroke="#2E7D45" strokeWidth="1.2" />
            <circle cx="17.5" cy="10" r="3" fill="#2E7D45" opacity="0.55" />
            <circle cx="16.5" cy="4.2" r="1" fill="#B5E8BF" />
          </g>
          <g className="cow-rain cow-rain-2">
            <rect x="75" y="0" width="13" height="20" rx="2.5" transform="rotate(20 81 10)" fill="#68C37B" stroke="#2E7D45" strokeWidth="1.2" />
            <circle cx="81.5" cy="10" r="3" fill="#2E7D45" opacity="0.55" />
            <circle cx="82.5" cy="15.5" r="1" fill="#B5E8BF" />
          </g>
          <g className="cow-rain cow-rain-3">
            <rect x="44" y="0" width="12" height="18" rx="2.3" transform="rotate(14 50 9)" fill="#7AD18C" stroke="#2E7D45" strokeWidth="1.1" />
            <circle cx="50" cy="9" r="2.6" fill="#2E7D45" opacity="0.5" />
          </g>
          <g className="cow-rain cow-rain-4">
            <rect x="23" y="0" width="11" height="17" rx="2.2" transform="rotate(24 28 8)" fill="#7AD18C" stroke="#2E7D45" strokeWidth="1.1" />
            <circle cx="28.5" cy="8.5" r="2.4" fill="#2E7D45" opacity="0.5" />
          </g>
        </g>
      )}

      <g className={isRain ? 'cow-happy-bounce' : undefined}>
        {/* Horns */}
        <path
          d="M36 27C33 21 35 16 39 17C40 20 41 24 41 27"
          fill="#E9D5B5"
          stroke="#CBB089"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M64 27C67 21 65 16 61 17C60 20 59 24 59 27"
          fill="#E9D5B5"
          stroke="#CBB089"
          strokeWidth="1.5"
          strokeLinecap="round"
        />

        {/* Ears */}
        <g className="cow-ear-left">
          <ellipse cx="28" cy="35" rx="9" ry="5" transform="rotate(-18 28 35)" fill="#374151" />
          <ellipse cx="28.5" cy="35.5" rx="5.5" ry="2.6" transform="rotate(-18 28.5 35.5)" fill="#F7B3AA" />
        </g>
        <g className="cow-ear-right">
          <ellipse cx="72" cy="35" rx="9" ry="5" transform="rotate(18 72 35)" fill="#374151" />
          <ellipse cx="71.5" cy="35.5" rx="5.5" ry="2.6" transform="rotate(18 71.5 35.5)" fill="#F7B3AA" />
        </g>

        {/* Body */}
        <rect x="33" y="56" width="34" height="27" rx="14" fill="#FAF6EE" />
        <path d="M35 66C39 65 42 69 41 75C38 76 34 73 35 66Z" fill="#374151" />
        <circle cx="60" cy="70" r="3.5" fill="#374151" />

        {/* Hooves (bottom) */}
        <rect x="37" y="78" width="9" height="6" rx="3" fill="#374151" />
        <rect x="54" y="78" width="9" height="6" rx="3" fill="#374151" />

        {isRain ? (
          <>
            {/* Happy raised arms without bill or card */}
            <g className="cow-arm-left">
              <path
                d="M35 64C29 63 25 59 23 54"
                stroke="#FAF6EE"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <circle cx="22.5" cy="53.5" r="4" fill="#374151" />
            </g>
            <g className="cow-arm-right">
              <path
                d="M65 64C71 63 75 59 77 54"
                stroke="#FAF6EE"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <circle cx="77.5" cy="53.5" r="4" fill="#374151" />
            </g>
          </>
        ) : (
          <>
            {/* Banknote (left hoof) */}
            <g className="cow-bill">
              <rect
                x="10"
                y="46"
                width="17"
                height="26"
                rx="3"
                transform="rotate(-16 18 59)"
                fill="#68C37B"
                stroke="#2E7D45"
                strokeWidth="1.5"
              />
              <circle cx="18.5" cy="59" r="4" fill="#2E7D45" opacity="0.55" />
              <circle cx="17" cy="51" r="1.4" fill="#B5E8BF" />
              <circle cx="20" cy="67" r="1.4" fill="#B5E8BF" />
              <circle cx="25" cy="64" r="4" fill="#374151" />
            </g>

            {/* Credit card (right hoof) */}
            <g className="cow-card">
              <rect
                x="70"
                y="51"
                width="22"
                height="15"
                rx="3"
                transform="rotate(10 81 58)"
                fill="#1F2937"
                stroke="#4B5563"
                strokeWidth="1.2"
              />
              <rect
                x="73"
                y="55"
                width="4.5"
                height="3.4"
                rx="0.8"
                transform="rotate(10 75 56)"
                fill="#FBBF24"
              />
              <rect
                x="73"
                y="61"
                width="12"
                height="1.6"
                rx="0.8"
                transform="rotate(10 79 62)"
                fill="#9CA3AF"
              />
              <circle cx="72" cy="64" r="4" fill="#374151" />
            </g>
          </>
        )}

        {/* Head */}
        <rect x="30" y="24" width="40" height="36" rx="17" fill="#FAF6EE" />
        {/* Cow spots on head */}
        <path d="M32 34C32 28 38 25 44 26C44 33 41 39 34 40C32 38 32 36 32 34Z" fill="#374151" />
        <path d="M58 25C64 25 69 29 69 35C64 35 59 31 58 25Z" fill="#374151" />

        {/* Eyes */}
        {isRain ? (
          <g>
            {/* Happy closed smiling eyes */}
            <path
              d="M38 42.5C39.3 39.2 43.7 39.2 45 42.5"
              stroke="#1F2937"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
            <path
              d="M55 42.5C56.3 39.2 60.7 39.2 62 42.5"
              stroke="#1F2937"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
            {/* Rosy happy cheeks */}
            <ellipse cx="36.5" cy="45.8" rx="3.2" ry="1.8" fill="#F7A7A0" opacity="0.7" />
            <ellipse cx="63.5" cy="45.8" rx="3.2" ry="1.8" fill="#F7A7A0" opacity="0.7" />
          </g>
        ) : (
          <g className="cow-eyes">
            <circle cx="41.5" cy="41.5" r="2.8" fill="#1F2937" />
            <circle cx="42.4" cy="40.6" r="0.9" fill="#FFFFFF" />
            <circle cx="58.5" cy="41.5" r="2.8" fill="#1F2937" />
            <circle cx="59.4" cy="40.6" r="0.9" fill="#FFFFFF" />
          </g>
        )}

        {/* Snout */}
        <rect x="36" y="46" width="28" height="16" rx="8" fill="#F9C5BC" />
        <circle cx="44" cy="51.5" r="1.7" fill="#C97D73" />
        <circle cx="56" cy="51.5" r="1.7" fill="#C97D73" />
        {isRain ? (
          <path
            d="M44.5 55.2C47 59.6 53 59.6 55.5 55.2"
            stroke="#A15951"
            strokeWidth="2"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M46 56.5C48 58.6 52 58.6 54 56.5"
            stroke="#A15951"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        )}
      </g>

      {/* Foreground side banknotes falling */}
      {isRain && (
        <g clipPath={`url(#${clipId})`}>
          <g className="cow-rain cow-rain-5">
            <rect x="8" y="0" width="12" height="18" rx="2.4" transform="rotate(16 14 9)" fill="#68C37B" stroke="#2E7D45" strokeWidth="1.2" />
            <circle cx="14" cy="9" r="2.6" fill="#2E7D45" opacity="0.55" />
          </g>
          <g className="cow-rain cow-rain-6">
            <rect x="79" y="0" width="12" height="18" rx="2.4" transform="rotate(-18 85 9)" fill="#68C37B" stroke="#2E7D45" strokeWidth="1.2" />
            <circle cx="85" cy="9" r="2.6" fill="#2E7D45" opacity="0.55" />
          </g>
        </g>
      )}
    </svg>
  )
}

