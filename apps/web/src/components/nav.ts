import {
  Archive,
  Broadcast,
  Buildings,
  ChatsCircle,
  Coins,
  DeviceMobile,
  Flask,
  type Icon,
  Mountains,
  PlugsConnected,
  Robot,
  SealCheck,
  UsersThree,
} from '@phosphor-icons/react';

export interface NavItem {
  href: string;
  label: string;
  icon: Icon;
  /** Compare nella barra in basso su telefono. */
  primary?: boolean;
}

export const NAV: NavItem[] = [
  { href: '/caverna', label: 'Caverna', icon: Mountains, primary: true },
  { href: '/clienti', label: 'Clienti', icon: Buildings, primary: true },
  { href: '/approvazioni', label: 'Approvazioni', icon: SealCheck, primary: true },
  { href: '/chat', label: 'Chat', icon: ChatsCircle, primary: true },
  { href: '/live', label: 'Live', icon: Broadcast, primary: true },
  { href: '/agenti', label: 'Agenti', icon: Robot },
  { href: '/team', label: 'Team', icon: UsersThree },
  { href: '/connessioni', label: 'Connessioni', icon: PlugsConnected },
  { href: '/costi', label: 'Costi', icon: Coins },
  { href: '/memoria', label: 'Memoria', icon: Archive },
  { href: '/apprendimento', label: 'Apprendimento', icon: Flask },
  { href: '/telefono', label: 'Telefono', icon: DeviceMobile },
];
