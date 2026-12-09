import type { SVGProps } from 'react';

/**
 * Знак мессенджера MAX: надпись «MAX» вместо безликого «облачка» — облачко в шапке
 * не узнавали как MAX (правка заказчика 09.12, день 2). Как и VkIcon, принимает
 * className/strokeWidth иконок lucide (strokeWidth игнорируется).
 */
const MaxIcon = ({ strokeWidth: _sw, ...props }: SVGProps<SVGSVGElement> & { strokeWidth?: number | string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" {...props}>
    <text
      x="12"
      y="15.9"
      textAnchor="middle"
      fontSize="10.8"
      fontWeight="800"
      fontFamily="Inter, Arial, Helvetica, sans-serif"
      letterSpacing="-0.7"
    >
      MAX
    </text>
  </svg>
);

export default MaxIcon;
