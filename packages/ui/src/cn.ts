import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** I nomi dei nostri token (tokens.css): così `rounded-full` passato da fuori vince davvero su `rounded-ctl`. */
const merge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['chip', 'ctl', 'card', 'lastra', 'pill'],
      shadow: ['soft', 'float'],
      animate: ['burst', 'pulse-ring', 'breathe', 'rise', 'toggle-nope-a', 'toggle-nope-b'],
      ease: ['out-quart', 'out-expo', 'lastra'],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
