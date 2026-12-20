import {
  Archive,
  Briefcase,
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
  Toolbox,
  UsersThree,
} from '@phosphor-icons/react';

export interface NavItem {
  href: string;
  label: string;
  icon: Icon;
  /** Compare nella barra in basso su telefono. */
  primary?: boolean;
  /** Solo con il backend simulato (sessione `simulated: true`): fuori dalla simulazione la voce non esiste. */
  simulatedOnly?: boolean;
  /** Solo per il super admin di piattaforma (`Session.platformAdmin`): la barriera vera sono le RPC, qui si nasconde la voce. */
  platformAdminOnly?: boolean;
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
  { href: '/skill', label: 'Skill', icon: Toolbox },
  { href: '/agenzie', label: 'Agenzie', icon: Briefcase, platformAdminOnly: true },
  { href: '/telefono', label: 'Telefono', icon: DeviceMobile, simulatedOnly: true },
];

/**
 * Le voci del menu per questa sessione: quelle "solo simulazione" si vedono solo se il backend lo dichiara, quelle
 * "solo super admin" solo con `platformAdmin: true`.
 */
export const navFor = (session: { simulated?: boolean; platformAdmin?: boolean } | null): NavItem[] =>
  NAV.filter(
    (n) =>
      (!n.simulatedOnly || session?.simulated === true) &&
      (!n.platformAdminOnly || session?.platformAdmin === true),
  );
