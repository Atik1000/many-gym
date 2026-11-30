/**
 * The sidebar's own icon set (Manygym_Sidebar_Icons). Drawn with currentColor so they follow the text colour,
 * and shaped like react-icons components so a NavItem can use either.
 */
import type { SVGProps } from "react";

type Props = SVGProps<SVGSVGElement> & { size?: number | string };

function Svg({ size = 24, children, ...rest }: Props & { children: React.ReactNode }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
      {children}
    </svg>
  );
}

export const ProfileIcon = (p: Props) => (
  <Svg {...p}><circle cx="12" cy="7" r="4" /><path d="M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2Z" /></Svg>
);

export const MyRoutineIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M8.5 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2.5" />
    <path d="M8.5 4.5h1.2a2.3 2.3 0 0 1 4.6 0h1.2V7h-7Z" />
    <path d="m8.5 13.5 2.5 2.5 4.5-5" />
  </Svg>
);

export const PeopleIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="9" cy="7" r="4" />
    <path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2Z" />
    <path d="M16 3.3a4 4 0 0 1 0 7.4M18.5 14.2a5 5 0 0 1 3.5 4.8v1" />
  </Svg>
);

export const FindGymsIcon = (p: Props) => (
  <Svg {...p}><path d="M19.5 9.5c0 5.1-7.5 12-7.5 12s-7.5-6.9-7.5-12a7.5 7.5 0 1 1 15 0Z" /><circle cx="12" cy="9.5" r="2.75" /></Svg>
);

/** Arrow points left (collapse); flip it horizontally for expand. */
export const CollapseSidebarIcon = (p: Props) => (
  <Svg {...p}><path d="M4 4v16M20 4v16M20 12H8m4-4-4 4 4 4" /></Svg>
);
